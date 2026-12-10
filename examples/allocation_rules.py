"""Enable with: arena serve --registry examples/allocation_rules.py"""
from agent_arena.scenario import Action, Rejected, UNITS, reserve


def reserve_fair_share(actor, args, state):
    held = state.get("reservations", {}).get(actor, 0)
    if held + args["units"] > 2:
        raise Rejected("Each agent may hold at most two units.")
    return reserve(actor, args, state)


ACTIONS = {
    "fair_share": Action("Reserve a fair share", "Limit each agent to two units.", UNITS, reserve_fair_share),
}
