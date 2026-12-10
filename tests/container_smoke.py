"""Check the user-facing Docker workflow against a running workspace."""

import json
import os
import sys
from urllib.request import Request, urlopen

BASE = f"http://127.0.0.1:{os.environ.get('ARENA_PORT', '3000')}"


def get(path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = Request(BASE + path, data=data, headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=15) as response:
        return response.read().decode()


def verify_run(run_id):
    events = json.loads(get(f"/api/runs/{run_id}"))
    assert events[0]["type"] == "start", events
    assert events[-1]["type"] == "outcome" and events[-1]["completed"], events
    assert events[-1]["state"]["solved"] is True, events[-1]


def main():
    if len(sys.argv) == 2:
        verify_run(sys.argv[1])
        return
    assert "Agent Arena" in get("/")
    assert "Observation room" in get("/assets/arena.js")
    scenario = json.loads(get("/api/templates/puzzle"))
    run_id = json.loads(get("/api/runs", scenario))["id"]
    assert "event: complete" in get(f"/api/runs/{run_id}/stream")
    verify_run(run_id)
    print(run_id)


if __name__ == "__main__":
    main()
