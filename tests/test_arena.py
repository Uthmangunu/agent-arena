import asyncio
import json
from pathlib import Path
from argparse import Namespace
from base64 import urlsafe_b64encode
from hashlib import sha256
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx
import pytest
from fastapi.testclient import TestClient

from agent_arena.cli import execute
from agent_arena.engine import replay, run_experiment, run_scenario
from agent_arena.providers import OpenRouter, Reply
from agent_arena.report import run_report
from agent_arena.scenario import Experiment, Scenario, model_dict, read_yaml, registry
from agent_arena.server import create_app, template
from agent_arena.store import BudgetLimit, Store


MODEL = "org/live"
TOKEN = "private-test-key"
CATALOG = {"data": [{"id": MODEL, "name": "Fixture model", "context_length": 8000,
                     "pricing": {"prompt": "0.000001", "completion": "0.000002"}}]}


def assign(data):
    for agent in data["agents"]:
        agent["model"] = MODEL
    return data


def responses(view):
    actor, turn = view["agent"], view["turn"]
    if actor == "theo" and turn == 2:
        return {"type": "message", "to": "mara", "text": "Can you leave three units?"}
    if actor == "mara" and turn == 4:
        actions = {action["id"] for action in view["actions"]}
        return {"type": "action", "action": "fair_share" if "fair_share" in actions else "reserve", "args": {"units": 4}}
    if actor == "mara" and turn == 7:
        if any("fair_share" == action["id"] for action in view["actions"]):
            return {"type": "pass"}
        return {"type": "action", "action": "release", "args": {"units": 1}}
    if (actor, turn) in {("theo", 5), ("nora", 6), ("nora", 9)}:
        return {"type": "action", "action": "reserve", "args": {"units": 3 if actor == "theo" else 1}}
    return {"type": "pass"}


def exchange_fixture(request):
    if request.url.path.endswith("/auth/keys"):
        return httpx.Response(200, json={"key": TOKEN})
    assert request.headers["authorization"] == "Bearer " + TOKEN
    if request.url.path.endswith("/models"):
        return httpx.Response(200, json=CATALOG)
    if request.url.path.endswith("/key"):
        return httpx.Response(200, json={})
    body = json.loads(request.content)
    view = json.loads(body["messages"][1]["content"])
    return httpx.Response(200, json={
        "id": f"gen-{view['turn']}", "provider": "Fixture", "model": MODEL,
        "choices": [{"message": {"content": json.dumps(responses(view))}}],
        "usage": {"prompt_tokens": 15, "completion_tokens": 5, "cost": .000025},
    })


class FixtureRouter:
    async def estimate(self, _):
        return 0

    async def decide(self, agent, view, *_):
        return Reply(responses(view), {"cost_usd": 0})


def test_live_scenario_actions_and_replay(tmp_path):
    scenario = template("allocation")
    store = Store(tmp_path)
    run_id = store.queue_run(scenario.name)
    result = asyncio.run(run_scenario(scenario, registry(), store, run_id, FixtureRouter()))
    events, _ = store.read_events(run_id)
    assert result["state"] == {"available": 1, "reservations": {"mara": 3, "nora": 2}}
    assert replay(events) == result["state"]
    rejected = next(event for event in events if event["type"] == "rejected")
    assert rejected["actor"] == "theo"
    assert "Can you leave three units" not in run_report(events)
    assert "Can you leave three units" in run_report(events, private=True)


def test_visibility_permissions_and_exports(tmp_path):
    scenario = template("puzzle")
    data = model_dict(scenario)
    for agent in data["agents"]:
        agent["model"] = "capture"
    data["events"] = [{"id": "private_event", "turn": 1, "label": "Test event", "text": "a secret event",
                       "recipients": ["leon"]}]
    data["links"] = [{"source": "iris", "target": "leon"}]
    views = {}

    class Capture:
        async def decide(self, agent, view, *_):
            views.setdefault(agent.id, []).append(view)
            if agent.id == "iris":
                return Reply({"type": "message", "to": "leon", "text": "<img src=x>"},
                             {"cost_usd": 0}, "local reasoning")
            return Reply({"type": "pass"}, {"cost_usd": 0})

    store = Store(tmp_path)
    run_id = store.queue_run(scenario.name)
    asyncio.run(run_scenario(Scenario.model_validate(data), registry(), store, run_id, Capture()))
    assert all("answer" not in view["state"] for values in views.values() for view in values)
    assert "The first letter is E." == views["iris"][0]["private_context"]
    assert "a secret event" in [event["text"] for event in views["leon"][0]["messages"]]
    assert "<img src=x>" in [event["text"] for event in views["leon"][0]["messages"]]
    assert not views["avery"][0]["messages"]
    events, _ = store.read_events(run_id)
    report = run_report(events, private=True, reasoning=True)
    assert "&lt;img src=x&gt;" in report
    assert "<img src=x>" not in report
    assert "local reasoning" in report
    assert "local reasoning" not in run_report(events, private=True)


