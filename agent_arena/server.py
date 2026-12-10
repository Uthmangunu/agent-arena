import asyncio
import os
import uuid
from contextlib import asynccontextmanager, suppress
from importlib.resources import files
from pathlib import Path

import httpx
import yaml
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from .engine import guarded_run, run_experiment, starting_view
from .providers import OpenRouter, ProviderError
from .report import experiment_report, run_report
from .scenario import Experiment, Scenario, model_dict, read_yaml, registry, serialize, verify
from .store import Store, encode

TEMPLATES = {
    "allocation": {"title": "Shared resource pool", "category": "Coordination", "icon": "boxes",
                   "description": "Three teams share six units. Explore allocation, trade-offs and cooperation."},
    "puzzle": {"title": "Split-clue puzzle", "category": "Information", "icon": "puzzle",
               "description": "Three agents see different clues. Watch how they piece together an answer."},
    "support": {"title": "Support role-play", "category": "Policy", "icon": "headset",
                "description": "A support agent balances a customer’s request with a private refund policy."},
}


def template(key):
    path = files("agent_arena").joinpath("templates", key + ".yaml")
    return Scenario.model_validate(read_yaml(path.read_text(encoding="utf-8")))


def default_root():
    return Path(os.environ.get("ARENA_HOME", Path.cwd() / ".arena"))


class YamlInput(BaseModel):
    text: str


class SavedScenario(BaseModel):
    scenario: Scenario
    id: str | None = None


class KeyInput(BaseModel):
    key: str = Field(max_length=300)


class ExperimentInput(BaseModel):
    scenario: Scenario
    specification: Experiment
    dry_run: bool = False


