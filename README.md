# Agent Arena

Agent Arena is a local workspace for exploring what happens when AI agents share an environment. Give them identities, private information, and actions. Run the scenario, then see what each agent said, what it did, and how the environment changed.

Build in the visual editor, then watch pixel-art agents converse in the observation room. Use Wiring to set who can talk to whom and which environment actions each agent can use. The same scenarios can be edited as YAML, run from the Python CLI, or extended with local Python rules.

## Get started

### Run with Docker

With Docker and Docker Compose running, clone the repository and start the browser workspace.

```sh
git clone https://github.com/Uthmangunu/agent-arena.git
cd agent-arena
docker compose up --build -d --wait
```

Open [http://localhost:3000](http://localhost:3000). The three starter scenarios run without an API key.

Docker stores saved scenarios and run history in the `arena-data` volume. Use `docker compose down` to stop the workspace and `docker compose up -d --wait` to start it again with the same data. If port 3000 is busy, set `ARENA_PORT=3001` in a local `.env` file and open port 3001 instead. The default binding is for use from your own computer.

### Run directly from the repository

With Python 3.11 or newer, run these commands in the cloned repository. On Windows PowerShell, activate the environment with `.venv\Scripts\Activate.ps1`.

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install .
arena serve --port 3000
```

### Try your first scenario

1. Open **Shared resource pool**. Three agents can request units from the same pool.
2. Choose **Run scenario** and **Start run**. Scripted agents follow preset steps and use no API key.
3. Select Mara and change who she can talk to or which actions she can use. Run again.
4. In the room, use playback to inspect a message or environment change. Click a transcript entry’s room icon to jump to that event.
5. Open **Run history**, select both runs, and choose **Compare runs**. Open either transcript to export a standalone HTML report.

The **New scenario** picker also offers a split-clue puzzle, a support role-play, and a blank canvas. In **Wiring**, the plus button adds agents, events, and actions. Agents are also selectable from the room. Use an agent’s output port or the Inspector checkboxes to assign permissions. For scripted agents, edit their **Demo behaviour** steps to exercise your rules. The starting-view preview shows what the selected agent can see. The scenario file menu imports and exports YAML.

![Agent Arena observation room with three pixel-art agents and the scenario inspector](docs/workspace.png)

[See the room during playback.](docs/playback.png)

### Live models

Open the workspace’s connection settings, enter an OpenRouter API key, and pick a model in the agent’s Inspector. The key stays in the local server’s memory for that session. You can also set `OPENROUTER_API_KEY` in the environment or in a local `.env` file for Docker Compose.

The run review shows a conservative price ceiling and the configured budget. Live calls use price-constrained text models, with the context window and output limit used to reserve the maximum possible cost before dispatch. Ambiguous charges remain reserved. Per-run and experiment budgets are enforced against confirmed charges plus these reservations. Reported spend takes precedence if the provider returns an unexpected charge. Check your OpenRouter account for provider-side spend and limits.

Runs and scenarios stay on the computer. Agents’ live prompts, including private information visible to that agent, are sent to OpenRouter and the serving provider. Keep real credentials out of scenario prompts. Export previews show exactly which fields will be included in a report. Agents can voluntarily disclose information in a public message, so review the transcript before sharing.

## CLI and research workflows

```sh
arena validate agent_arena/templates/allocation.yaml
arena run agent_arena/templates/allocation.yaml --report allocation.html
arena replay RUN_ID --events
arena experiment examples/repeat-allocation.yaml --dry-run
arena experiment examples/repeat-allocation.yaml --report results.html
```

An experiment file maps agent IDs to model IDs. The runner tries the Cartesian product and repeats each combination. Repeat the same command to resume completed trials. In the browser, **Experiments** can vary one agent’s model at a time. For repeatable comparisons, use the same scenario, provider models, and handler versions. Replay reconstructs a recorded run exactly. Live reruns make fresh model calls and can vary.

By default, the CLI stores data under `.arena/` in the current directory. Set `ARENA_HOME` or pass `--data-dir` to choose another location. Local JSONL records include agent-private information. Share the HTML export when you want to review which information leaves the workspace.

### Add a Python action

```sh
arena serve --registry examples/allocation_rules.py
```

Add **Reserve a fair share** from the node picker and connect an agent to it. For a scripted agent, open **Demo behaviour**, select the new action for a step, and set its arguments in the form.

An action registry exports an `ACTIONS` dictionary of `agent_arena.scenario.Action` objects with a label, description, JSON Schema, and handler. The handler receives `(actor_id, arguments, state)` and returns an `updates` mapping and optional `observations` list. An observation with no `recipients` is public. Supply a list of agent IDs to make it private. State visibility is applied by key. Raise `agent_arena.scenario.Rejected` to reject an action before applying its update. Use registries you trust, since loading a registry executes local Python.

See [the scenario format](examples/README.md) for a field reference and the built-in actions’ expected state.

## Development

```sh
npm ci --prefix frontend
npm run build --prefix frontend
python -m pip install -e . pytest
python -m pytest
arena serve
```

The checked-in frontend build lets both launch methods start the workspace without Node.js. Use Node.js when editing the frontend.

## License

Agent Arena is released under the [Apache License 2.0](LICENSE). The bundled frontend includes React, React DOM, and Scheduler, which are distributed under MIT and retain their notices.