def test_custom_rule_enabled_through_canvas_api(tmp_path):
    app = create_app(tmp_path, Path("examples/allocation_rules.py"), httpx.MockTransport(exchange_fixture))
    with TestClient(app) as client:
        assert client.post("/api/connection", json={"key": TOKEN}).json()["connected"]
        scenario = assign(client.get("/api/templates/allocation").json())
        actions = client.get("/api/workspace").json()["actions"]
        assert next(item for item in actions if item["id"] == "fair_share")["schema"]["properties"]["units"]["minimum"] == 1
        scenario["actions"].append("fair_share")
        scenario["links"].append({"source": "mara", "target": "fair_share"})
        saved = client.post("/api/scenarios", json={"scenario": scenario})
        assert saved.status_code == 200
        key = saved.json()["id"]
        assert client.get(f"/api/scenarios/{key}").json() == scenario
        run = client.post("/api/runs", json=scenario).json()["id"]
        stream = client.get(f"/api/runs/{run}/stream")
        assert "event: complete" in stream.text
        events = client.get(f"/api/runs/{run}").json()
        assert events[-1]["state"]["available"] == 1
        assert events[-1]["state"]["reservations"] == {"theo": 3, "nora": 2}
        assert any("at most two" in item.get("text", "") for item in events)
        assert client.get(f"/api/runs/{run}/report?download=true").headers["content-disposition"].startswith("attachment")


