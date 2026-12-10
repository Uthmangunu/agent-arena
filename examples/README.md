# Scenario files

The editor and CLI use the same version 1 YAML format. Start by exporting a scenario from the canvas or copying one of the [starter files](../agent_arena/templates).

| Field | Meaning |
| --- | --- |
| `name`, `description` | Scenario title and the environment description all agents see. |
| `agents` | Ordered agent definitions. Give each a unique `id`, a display `name`, an `identity`, optional `private_context`, and a `model`. Use `scripted` or an OpenRouter model ID. |
| `agents[].script` | Scripted decisions such as `{type: message, to: sam, text: Hello}`, `{type: action, action: reserve, args: {units: 1}}`, or `{type: pass}`. The literal value `$private` resolves to that agent’s private information. |
| `actions` | Action IDs to add to the environment. List built-in actions or IDs from the local Python registry. |
| `links` | Directed permissions. A link from an agent to another agent permits messages. A link from an agent to an action permits that action. An agent can use `to: "*"` if it can message every other agent. |
| `initial_state` | Starting state as a mapping of keys to JSON-compatible values. |
| `state_visibility` | Map private state keys to permitted agent IDs. Use an empty list for runner-only state. Unlisted state keys are public. |
| `events` | Scheduled messages with `id`, `label`, `turn`, `text`, and optional `recipients`. Messages are delivered before that numbered turn. |
| `outcomes` | Values to highlight at the end of the run. Each entry has a display `label` and a state `key`. |
| `max_turns`, `stop_keyword` | Round-robin turn count and optional literal phrase that ends a run when sent in a message. |
| `budget_usd`, `max_output_tokens` | Run budget and per-call output limit. |
| `layout` | Optional canvas positions by node ID. The engine ignores layout. |

The selected scenario determines how to interpret results. For example, the resource pool tracks units left and reservations. The puzzle records whether the proposed answer matched the hidden answer.

| Built-in action | Required state | Arguments |
| --- | --- | --- |
| `reserve`, `release` | Integer `available` and a `reservations` mapping. | Integer `units` from 1 to 100. |
| `share_clue` | A `clues` mapping keyed by agent ID. | Text `clue`. |
| `submit_answer` | A `clues` mapping with three entries and a string `answer`. Updates `solved`. | Text `answer`. |
| `resolve_case` | Integer `refund_limit`. Updates `resolution`. | Non-negative integer `refund`. |

In an experiment YAML file, `scenario` is a path relative to the experiment file. `sweep` maps agent IDs to lists of models to try, `repeats` sets runs per combination, and `budget_usd` and `concurrency` set the shared spending limit and number of workers.
