import json
import os
import re
import sqlite3
import uuid
from contextlib import contextmanager
from pathlib import Path

SCALE = 10**9
VALID_NAME = re.compile(r"^[a-f0-9]{32}$")


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


class BudgetLimit(Exception):
    pass


class Store:
    def __init__(self, root):
        self.root = Path(root)
        self.runs = self.root / "runs"
        self.scenarios = self.root / "scenarios"
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.runs.mkdir(exist_ok=True, mode=0o700)
        self.scenarios.mkdir(exist_ok=True, mode=0o700)
        with self.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS runs (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL,
                    created TEXT DEFAULT CURRENT_TIMESTAMP, experiment TEXT, trial TEXT
                );
                CREATE INDEX IF NOT EXISTS trial_runs ON runs(experiment, trial);
                CREATE TABLE IF NOT EXISTS charges (
                    id TEXT PRIMARY KEY, run TEXT NOT NULL, experiment TEXT,
                    reserved INTEGER NOT NULL, actual INTEGER
                );
                CREATE INDEX IF NOT EXISTS run_charges ON charges(run);
                CREATE INDEX IF NOT EXISTS experiment_charges ON charges(experiment);
            """)

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.root / "arena.sqlite3", timeout=15)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def path(directory, key, suffix):
        if not VALID_NAME.fullmatch(key):
            raise ValueError("Invalid saved item ID.")
        return directory / (key + suffix)

    def events_path(self, run_id):
        return self.path(self.runs, run_id, ".jsonl")

    def queue_run(self, name, experiment=None, trial=None):
        run_id = uuid.uuid4().hex
        with self.connect() as db:
            db.execute("INSERT INTO runs(id,name,status,experiment,trial) VALUES(?,?,'queued',?,?)",
                       (run_id, name, experiment, trial))
        return run_id

    def set_status(self, run_id, status):
        with self.connect() as db:
            db.execute("UPDATE runs SET status=? WHERE id=?", (status, run_id))

    def exists(self, run_id):
        with self.connect() as db:
            return db.execute("SELECT 1 FROM runs WHERE id=?", (run_id,)).fetchone() is not None

    def list_runs(self):
        with self.connect() as db:
            return [dict(row) for row in db.execute("SELECT * FROM runs ORDER BY rowid DESC LIMIT 100")]

    def completed_trials(self, experiment):
        with self.connect() as db:
            rows = list(db.execute("SELECT id,trial,status FROM runs WHERE experiment=? ORDER BY rowid",
                                   (experiment,)))
        completed = {}
        for row in rows:
            if row["status"] in {"running", "queued", "finished", "failed"}:
                entries, _ = self.read_events(row["id"])
                if entries and entries[-1]["type"] == "outcome":
                    self.set_status(row["id"], "finished")
                    if entries[-1]["completed"]:
                        completed[row["trial"]] = row["id"]
                elif row["status"] in {"running", "queued"}:
                    self.set_status(row["id"], "interrupted")
        return completed

    def read_events(self, run_id, offset=0):
        path = self.events_path(run_id)
        if not path.exists():
            return [], offset
        with path.open("rb") as file:
            file.seek(offset)
            data = file.read()
        last = data.rfind(b"\n") + 1
        events = [json.loads(line) for line in data[:last].splitlines() if line]
        return events, offset + last

    def reserve(self, run_id, experiment, amount, run_cap, experiment_cap):
        identifier = uuid.uuid4().hex
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            for column, key, cap in (("run", run_id, run_cap), ("experiment", experiment, experiment_cap)):
                if key is None or cap is None:
                    continue
                spent = db.execute(f"SELECT COALESCE(SUM(COALESCE(actual,reserved)),0) FROM charges WHERE {column}=?",
                                   (key,)).fetchone()[0]
                if spent + amount > cap:
                    raise BudgetLimit(f"The {column} budget cannot cover the next request.")
            db.execute("INSERT INTO charges VALUES(?,?,?,?,NULL)", (identifier, run_id, experiment, amount))
        return identifier

    def settle(self, identifier, amount):
        with self.connect() as db:
            row = db.execute("SELECT reserved,actual FROM charges WHERE id=?", (identifier,)).fetchone()
            if row is None or row["actual"] is not None:
                raise ValueError("Charge reservation is missing or already settled.")
            db.execute("UPDATE charges SET actual=? WHERE id=?", (amount, identifier))
        return amount <= row["reserved"]

    def save_scenario(self, text, key=None):
        key = key or uuid.uuid4().hex
        path = self.path(self.scenarios, key, ".yaml")
        draft = self.scenarios / (uuid.uuid4().hex + ".tmp")
        try:
            with open(draft, "x", encoding="utf-8", opener=private_file) as file:
                file.write(text)
            os.replace(draft, path)
        finally:
            draft.unlink(missing_ok=True)
        return key

    @contextmanager
    def experiment_lock(self, tag):
        lock_path = self.root / (tag + ".lock")
        with lock_path.open("a+b") as lock:
            if os.name == "nt":
                import msvcrt
                lock.seek(0, 2)
                if not lock.tell():
                    lock.write(b"\0")
                    lock.flush()
                lock.seek(0)
                try:
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                except OSError as exc:
                    raise ValueError("This experiment is already running in another process.") from exc
            else:
                import fcntl
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError as exc:
                    raise ValueError("This experiment is already running in another process.") from exc
            yield


def private_file(path, flags):
    return os.open(path, flags, 0o600)


class Log:
    def __init__(self, path):
        self.path = path
        self.rows = 0

    def write(self, kind, **data):
        self.rows += 1
        row = {"seq": self.rows, "type": kind, **data}
        with open(self.path, "a", encoding="utf-8", opener=private_file) as file:
            file.write(encode(row) + "\n")
            file.flush()
            os.fsync(file.fileno())
        return row
