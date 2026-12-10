import asyncio
import itertools
from copy import deepcopy
from hashlib import sha256

from jsonschema import Draft202012Validator

from .providers import ProviderError, Scripted, money_units
from .scenario import Rejected, model_dict, verify
from .store import BudgetLimit, Log, encode


def visible_state(scenario, state, agent_id=None):
    return {key: value for key, value in state.items() if key not in scenario.state_visibility
            or agent_id in scenario.state_visibility[key]}


def starting_view(scenario, state, agent, actions):
    targets = [link.target for link in scenario.links if link.source == agent.id]
    peers = [{"id": peer.id, "name": peer.name} for peer in scenario.agents if peer.id in targets]
    return {
        "agent": agent.id, "name": agent.name, "identity": agent.identity, "private_context": agent.private_context,
        "environment": scenario.description, "state": visible_state(scenario, state, agent.id),
        "can_message": peers, "broadcast_allowed": len(peers) == len(scenario.agents) - 1 and bool(peers),
        "actions": [actions[key].public(key) for key in scenario.actions if key in targets],
    }


def action_result(action, actor, args, state, agent_ids):
    if not isinstance(args, dict):
        raise Rejected("An action needs an object containing its arguments.")
    error = next(Draft202012Validator(action.schema).iter_errors(args), None)
    if error:
        key = ".".join(map(str, error.absolute_path))
        raise Rejected(f"Invalid action arguments{f' for {key}' if key else ''}: {error.validator}.")
    result = action.handler(actor, deepcopy(args), deepcopy(state))
    if not isinstance(result, dict) or not isinstance(result.get("updates", {}), dict):
        raise Rejected("The environment rule did not return state updates in the expected format.")
    updates = result.get("updates", {})
    observations = result.get("observations", [])
    if not isinstance(observations, list) or any(not isinstance(key, str) for key in updates):
        raise Rejected("The environment rule returned invalid updates or observations.")
    for observation in observations:
        if not isinstance(observation, dict) or not isinstance(observation.get("text"), str):
            raise Rejected("An observation from the environment rule is missing its text.")
        recipients = observation.get("recipients")
        if recipients is not None and (not isinstance(recipients, list) or
                                      any(not isinstance(item, str) or item not in agent_ids for item in recipients)):
            raise Rejected("The environment rule returned an unknown observation recipient.")
    try:
        encode({"updates": updates, "observations": observations})
    except (TypeError, ValueError, RecursionError) as exc:
        raise Rejected("Environment updates must be JSON data.") from exc
    return updates, observations


async def run_scenario(scenario, actions, store, run_id, router=None, experiment=None, exp_cap=None):
    verify(scenario, actions)
    snapshot = model_dict(scenario)
    snapshot.pop("layout")
    state = deepcopy(scenario.initial_state)
    log = Log(store.events_path(run_id))
    log.write("start", scenario=snapshot, fingerprints={key: actions[key].fingerprint for key in scenario.actions})
    store.set_status(run_id, "running")
    history = []
    agent_ids = {agent.id for agent in scenario.agents}
    all_metrics = {agent.id: {"turns": 0, "prompt_tokens": 0, "completion_tokens": 0,
                              "cost_usd": 0, "unpriced_calls": 0} for agent in scenario.agents}
    rejected = 0
    finished_turn = 0
    stop = "Turn limit reached"
    scripted = Scripted()

    def publish(kind, turn, actor, content, recipients=None):
        row = log.write(kind, turn=turn, actor=actor, text=content, recipients=recipients)
        history.append(row)

    for turn in range(1, scenario.max_turns + 1):
        agent = scenario.agents[(turn - 1) % len(scenario.agents)]
        view = starting_view(scenario, state, agent, actions)
        for event in scenario.events:
            if event.turn == turn:
                publish("injection", turn, event.label, event.text, event.recipients)
        view["messages"] = [
            {key: row[key] for key in ("actor", "text", "type", "turn")} for row in history
            if row["recipients"] is None or agent.id in row["recipients"] or (row["type"] == "message" and row["actor"] == agent.id)
        ]
        view["turn"] = turn
        try:
            provider = scripted if agent.model == "scripted" else router
            if provider is None:
                raise ProviderError("This scenario needs an OpenRouter connection.")
            reply = await provider.decide(agent, view, (turn - 1) // len(scenario.agents),
                                          scenario, store, run_id, experiment, exp_cap)
        except (BudgetLimit, ProviderError) as exc:
            stop = str(exc)
            log.write("error", turn=turn, actor=agent.id, text=stop)
            break

        finished_turn = turn
        totals = all_metrics[agent.id]
        totals["turns"] += 1
        for field in ("prompt_tokens", "completion_tokens", "cost_usd"):
            totals[field] += reply.metrics.get(field) or 0
        totals["unpriced_calls"] += reply.metrics.get("cost_usd") is None
        log.write("turn", turn=turn, actor=agent.id, metrics=reply.metrics, reasoning=reply.reasoning)
        decision = reply.proposal
        keyword_hit = False
        try:
            if not isinstance(decision, dict):
                raise Rejected("The agent did not return a JSON decision.")
            kind = decision.get("type")
            if kind == "pass":
                log.write("pass", turn=turn, actor=agent.id)
            elif kind == "message":
                target, content = decision.get("to"), decision.get("text")
                if not isinstance(content, str) or not content.strip() or len(content) > 4000:
                    raise Rejected("Messages must contain 1–4000 characters.")
                if target == "*" and view["broadcast_allowed"]:
                    recipients = None
                elif isinstance(target, str) and target in {peer["id"] for peer in view["can_message"]}:
                    recipients = [target]
                else:
                    raise Rejected("That recipient is outside the agent’s message permissions.")
                publish("message", turn, agent.id, content, recipients)
                if scenario.stop_keyword and scenario.stop_keyword in content:
                    keyword_hit = True
            elif kind == "action":
                key = decision.get("action")
                if not isinstance(key, str) or key not in {item["id"] for item in view["actions"]}:
                    raise Rejected("That environment action is outside the agent’s permissions.")
                try:
                    updates, observations = action_result(actions[key], agent.id, decision.get("args"), state, agent_ids)
                except Rejected:
                    raise
                except Exception as exc:
                    raise Rejected(f"The Python rule raised {type(exc).__name__}.") from exc
                public_updates = visible_state(scenario, updates)
                log.write("action", turn=turn, actor=agent.id, action=key, args=decision["args"], updates=updates,
                          public_updates=public_updates, text=actions[key].label)
                state.update(updates)
                for observation in observations:
                    publish("observation", turn, agent.id, observation["text"], observation.get("recipients"))
            else:
                raise Rejected("Choose a message, environment action, or pass.")
        except Rejected as exc:
            rejected += 1
            log.write("rejected", turn=turn, actor=agent.id, text=str(exc), proposal=decision, raw=reply.raw)

        if reply.stop:
            stop = reply.stop
            log.write("error", turn=turn, actor=agent.id, text=stop)
            break
        if keyword_hit:
            stop = "Stop phrase detected"
            break

    outcome = {
        "reason": stop, "completed": stop in {"Turn limit reached", "Stop phrase detected"},
        "turns": finished_turn, "rejected_actions": rejected, "state": state,
        "public_state": visible_state(scenario, state),
        "results": {item.label: state.get(item.key) for item in scenario.outcomes},
        "public_results": {item.label: state.get(item.key) for item in scenario.outcomes
                           if item.key not in scenario.state_visibility},
        "metrics": all_metrics,
    }
    log.write("outcome", **outcome)
    store.set_status(run_id, "finished")
    return outcome