def create_app(data_dir=None, registry_path=None, transport=None):
    actions = registry(registry_path)
    store = Store(data_dir or default_root())
    web = Path(__file__).with_name("web")
    tasks = set()
    active_runs = set()
    experiment_jobs = {}

    @asynccontextmanager
    async def lifetime(app):
        async with httpx.AsyncClient(timeout=35, transport=transport) as client:
            app.state.client = client
            app.state.router = OpenRouter(client)
            yield
            for task in tuple(tasks):
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    app = FastAPI(lifespan=lifetime, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def local_only(request, call_next):
        host = request.url.hostname
        if host not in {"127.0.0.1", "localhost", "::1", "testserver"}:
            return JSONResponse({"detail": "Agent Arena runs on this computer only."}, status_code=403)
        if request.method not in {"GET", "HEAD"}:
            origin = request.headers.get("origin")
            scheme_host = f"{request.url.scheme}://{request.url.netloc}"
            if origin and origin != scheme_host:
                return JSONResponse({"detail": "Open Agent Arena directly before making changes."}, status_code=403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        return response

    def launch(coroutine):
        task = asyncio.create_task(coroutine)
        tasks.add(task)

        def settle(finished):
            tasks.discard(finished)
            with suppress(asyncio.CancelledError):
                finished.exception()

        task.add_done_callback(settle)

    @app.exception_handler(ValueError)
    @app.exception_handler(yaml.YAMLError)
    async def bad_value(request, error):
        if isinstance(error, ValidationError):
            messages = [{"loc": item["loc"], "msg": item["msg"]} for item in error.errors(include_url=False)]
            return JSONResponse({"detail": messages}, status_code=422)
        return JSONResponse({"detail": str(error)}, status_code=422)

    @app.exception_handler(ProviderError)
    async def unavailable(request, error):
        return JSONResponse({"detail": str(error)}, status_code=502)

    @app.get("/")
    async def index():
        if not (web / "index.html").is_file():
            raise HTTPException(503, "Build the frontend before starting Agent Arena.")
        return FileResponse(web / "index.html")

    @app.get("/api/workspace")
    async def workspace():
        return {"templates": [{"id": key, **entry} for key, entry in TEMPLATES.items()],
                "actions": [item.public(key) for key, item in actions.items()],
                "connected": bool(app.state.router.key)}

    @app.get("/api/templates/{key}")
    async def get_template(key: str):
        if key not in TEMPLATES:
            raise HTTPException(404, "This template does not exist.")
        return model_dict(template(key))

    @app.post("/api/scenarios/import")
    async def import_scenario(body: YamlInput):
        return model_dict(verify(Scenario.model_validate(read_yaml(body.text)), actions))

    @app.post("/api/scenarios/export")
    async def export_scenario(scenario: Scenario):
        return {"yaml": serialize(verify(scenario, actions))}

    @app.get("/api/scenarios")
    async def list_scenarios():
        items = []
        for path in sorted(store.scenarios.glob("*.yaml"), key=lambda file: file.stat().st_mtime, reverse=True):
            try:
                scenario = Scenario.model_validate(read_yaml(path.read_text(encoding="utf-8")))
            except (ValueError, yaml.YAMLError, OSError):
                continue
            items.append({"id": path.stem, "name": scenario.name, "description": scenario.description})
        return items

    @app.post("/api/scenarios")
    async def save_scenario(body: SavedScenario):
        scenario = verify(body.scenario, actions)
        return {"id": store.save_scenario(serialize(scenario), body.id)}

    @app.get("/api/scenarios/{key}")
    async def get_scenario(key: str):
        path = store.path(store.scenarios, key, ".yaml")
        if not path.is_file():
            raise HTTPException(404, "This scenario does not exist.")
        return model_dict(Scenario.model_validate(read_yaml(path.read_text(encoding="utf-8"))))

    @app.post("/api/scenarios/preview")
    async def preview(scenario: Scenario):
        verify(scenario, actions)
        return {"views": {agent.id: starting_view(scenario, scenario.initial_state, agent, actions)
                          for agent in scenario.agents},
                "estimate_usd": await app.state.router.estimate(scenario)}

    @app.post("/api/connection")
    async def connect(body: KeyInput):
        key = body.key.strip()
        if not key:
            app.state.router = OpenRouter(app.state.client)
            return {"connected": bool(app.state.router.key)}
        try:
            response = await app.state.client.get(
                "https://openrouter.ai/api/v1/key", headers={"Authorization": f"Bearer {key}"})
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise ProviderError("OpenRouter could not verify this API key.") from exc
        app.state.router = OpenRouter(app.state.client, key)
        return {"connected": True}

    @app.get("/api/models")
    async def models():
        catalog = await app.state.router.models()
        return [{"id": row["id"], "name": row.get("name", row["id"])} for row in catalog.values()]

    @app.get("/api/runs")
    async def list_runs():
        return store.list_runs()

    @app.post("/api/runs", status_code=202)
    async def start(scenario: Scenario):
        verify(scenario, actions)
        router = app.state.router
        if any(agent.model != "scripted" for agent in scenario.agents) and not router.key:
            raise HTTPException(422, "Connect an OpenRouter key before running live models.")
        await router.estimate(scenario)
        run_id = store.queue_run(scenario.name)

        active_runs.add(run_id)

        async def execute():
            try:
                await guarded_run(scenario, actions, store, run_id, router)
            finally:
                active_runs.discard(run_id)

        launch(execute())
        return {"id": run_id}

    @app.get("/api/runs/{key}")
    async def details(key: str):
        if not store.exists(key):
            raise HTTPException(404, "This run does not exist.")
        events, _ = store.read_events(key)
        return events

    @app.get("/api/runs/{key}/stream")
    async def stream(key: str, request: Request):
        if not store.exists(key):
            raise HTTPException(404, "This run does not exist.")

        async def events():
            offset = 0
            while not await request.is_disconnected():
                batch, offset = store.read_events(key, offset)
                for event in batch:
                    yield f"data: {encode(event)}\n\n"
                    if event["type"] == "outcome":
                        yield "event: complete\ndata: {}\n\n"
                        return
                with store.connect() as db:
                    status = db.execute("SELECT status FROM runs WHERE id=?", (key,)).fetchone()[0]
                if not batch and (status in {"finished", "failed", "interrupted"} or key not in active_runs):
                    end_status = "interrupted" if status in {"queued", "running"} else status
                    yield f"event: complete\ndata: {encode({'status': end_status})}\n\n"
                    return
                await asyncio.sleep(.2)

        return StreamingResponse(events(), media_type="text/event-stream")

    @app.get("/api/runs/{key}/report", response_class=HTMLResponse)
    async def report(key: str, private: bool = False, reasoning: bool = False, download: bool = False):
        events, _ = store.read_events(key)
        if not events:
            raise HTTPException(404, "This run has no transcript yet.")
        headers = {"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'"}
        if download:
            headers["Content-Disposition"] = f'attachment; filename="arena-{key[:8]}.html"'
        return HTMLResponse(run_report(events, private, reasoning), headers=headers)

    @app.post("/api/experiments")
    async def experiments(body: ExperimentInput):
        scenario = verify(body.scenario, actions)
        router = app.state.router
        if body.dry_run:
            return await run_experiment(body.specification, scenario, actions, store, router, dry_run=True)
        uses_live = any(agent.model != "scripted" for agent in scenario.agents
                        if agent.id not in body.specification.sweep) or any(
            model != "scripted" for models in body.specification.sweep.values() for model in models)
        if uses_live and not router.key:
            raise HTTPException(422, "Connect an OpenRouter key before running live models.")
        key = uuid.uuid4().hex
        experiment_jobs[key] = {"status": "running"}

        async def execute():
            try:
                result = await run_experiment(body.specification, scenario, actions, store, router)
                experiment_jobs[key] = {"status": "finished", "result": result}
            except Exception as error:
                experiment_jobs[key] = {"status": "failed", "error": str(error)}

        launch(execute())
        return {"id": key}

    @app.get("/api/experiments/{key}")
    async def experiment_details(key: str):
        if key not in experiment_jobs:
            raise HTTPException(404, "Open this experiment again to resume it.")
        return experiment_jobs[key]

    @app.get("/api/experiments/{key}/report", response_class=HTMLResponse)
    async def exp_report(key: str, download: bool = Query(False)):
        result = experiment_jobs.get(key, {}).get("result")
        if not result:
            raise HTTPException(404, "This experiment has no results yet.")
        headers = {"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'"}
        if download:
            headers["Content-Disposition"] = 'attachment; filename="arena-experiment.html"'
        return HTMLResponse(experiment_report(result, store), headers=headers)

    if web.exists():
        app.mount("/assets", StaticFiles(directory=web / "assets"), name="assets")
    return app
