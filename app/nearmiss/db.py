"""SQLite access for the near-miss tool (shared database)."""
import json
import os
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any, Dict, List

from ..config import DB_PATH, DEFAULT_PHARMACIES

SCHEMA = """
CREATE TABLE IF NOT EXISTS nm_pharmacies(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS nm_drugs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS nm_records(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pharmacy_id INTEGER NOT NULL REFERENCES nm_pharmacies(id),
  date TEXT NOT NULL,
  time_of_day TEXT NOT NULL,
  staff_pharmacists INTEGER NOT NULL DEFAULT 0,
  staff_technicians INTEGER NOT NULL DEFAULT 0,
  staff_assistants INTEGER NOT NULL DEFAULT 0,
  staff_interns INTEGER NOT NULL DEFAULT 0,
  personnel TEXT NOT NULL DEFAULT '[]',
  personnel_names TEXT NOT NULL DEFAULT '',
  reported_by_role TEXT NOT NULL,
  reported_by_name TEXT NOT NULL DEFAULT '',
  drug_id INTEGER NOT NULL REFERENCES nm_drugs(id),
  error_type TEXT NOT NULL,
  causes TEXT NOT NULL DEFAULT '[]',
  considerations TEXT NOT NULL DEFAULT '[]',
  actions TEXT NOT NULL DEFAULT '[]',
  action_other TEXT NOT NULL DEFAULT '',
  adverse_discussed INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_nm_records_date ON nm_records(date);
CREATE INDEX IF NOT EXISTS idx_nm_records_pharm ON nm_records(pharmacy_id, date);
CREATE TABLE IF NOT EXISTS nm_monthly(
  pharmacy_id INTEGER NOT NULL REFERENCES nm_pharmacies(id),
  month TEXT NOT NULL,
  submitted_by TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(pharmacy_id, month));
CREATE TABLE IF NOT EXISTS nm_monthly_recs(
  pharmacy_id INTEGER NOT NULL REFERENCES nm_pharmacies(id),
  month TEXT NOT NULL,
  key TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(pharmacy_id, month, key));
"""

RECORD_SELECT = """SELECT r.*, d.name AS drug_name, p.name AS pharmacy_name
                   FROM nm_records r JOIN nm_drugs d ON d.id=r.drug_id
                   JOIN nm_pharmacies p ON p.id=r.pharmacy_id"""


def norm_name(s: Any) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()


def connect() -> sqlite3.Connection:
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init() -> None:
    seed_file = Path(__file__).parent / "drugs_seed.json"
    with closing(connect()) as con:
        con.execute("PRAGMA journal_mode=WAL")
        con.executescript(SCHEMA)
        if con.execute("SELECT COUNT(*) FROM nm_drugs").fetchone()[0] == 0:
            with open(seed_file, encoding="utf-8") as f:
                names = json.load(f)
            con.executemany(
                "INSERT OR IGNORE INTO nm_drugs(name, name_key) VALUES (?, ?)",
                [(norm_name(n), norm_name(n).upper()) for n in names if norm_name(n)],
            )
        if con.execute("SELECT COUNT(*) FROM nm_pharmacies").fetchone()[0] == 0:
            con.executemany(
                "INSERT OR IGNORE INTO nm_pharmacies(name) VALUES (?)",
                [(p,) for p in DEFAULT_PHARMACIES],
            )
        con.commit()


def row_to_record(r: sqlite3.Row) -> Dict[str, Any]:
    d = dict(r)
    for k in ("personnel", "causes", "considerations", "actions"):
        d[k] = json.loads(d[k] or "[]")
    d["adverse_discussed"] = bool(d["adverse_discussed"])
    return d
