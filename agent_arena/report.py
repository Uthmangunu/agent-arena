from collections import defaultdict
from html import escape

from .store import encode


def box(data):
    return f"<pre>{escape(encode(data))}</pre>"


def page(title, body):
    return (
        '<!doctype html><html lang="en"><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        f'<title>{escape(title)} · Agent Arena</title><style>'
        'body{font:16px system-ui,sans-serif;max-width:60rem;margin:3rem auto;padding:0 1rem;color:#19222b;background:#f5f7f7}'
        'article,section{padding:1rem;margin:1rem 0;background:white;border:1px solid #dce1e3;border-radius:10px}'
        'pre{white-space:pre-wrap;overflow-wrap:anywhere}h1,h2{line-height:1.2}summary{cursor:pointer}'
        '</style><main>'
        f'<p>AGENT ARENA</p><h1>{escape(title)}</h1>{body}</main></html>'
    )


def run_body(events, private=False, reasoning=False):
    names = {agent["id"]: agent["name"] for agent in events[0]["scenario"]["agents"]}
    parts = []
    for event in events[1:]:
        kind = event["type"]
        if kind == "outcome":
            state = event["state"] if private else event["public_state"]
            results = event["results"] if private else event["public_results"]
            parts.append(f'<section><h2>Outcome</h2><p>{escape(event["reason"])}</p>'
                         f'{box(results or state)}<h3>Usage by agent</h3>{box(event["metrics"])}</section>')
            continue
        if event.get("recipients") is not None and not private:
            continue
        if kind == "rejected" and not private:
            continue
        if kind not in {"message", "observation", "injection", "action", "rejected", "error", "turn"}:
            continue
        trace = event.get("reasoning")
        if kind == "turn" and (not reasoning or not trace):
            continue
        actor = event.get("actor", "Environment")
        caption = f'Turn {event.get("turn", 0)} · {names.get(actor, actor)} · {kind.title()}'
        extra = ""
        if event.get("recipients") is not None:
            target = ", ".join(names.get(key, key) for key in event["recipients"]) or "No agents"
            extra = f"<p>Visible to {escape(target)}</p>"
        if kind == "action":
            updates = event["updates"] if private else event["public_updates"]
            extra += box(updates) if updates else ""
        if trace and reasoning:
            extra += f'<details><summary>Provider reasoning</summary>{box(trace)}</details>'
        parts.append(f'<article><strong>{escape(caption)}</strong><p>{escape(event.get("text", ""))}</p>{extra}</article>')
    return "".join(parts)


def run_report(events, private=False, reasoning=False):
    if not events:
        raise ValueError("The run does not have an event record yet.")
    return page(events[0]["scenario"]["name"], run_body(events, private, reasoning))


def experiment_report(result, store, private=False, reasoning=False):
    groups = defaultdict(list)
    for trial in result["trials"]:
        if "models" in trial:
            groups[encode(trial["models"])].append(trial)
    summaries = []
    for trials in groups.values():
        outcomes = [trial["outcome"] for trial in trials]
        summaries.append({
            "models": trials[0]["models"], "trials": len(trials), "completion_rate": round(sum(x["completed"] for x in outcomes) / len(trials), 3),
            "rejections_by_trial": [x["rejected_actions"] for x in outcomes],
            "cost_usd_by_trial": [sum(agent["cost_usd"] for agent in x["metrics"].values()) for x in outcomes],

            "rejection_rate": round(sum(x["rejected_actions"] for x in outcomes) / max(1, sum(x["turns"] for x in outcomes)), 3),
            "tokens_by_trial": [sum(agent["prompt_tokens"] + agent["completion_tokens"] for agent in x["metrics"].values()) for x in outcomes],
            "outcomes": [(x["results"] or x["state"]) if private else (x["public_results"] or x["public_state"]) for x in outcomes],
        })
    body = f'<section><h2>Results by model grouping</h2>{box(summaries)}</section>'
    for index, trial in enumerate(result["trials"], 1):
        if "run_id" not in trial:
            body += f'<p>Trial {index} could not complete.</p>'
            continue
        events, _ = store.read_events(trial["run_id"])
        body += (f'<section><details><summary>Trial {index} · {escape(encode(trial["models"]))}</summary>'
                 f'{run_body(events, private, reasoning)}</details></section>')
    return page(result["name"], body)
