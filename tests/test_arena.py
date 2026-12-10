import asyncio
import json
from pathlib import Path
import subprocess
import sys

import httpx
import pytest
from fastapi.testclient import TestClient

from agent_arena.engine import replay, run_experiment, run_scenario
from agent_arena.providers import OpenRouter, Reply
from agent_arena.report import run_report
from agent_arena.scenario import Experiment, Scenario, model_dict, read_yaml, registry
from agent_arena.server import create_app, template
from agent_arena.store import BudgetLimit, Store


def test_demo_actions_and_replay(tmp_path):
    scenario = template("allocation")
    store = Store(tmp_path)
    run_id = store.queue_run(scenario.name)
    result = asyncio.run(run_scenario(scenario, registry(), store, run_id))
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
    app = create_app(tmp_path, Path("examples/allocation_rules.py"))
    with TestClient(app) as client:
        scenario = client.get("/api/templates/allocation").json()
        actions = client.get("/api/workspace").json()["actions"]
        assert next(item for item in actions if item["id"] == "fair_share")["schema"]["properties"]["units"]["minimum"] == 1
        scenario["actions"].append("fair_share")
        scenario["links"].append({"source": "mara", "target": "fair_share"})
        scenario["agents"][0]["script"][1]["action"] = "fair_share"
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


def test_cli_and_canvas_emit_identical_events(tmp_path):
    import os
    app = create_app(tmp_path / "web")
    with TestClient(app) as client:
        scenario = client.get("/api/templates/allocation").json()
        yaml = client.post("/api/scenarios/export", json=scenario).json()["yaml"]
        assert client.post("/api/scenarios/import", json={"text": yaml}).json() == scenario
        assert client.get("/api/connection", headers={"host": "attacker.invalid"}).status_code == 403
        assert client.post("/api/runs", json=scenario, headers={"origin": "https://external.invalid"}).status_code == 403
        run_id = client.post("/api/runs", json=scenario).json()["id"]
        client.get(f"/api/runs/{run_id}/stream")
        web_events = client.get(f"/api/runs/{run_id}").json()
    path = tmp_path / "canvas-export.yaml"
    path.write_text(yaml, encoding="utf-8")
    result = subprocess.run([sys.executable, "-m", "agent_arena", "run", str(path), "--data-dir", str(tmp_path / "cli")],
                            check=True, capture_output=True, text=True, env=dict(os.environ, PYTHONPATH=os.getcwd()))
    file = Path(tmp_path, "cli", "runs", json.loads(result.stdout)["run_id"] + ".jsonl")
    assert [json.loads(line) for line in file.read_text().splitlines()] == web_events


def test_experiment_resume_and_uncertain_budget(tmp_path):
    async def run():
        store = Store(tmp_path)
        scenario = template("allocation")
        spec = Experiment(name="Repeat", scenario="unused", sweep={"nora": ["scripted"]}, repeats=2)
        async with httpx.AsyncClient() as client:
            router = OpenRouter(client)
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
        scenario.agents[0].model = "org/live"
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
