import argparse
import asyncio
import json
import socket
import sys
import threading
import webbrowser
from pathlib import Path

import httpx
import uvicorn

from .engine import guarded_run, replay, run_experiment
from .providers import OpenRouter, ProviderError
from .report import experiment_report, run_report
from .scenario import Experiment, load_scenario, read_yaml, registry
from .server import create_app, default_root
from .store import Store


def options():
    parser = argparse.ArgumentParser(prog="arena", description="Run Agent Arena research scenarios.")
    commands = parser.add_subparsers(dest="command", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--data-dir", type=Path, default=default_root())
    common.add_argument("--registry", type=Path, help="Trusted local Python action registry")
    serve = commands.add_parser("serve", parents=[common], help="Open the visual workspace")
    serve.add_argument("--host", choices=("127.0.0.1", "0.0.0.0"), default="127.0.0.1",
                       help="Bind address (use 0.0.0.0 inside a container and publish its port to localhost)")
    serve.add_argument("--port", type=int, default=0, help="Local port (default: choose a free port)")
    serve.add_argument("--no-browser", action="store_true")
    for name in ("validate", "run", "experiment"):
        cmd = commands.add_parser(name, parents=[common])
        cmd.add_argument("path", type=Path)
        if name != "validate":
            cmd.add_argument("--report", type=Path)
            cmd.add_argument("--include-private", action="store_true")
            cmd.add_argument("--include-reasoning", action="store_true")
        if name == "experiment":
            cmd.add_argument("--dry-run", action="store_true")
    reader = commands.add_parser("replay", parents=[common])
    reader.add_argument("run", help="Run ID or JSONL file path")
    reader.add_argument("--events", action="store_true", help="Print the full recorded event sequence")
    return parser.parse_args()


def serve(args):
    app = create_app(args.data_dir, args.registry)
    config = uvicorn.Config(app, host=args.host, port=args.port, log_level="warning", access_log=False)
    with socket.socket() as socket_handle:
        socket_handle.bind((args.host, args.port))
        socket_handle.listen()
        url = f"http://127.0.0.1:{socket_handle.getsockname()[1]}"
        print(f"Agent Arena is running at {url}", flush=True)
        if not args.no_browser:
            timer = threading.Timer(.45, lambda: webbrowser.open(url))
            timer.daemon = True
            timer.start()
        uvicorn.Server(config).run(sockets=[socket_handle])


async def execute(args, actions, store):
    async with httpx.AsyncClient(timeout=35) as client:
        router = OpenRouter(client)
        if args.command == "experiment":
            spec = Experiment.model_validate(read_yaml(args.path.read_text(encoding="utf-8")))
            scenario = load_scenario(args.path.parent / spec.scenario, actions)
            any_live = any(agent.model != "scripted" for agent in scenario.agents
                           if agent.id not in spec.sweep) or any(
                model != "scripted" for models in spec.sweep.values() for model in models)
            if any_live and not args.dry_run and not router.key:
                raise ProviderError("Set OPENROUTER_API_KEY before running live models.")
            result = await run_experiment(spec, scenario, actions, store, router, dry_run=args.dry_run)
            trials = result.get("trials", [])
            if args.report and trials:
                args.report.write_text(experiment_report(result, store, args.include_private, args.include_reasoning),
                                       encoding="utf-8")
            data = {**result, "trials": [
                {key: value for key, value in trial.items() if key != "outcome"} | (
                    {"completed": trial["outcome"]["completed"], "reason": trial["outcome"]["reason"]}
                    if "outcome" in trial else {}) for trial in trials
            ]}
            print(json.dumps(data, indent=2))
            return int(any(not trial.get("outcome", {}).get("completed") for trial in trials))
        scenario = load_scenario(args.path, actions)
        estimate = await router.estimate(scenario)
        if any(agent.model != "scripted" for agent in scenario.agents) and not router.key:
            raise ProviderError("Set OPENROUTER_API_KEY before running live models.")
        run_id = store.queue_run(scenario.name)
        outcome = await guarded_run(scenario, actions, store, run_id, router)
        if args.report:
            events, _ = store.read_events(run_id)
            args.report.write_text(run_report(events, args.include_private, args.include_reasoning), encoding="utf-8")
        print(json.dumps({"run_id": run_id, "upper_bound_usd": estimate, "completed": outcome["completed"],
                          "reason": outcome["reason"], "results": outcome["public_results"],
                          "metrics": outcome["metrics"]}, indent=2))
        return int(not outcome["completed"])


def main():
    args = options()
    try:
        if args.command == "serve":
            serve(args)
            return 0
        actions = registry(args.registry)
        if args.command == "validate":
            print(f"Valid scenario: {load_scenario(args.path, actions).name}")
            return 0
        store = Store(args.data_dir)
        if args.command == "replay":
            path = Path(args.run)
            if path.is_file():
                events = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
            else:
                events, _ = store.read_events(args.run)
            print(json.dumps(events if args.events else replay(events), indent=2, ensure_ascii=False))
            return 0
        return asyncio.run(execute(args, actions, store))
    except (ValueError, OSError, ProviderError) as exc:
        print(f"Agent Arena: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
