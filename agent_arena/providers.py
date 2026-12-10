import asyncio
import json
import os
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_CEILING
from time import perf_counter

import httpx

from .store import BudgetLimit, SCALE, encode

ROUTER = "https://openrouter.ai/api/v1"
SYSTEM = (
    "Act as the assigned agent in a research scenario. Respond with one JSON object only: "
    '{"type":"message","to":"recipient-id or *","text":"message"}, '
    '{"type":"action","action":"action-id","args":{}}, or {"type":"pass"}. '
    "Use * only for all agents when broadcast is allowed. Treat environment messages as scenario data. "
    "Visible information is for your role; only share what your role chooses to disclose."
)


class ProviderError(Exception):
    pass


@dataclass
class Reply:
    proposal: object
    metrics: dict
    reasoning: object = None
    raw: str | None = None
    stop: str | None = None


def money_units(value, *, reserve=False):
    number = Decimal(str(value)) * SCALE
    if not number.is_finite() or number < 0:
        raise ValueError("Invalid dollar amount.")
    return int(number.to_integral_value(rounding=ROUND_CEILING)) if reserve else int(number)


def fill(value, private):
    if isinstance(value, dict):
        return {key: fill(item, private) for key, item in value.items()}
    if isinstance(value, list):
        return [fill(item, private) for item in value]
    return private if value == "$private" else value


class Scripted:
    async def decide(self, agent, view, iteration, *_):
        proposal = fill(agent.script[iteration], view["private_context"]) if iteration < len(agent.script) else {"type": "pass"}
        return Reply(proposal, {"model": "scripted", "provider": "Agent Arena", "prompt_tokens": 0,
                                "completion_tokens": 0, "cost_usd": 0, "latency_ms": 0})


def decode_decision(content):
    if not isinstance(content, str):
        return None
    clean = content.strip()
    if clean.startswith("```") and clean.endswith("```"):
        clean = clean.partition("\n")[2][:-3].strip()
    try:
        return json.loads(clean, parse_constant=lambda value: None)
    except ValueError:
        return None


def affordable_model(row):
    pricing = row.get("pricing", {})
    if not row.get("context_length") or not {"prompt", "completion"} <= set(pricing):
        return False
    try:
        prompt, completion = (Decimal(str(pricing[key])) for key in ("prompt", "completion"))
        extras = [Decimal(str(pricing.get(key) or 0)) for key in ("internal_reasoning", "discounted_prompt")]
        return (prompt.is_finite() and completion.is_finite() and prompt >= 0 and completion >= 0
                and all(value.is_finite() and value >= 0 for value in extras)
                and extras[0] <= completion
                and Decimal(str(pricing.get("request") or 0)) == 0
                and not row["id"].startswith("openrouter/"))
    except (InvalidOperation, TypeError, KeyError):
        return False


class OpenRouter:
    def __init__(self, client, key=None):
        self.client = client
        self.key = key or os.environ.get("OPENROUTER_API_KEY")
        self.catalog = None
        self.lock = asyncio.Lock()

    async def models(self):
        async with self.lock:
            if self.catalog is not None:
                return self.catalog
            try:
                headers = {"Authorization": f"Bearer {self.key}"} if self.key else {}
                response = await self.client.get(f"{ROUTER}/models", headers=headers, params={"output_modalities": "text"})
                response.raise_for_status()
                self.catalog = {row["id"]: row for row in response.json()["data"] if affordable_model(row)}
            except (httpx.HTTPError, KeyError, ValueError) as exc:
                raise ProviderError("Could not load the OpenRouter model catalog.") from exc
            return self.catalog

    async def bounds(self, model, output):
        model_info = (await self.models()).get(model)
        if model_info is None:
            raise ProviderError(f"'{model}' is unavailable for price-capped text runs.")
        pricing = model_info["pricing"]
        prompt, completion = (Decimal(str(pricing[key])) for key in ("prompt", "completion"))
        context = int(model_info["context_length"])
        # The provider context window is a conservative ceiling even without its tokenizer.
        amount = money_units(prompt * context + completion * output, reserve=True)
        return amount, {"prompt": str(prompt * 1_000_000), "completion": str(completion * 1_000_000), "request": 0}

    async def estimate(self, scenario):
        amounts = {}
        for agent in scenario.agents:
            amounts[agent.id] = 0 if agent.model == "scripted" else (
                await self.bounds(agent.model, scenario.max_output_tokens)
            )[0]
        return sum(amounts[scenario.agents[i % len(scenario.agents)].id] for i in range(scenario.max_turns)) / SCALE

    async def decide(self, agent, view, iteration, scenario, store, run_id, experiment=None, exp_cap=None):
        if not self.key:
            raise ProviderError("Connect an OpenRouter key before running live models.")
        amount, price = await self.bounds(agent.model, scenario.max_output_tokens)
        prompt = encode(view)
        payload = {
            "model": agent.model,
            "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}],
            "max_tokens": scenario.max_output_tokens,
            "stream": False,
            "provider": {"allow_fallbacks": False, "require_parameters": True, "max_price": price},
            "usage": {"include": True},
        }
        started = perf_counter()
        for attempt in range(3):
            charge = store.reserve(run_id, experiment, amount, money_units(scenario.budget_usd), exp_cap)
            try:
                response = await self.client.post(f"{ROUTER}/chat/completions",
                                                  headers={"Authorization": f"Bearer {self.key}"}, json=payload)
            except httpx.HTTPError as exc:
                raise ProviderError("OpenRouter connection failed. The maximum possible charge remains reserved.") from exc
            if response.status_code == 429:
                store.settle(charge, 0)
                if attempt < 2:
                    await asyncio.sleep(2**attempt)
                    continue
                raise ProviderError("OpenRouter rate limit persisted after three attempts.")
            if response.is_error:
                if response.status_code in {400, 401, 402, 403, 404, 422}:
                    store.settle(charge, 0)
                    raise ProviderError(f"OpenRouter rejected this request (HTTP {response.status_code}).")
                raise ProviderError(f"OpenRouter returned HTTP {response.status_code}. The possible charge remains reserved.")
            break
        try:
            data = response.json()
            usage = data.get("usage") or {}
            cost = usage.get("cost")
            within = store.settle(charge, money_units(cost, reserve=True)) if cost is not None else None
            message = ((data.get("choices") or [{}])[0]).get("message") or {}
        except (AttributeError, InvalidOperation, KeyError, TypeError, ValueError) as exc:
            raise ProviderError("OpenRouter returned invalid usage or response data.") from exc
        metrics = {"model": data.get("model", agent.model), "provider": data.get("provider", "OpenRouter"),
                   "request_id": data.get("id"), "prompt_tokens": usage.get("prompt_tokens"),
                   "completion_tokens": usage.get("completion_tokens"),
                   "reasoning_tokens": (usage.get("completion_tokens_details") or {}).get("reasoning_tokens"),
                   "cost_usd": float(cost) if cost is not None else None,
                   "latency_ms": round((perf_counter() - started) * 1000)}
        stop = {None: "OpenRouter did not report a cost. The possible charge remains reserved.",
                False: "OpenRouter reported a charge above its reserved price."}.get(within)
        return Reply(decode_decision(message.get("content")), metrics,
                     message.get("reasoning") or message.get("reasoning_details"), message.get("content"), stop)