async def guarded_run(scenario, actions, store, run_id, *args):
    try:
        return await run_scenario(scenario, actions, store, run_id, *args)
    except Exception:
        store.set_status(run_id, "failed")
        raise


def replay(events):
    if not events or events[0]["type"] != "start":
        raise ValueError("This log has no starting scenario.")
    state = deepcopy(events[0]["scenario"]["initial_state"])
    for event in events:
        if event["type"] == "action":
            state.update(event["updates"])
    return state


def combinations(spec, scenario):
    keys = list(spec.sweep)
    if not set(keys) <= {agent.id for agent in scenario.agents}:
        raise ValueError("A model sweep refers to an unknown agent ID.")
    count = spec.repeats
    for values in spec.sweep.values():
        count *= len(values)
    if count > 1000:
        raise ValueError("Limit each experiment to 1,000 trials.")
    for index, values in enumerate(itertools.product(*spec.sweep.values())):
        changes = dict(zip(keys, values))
        resolved = scenario.model_copy(deep=True)
        for agent in resolved.agents:
            if agent.id in changes:
                agent.model = changes[agent.id]
        for repeat in range(spec.repeats):
            yield f"{index}:{repeat}", changes, resolved


async def run_experiment(spec, scenario, actions, store, router, dry_run=False):
    trials = list(combinations(spec, scenario))
    snapshot = spec.model_dump(exclude={"concurrency", "scenario", "budget_usd"})
    snapshot["scenario"] = model_dict(scenario)
    snapshot["scenario"].pop("layout")
    snapshot["actions"] = {key: actions[key].fingerprint for key in scenario.actions}
    tag = sha256(encode(snapshot).encode()).hexdigest()
    caps = {}
    for _, _, item in trials:
        models = tuple(agent.model for agent in item.agents)
        if models not in caps:
            caps[models] = await router.estimate(item)
    ceiling = round(sum(caps[tuple(agent.model for agent in item.agents)] for _, _, item in trials), 9)
    plan = {"experiment": tag, "name": spec.name, "trial_count": len(trials),
            "upper_bound_usd": ceiling, "budget_usd": spec.budget_usd}
    if dry_run:
        return plan
    with store.experiment_lock(tag):
        completed = store.completed_trials(tag)
        available = asyncio.Semaphore(spec.concurrency)

        async def trial(item):
            key, models, resolved = item
            if key in completed:
                run_id = completed[key]
                events, _ = store.read_events(run_id)
                return {"run_id": run_id, "models": models, "resumed": True, "outcome": events[-1]}
            async with available:
                run_id = store.queue_run(resolved.name, tag, key)
                outcome = await guarded_run(resolved, actions, store, run_id, router, tag, money_units(spec.budget_usd))
                return {"run_id": run_id, "models": models, "resumed": False, "outcome": outcome}

        results = await asyncio.gather(*(trial(item) for item in trials), return_exceptions=True)
        return {**plan, "trials": [
            result if isinstance(result, dict) else {"trial": trials[i][0], "error": str(result)}
            for i, result in enumerate(results)
        ]}
