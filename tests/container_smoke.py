"""Check the browser workspace and a saved template across Docker restarts."""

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


def main():
    if len(sys.argv) == 2:
        restored = json.loads(get(f"/api/scenarios/{sys.argv[1]}"))
        assert restored["name"] == "Container persistence test"
        assert restored["agents"][0]["model"] is None
        return
    assert "Agent Arena" in get("/")
    assert "Connect OpenRouter" in get("/assets/arena.js")
    scenario = json.loads(get("/api/templates/puzzle"))
    scenario["name"] = "Container persistence test"
    print(json.loads(get("/api/scenarios", {"scenario": scenario}))["id"])


if __name__ == "__main__":
    main()
