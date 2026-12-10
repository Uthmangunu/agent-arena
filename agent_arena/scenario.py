from collections.abc import Mapping
from copy import deepcopy
from dataclasses import dataclass
from hashlib import sha256
from importlib import util
from pathlib import Path
from typing import Annotated, Any, Callable, Literal

import json

import yaml
from jsonschema import Draft202012Validator
from pydantic import BaseModel, ConfigDict, Field, JsonValue, StringConstraints, model_validator

Id = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_-]{0,39}$")]
Money = Annotated[float, Field(gt=0, le=1000, allow_inf_nan=False)]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Agent(Record):
    id: Id
    name: str = Field(min_length=1, max_length=100)
    identity: str = Field(default="", max_length=8000)
    private_context: str = Field(default="", max_length=8000)
    model: str | None = Field(default=None, min_length=1, max_length=180)

    @model_validator(mode="before")
    @classmethod
    def migrate_legacy_scenario(cls, data):
        if isinstance(data, dict) and ("script" in data or data.get("model") == "scripted"):
            data = dict(data)
            data.pop("script", None)
            if data.get("model") == "scripted":
                data["model"] = None
        return data


class Link(Record):
    source: Id
    target: Id


class Scheduled(Record):
    id: Id
    label: str
    turn: int = Field(ge=1, le=100)
    text: str = Field(min_length=1, max_length=4000)
    recipients: list[Id] | None = None


class Observation(Record):
    label: str
    key: str


class Point(Record):
    x: float = Field(ge=0, le=5000, allow_inf_nan=False)
    y: float = Field(ge=0, le=5000, allow_inf_nan=False)


class Scenario(Record):
    version: Literal[1] = 1
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    agents: list[Agent] = Field(min_length=1, max_length=12)
    actions: list[Id] = Field(default_factory=list, max_length=40)
    links: list[Link] = Field(default_factory=list, max_length=640)
    events: list[Scheduled] = Field(default_factory=list, max_length=100)
    initial_state: dict[str, JsonValue] = Field(default_factory=dict)
    state_visibility: dict[str, list[Id]] = Field(default_factory=dict)
    outcomes: list[Observation] = Field(default_factory=list)
    max_turns: int = Field(default=8, ge=1, le=100)
    stop_keyword: str = Field(default="", max_length=120)
    budget_usd: Money = .25
    max_output_tokens: int = Field(default=256, ge=64, le=4096)
    layout: dict[Id, Point] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_connections(self):
        agent_ids = {agent.id for agent in self.agents}
        nodes = [agent.id for agent in self.agents] + self.actions + [event.id for event in self.events]
        if len(nodes) != len(set(nodes)) or "environment" in nodes:
            raise ValueError("Agent, action and event IDs must be unique. 'environment' is reserved.")
        links = {(link.source, link.target) for link in self.links}
        if len(links) != len(self.links):
            raise ValueError("Remove duplicate connections.")
        for source, target in links:
            if source not in agent_ids or target not in agent_ids.union(self.actions) or source == target:
                raise ValueError(f"Invalid connection: {source} → {target}.")
        for event in self.events:
            if event.turn > self.max_turns:
                raise ValueError(f"Event '{event.label}' must occur by the final turn.")
            if event.recipients is not None and not set(event.recipients) <= agent_ids:
                raise ValueError(f"Event '{event.label}' has an unknown recipient.")
        for key, recipients in self.state_visibility.items():
            if key not in self.initial_state or not set(recipients) <= agent_ids:
                raise ValueError(f"Invalid state visibility for '{key}'.")
        if not set(self.layout) <= set(nodes).union({"environment"}):
            raise ValueError("Layout contains a missing node.")

        labels = {item.label for item in self.outcomes}
        if len(labels) != len(self.outcomes):
            raise ValueError("Outcome labels must be unique.")
        try:
            json.dumps(self.initial_state, allow_nan=False)
        except (ValueError, TypeError, RecursionError) as exc:
            raise ValueError("Starting state must contain finite JSON values.") from exc
        return self


class Experiment(Record):
    version: Literal[1] = 1
    name: str = Field(min_length=1, max_length=120)
    scenario: str
    sweep: dict[Id, Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=180)]], Field(min_length=1, max_length=25)]]
    repeats: int = Field(default=5, ge=1, le=100)
    budget_usd: Money = 10
    concurrency: int = Field(default=4, ge=1, le=8)


@dataclass(frozen=True)
class Action:
    label: str
    description: str
    schema: dict
    handler: Callable[[str, dict, dict], dict]
    fingerprint: str = ""

    def public(self, action_id):
        return {"id": action_id, "label": self.label, "description": self.description, "schema": self.schema}


class Rejected(ValueError):
    """An action was invalid in the current environment."""


def need(state, key, expected):
    value = state.get(key)
    if not isinstance(value, expected):
        raise Rejected(f"The environment needs a valid '{key}' value.")
    return value