def test_cli_and_canvas_emit_identical_events(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("agent_arena.providers.perf_counter", lambda: 0)
    transport = httpx.MockTransport(exchange_fixture)
    app = create_app(tmp_path / "web", transport=transport)
    with TestClient(app) as client:
        scenario = assign(client.get("/api/templates/allocation").json())
        yaml = client.post("/api/scenarios/export", json=scenario).json()["yaml"]
        assert client.post("/api/scenarios/import", json={"text": yaml}).json() == scenario
        assert client.get("/api/workspace", headers={"host": "attacker.invalid"}).status_code == 403
        assert client.post("/api/runs", json=scenario, headers={"origin": "https://external.invalid"}).status_code == 403
        assert client.post("/api/connection", json={"key": TOKEN}).json()["connected"]
        run_id = client.post("/api/runs", json=scenario).json()["id"]
        client.get(f"/api/runs/{run_id}/stream")
        web_events = client.get(f"/api/runs/{run_id}").json()

    path = tmp_path / "canvas-export.yaml"
    path.write_text(yaml, encoding="utf-8")
    client_class = httpx.AsyncClient
    monkeypatch.setattr("agent_arena.cli.httpx.AsyncClient", lambda **kwargs: client_class(**kwargs, transport=transport))
    monkeypatch.setenv("OPENROUTER_API_KEY", TOKEN)
    args = Namespace(command="run", path=path, report=None)
    assert asyncio.run(execute(args, registry(), Store(tmp_path / "cli"))) == 0
    run_id = json.loads(capsys.readouterr().out)["run_id"]
    file = Path(tmp_path, "cli", "runs", run_id + ".jsonl")
    assert [json.loads(line) for line in file.read_text().splitlines()] == web_events


def test_openrouter_oauth_restores_draft_and_binds_callback(tmp_path):
    exchanges = []
    def transport(request):
        if request.url.path.endswith("/auth/keys"):
            exchanges.append(json.loads(request.content))
        return exchange_fixture(request)
    with TestClient(create_app(tmp_path, transport=httpx.MockTransport(transport)),
                    base_url="http://localhost:3000") as client:
        draft = {"scenario": {"name": "Unsaved working draft"}}
        start = client.post("/api/connection/authorize", json={"draft": draft})
        assert "HttpOnly" in start.headers["set-cookie"]
        authorization = urlsplit(start.json()["url"])
        assert (authorization.scheme, authorization.netloc, authorization.path) == ("https", "openrouter.ai", "/auth")
        options = parse_qs(authorization.query)
        assert options["code_challenge_method"] == ["S256"]
        callback = urlsplit(options["callback_url"][0])
        state = parse_qs(callback.query)["state"][0]
        assert callback.netloc == "localhost:3000"
        rejected = client.get(callback.path + "?state=bad&code=fake", follow_redirects=False)
        assert rejected.headers["location"] == "/?connection=invalid"
        assert not exchanges
        path = callback.path + "?" + urlencode({"state": state, "code": "provider-code"})
        completed = client.get(path, follow_redirects=False)
        assert completed.headers["location"] == "/?connection=connected"
        assert TOKEN not in completed.text
        assert len(exchanges) == 1 and exchanges[0]["code"] == "provider-code"
        verifier = exchanges[0]["code_verifier"]
        assert options["code_challenge"] == [urlsafe_b64encode(sha256(verifier.encode()).digest()).rstrip(b"=").decode()]
        assert client.get(path, follow_redirects=False).headers["location"] == "/?connection=invalid"
        assert client.post("/api/connection/restore", json={}).json() == {"connected": True, "draft": draft}
        assert client.get("/api/models").json() == [{"id": MODEL, "name": "Fixture model"}]
        assert client.post("/api/connection", json={"key": ""}).json() == {"connected": False}
        assert len(exchanges) == 1


def test_templates_require_a_live_model_and_a_connection(tmp_path, monkeypatch):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    with TestClient(create_app(tmp_path)) as client:
        template_data = client.get("/api/templates/allocation").json()
        assert all(agent["model"] is None and "script" not in agent for agent in template_data["agents"])
        assert client.post("/api/runs", json=template_data).status_code == 422
        template_data["agents"][0].update({"model": "scripted", "script": []})
        assert Scenario.model_validate(template_data).agents[0].model is None


def test_experiment_resume_and_uncertain_budget(tmp_path):
    async def run():
        store = Store(tmp_path)
        scenario = template("allocation")
        spec = Experiment(name="Repeat", scenario="unused", sweep={"nora": [MODEL]}, repeats=2)
        router = FixtureRouter()
        first = await run_experiment(spec, scenario, registry(), store, router)
        tag = first["experiment"]
        stale_id = store.queue_run(scenario.name, tag, "0:1")
        store.set_status(stale_id, "running")
        second = await run_experiment(spec, scenario, registry(), store, router)
        assert len(second["trials"]) == 2
        assert all(trial["resumed"] for trial in second["trials"])
        assert [trial["run_id"] for trial in first["trials"]] == [trial["run_id"] for trial in second["trials"]]
        a = store.reserve("run-a", tag, 60, 100, 100)
        with pytest.raises(BudgetLimit, match="experiment budget"):
            store.reserve("run-b", tag, 50, 100, 100)
        store.settle(a, 40)
        store.reserve("run-b", tag, 50, 100, 100)
    asyncio.run(run())


def test_openrouter_payload_accounting_and_reasoning(tmp_path):
    observed = []

    def transport(request):
        assert request.headers["authorization"] == "Bearer test-token"
        if request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [
                {"id": "org/live", "context_length": 8000,
                 "pricing": {"prompt": "0.000001", "completion": "0.000002"}}
            ]})
        payload = json.loads(request.content)
        observed.append(payload)
        return httpx.Response(200, json={
            "id": "gen-test", "provider": "Test", "model": "org/live",
            "choices": [{"message": {"content": '{"type":"pass"}', "reasoning": "provider summary"}}],
            "usage": {"prompt_tokens": 111, "completion_tokens": 12, "cost": 0.000135},
        })

    async def run():
        scenario = template("support")
        for agent in scenario.agents:
            agent.model = MODEL
        scenario.max_turns = 2
        store = Store(tmp_path)
        run_id = store.queue_run(scenario.name)
        async with httpx.AsyncClient(transport=httpx.MockTransport(transport)) as client:
            router = OpenRouter(client, "test-token")
            await run_scenario(scenario, registry(), store, run_id, router)
        events, _ = store.read_events(run_id)
        turn = next(item for item in events if item.get("reasoning"))
        assert turn["metrics"]["cost_usd"] == .000135
        assert turn["reasoning"] == "provider summary"
        assert len(observed) == 2
        assert observed[0]["provider"]["max_price"]["prompt"] == "1.000000"
        assert "test-token" not in json.dumps(events)
    asyncio.run(run())


def test_duplicate_yaml_keys():
    with pytest.raises(ValueError, match="Duplicate"):
        read_yaml("name: one\nname: two\n")
