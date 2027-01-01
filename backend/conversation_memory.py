"""Private Player checkpoints. A browser handle is never a Hermes session ID."""

import hashlib
import json
import os
import sqlite3
import time
from contextlib import closing, contextmanager
from pathlib import Path
from .alignment import ROOT

TTL = 90 * 86400
# Studio serves all conversation sockets on one event loop in a single worker.
active: set[str] = set()


def scope(avatar, handle, provider):
    return hashlib.sha256(json.dumps([avatar, handle, provider]).encode()).hexdigest()


@contextmanager
def database():
    directory = Path(
        os.environ.get("GNM_CONVERSATION_DIR", ROOT / "avatars" / ".conversations")
    )
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(sqlite3.connect(directory / "player.sqlite3", timeout=2)) as db, db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute(
            "CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, session TEXT, history TEXT NOT NULL)"
        )
        yield db


def peek(key):
    """Speculative reads must not create a database or initialize a schema."""
    path = Path(os.environ.get("GNM_CONVERSATION_DIR", ROOT / "avatars" / ".conversations")) / "player.sqlite3"
    if not path.exists():
        return None, []
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        return _read(db, key)


def load(key):
    with database() as db:
        return _read(db, key)


def _read(db, key):
    row = db.execute(
        "SELECT session,history FROM threads WHERE id=? AND updated>=?",
        (key, int(time.time()) - TTL),
    ).fetchone()
    return (row[0], json.loads(row[1])) if row else (None, [])


def save(key, session, history):
    with database() as db:
        checkpoint(db, key, session, history)


def checkpoint(db, key, session, history):
    now = int(time.time())
    db.execute("DELETE FROM threads WHERE updated<?", (now - TTL,))
    db.execute(
        "INSERT OR REPLACE INTO threads VALUES (?,?,?,?)",
        (key, now, session, json.dumps(history[-12:], ensure_ascii=False)),
    )