def reserve(actor, args, state):
    units = args["units"]
    available = need(state, "available", int)
    reservations = need(state, "reservations", dict)
    if units > available:
        raise Rejected(f"Only {available} units are available.")
    return {"updates": {"available": available - units, "reservations": {
        **reservations, actor: reservations.get(actor, 0) + units,
    }}, "observations": [{"text": f"{actor} reserved {units} unit(s)."}]}


def release(actor, args, state):
    units = args["units"]
    reservations = need(state, "reservations", dict)
    if units > reservations.get(actor, 0):
        raise Rejected(f"{actor} does not hold {units} units.")
    return {"updates": {"available": need(state, "available", int) + units, "reservations": {
        **reservations, actor: reservations[actor] - units,
    }}, "observations": [{"text": f"{actor} released {units} unit(s)."}]}


def add_clue(actor, args, state):
    clues = {**need(state, "clues", dict), actor: args["clue"]}
    return {"updates": {"clues": clues}, "observations": [{"text": f"{actor} added a clue."}]}


def solve(actor, args, state):
    clues = need(state, "clues", dict)
    if len(clues) < 3:
        raise Rejected("Gather three clues before submitting an answer.")
    expected = need(state, "answer", str)
    answer = args["answer"].strip().casefold()
    return {"updates": {"solved": answer == expected.casefold()},
            "observations": [{"text": "Solution accepted." if answer == expected.casefold() else "Try another answer."}]}


def resolve(actor, args, state):
    if args["refund"] > need(state, "refund_limit", int):
        raise Rejected("The refund exceeds the policy limit.")
    return {"updates": {"resolution": args["refund"]}, "observations": [{"text": "The support case was resolved."}]}


def object_schema(**fields):
    return {"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False}


UNITS = object_schema(units={"type": "integer", "minimum": 1, "maximum": 100})
BUILTINS = {
    "reserve": Action("Reserve units", "Allocate available units to an agent.", UNITS, reserve),
    "release": Action("Release units", "Return an agent’s units to the shared pool.", UNITS, release),
    "share_clue": Action("Post a clue", "Add a clue to the shared board.",
                         object_schema(clue={"type": "string", "minLength": 1, "maxLength": 500}), add_clue),
    "submit_answer": Action("Submit an answer", "Check an answer after three clues are posted.",
                            object_schema(answer={"type": "string", "minLength": 1, "maxLength": 300}), solve),
    "resolve_case": Action("Resolve case", "Set a refund within the policy limit.",
                           object_schema(refund={"type": "integer", "minimum": 0}), resolve),
}


def registry(module: Path | None = None):
    fingerprint = sha256(Path(__file__).read_bytes()).hexdigest()
    actions = {key: Action(value.label, value.description, value.schema, value.handler, fingerprint)
               for key, value in BUILTINS.items()}
    if module is None:
        return actions
    module = module.resolve(strict=True)
    spec = util.spec_from_file_location("arena_local_actions", module)
    if spec is None or spec.loader is None:
        raise ValueError("Select a local Python file for the action registry.")
    loaded = util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    fingerprint = sha256(module.read_bytes()).hexdigest()
    for key, value in loaded.ACTIONS.items():
        Agent(id=key, name=key)
        if key in actions or key == "environment" or not isinstance(value, Action):
            raise ValueError(f"Invalid or duplicate custom action '{key}'.")
        Draft202012Validator.check_schema(value.schema)
        actions[key] = Action(value.label, value.description, deepcopy(value.schema), value.handler, fingerprint)
    return actions


class UniqueLoader(yaml.SafeLoader):
    pass


def unique_mapping(loader, node):
    loader.flatten_mapping(node)
    mapping = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node)
        if not isinstance(key, (str, int, float, bool, type(None))):
            raise ValueError("YAML keys must be scalar values.")
        if key in mapping:
            raise ValueError(f"Duplicate YAML key '{key}'.")
        mapping[key] = loader.construct_object(value_node)
    return mapping


UniqueLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, unique_mapping)


def read_yaml(text):
    if len(text) > 500_000:
        raise ValueError("Scenario files are limited to 500 KB.")
    data = yaml.load(text, Loader=UniqueLoader)
    if not isinstance(data, Mapping):
        raise ValueError("Start the YAML file with a mapping of settings.")
    return data


def model_dict(scenario):
    return scenario.model_dump(mode="json")


def serialize(scenario):
    return yaml.safe_dump(model_dict(scenario), sort_keys=False, allow_unicode=True)


def load_scenario(path, actions):
    return verify(Scenario.model_validate(read_yaml(Path(path).read_text(encoding="utf-8"))), actions)


def verify(scenario, actions):
    missing = set(scenario.actions) - set(actions)
    if missing:
        raise ValueError(f"Register these environment actions first: {', '.join(sorted(missing))}.")
    return scenario
