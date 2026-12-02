"""One JSON backup containing every table used by both tools."""
import sqlite3
from contextlib import closing
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from .admin import require_admin
from .clinical.db import now
from .config import DB_PATH

router = APIRouter(prefix="/api/admin", tags=["admin"])

TABLES = ["nm_pharmacies", "nm_drugs", "interventions", "nm_records", "nm_monthly", "nm_monthly_recs"]
INSERT_ORDER = ["nm_pharmacies", "nm_drugs", "interventions", "nm_records", "nm_monthly", "nm_monthly_recs"]
DELETE_ORDER = list(reversed(INSERT_ORDER))


def connect():
    con = sqlite3.connect(DB_PATH, timeout=30)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    return con


@router.get("/backup", dependencies=[Depends(require_admin)])
def full_backup():
    with closing(connect()) as con:
        tables = {
            t: [dict(r) for r in con.execute(f"SELECT * FROM {t}").fetchall()]
            for t in TABLES
        }
    return {"app": "rx", "version": 1, "exported_at": now(), "tables": tables}


class RestoreBody(BaseModel):
    tables: Dict[str, List[Dict[str, Any]]] = {}


@router.post("/restore", dependencies=[Depends(require_admin)])
def full_restore(body: RestoreBody):
    tables = body.tables or {}
    if not tables:
        raise HTTPException(422, "That file does not contain an Rx backup.")
    unknown = set(tables) - set(TABLES)
    if unknown:
        raise HTTPException(422, f"Unknown tables in backup: {', '.join(sorted(unknown))}")

    counts: Dict[str, int] = {}
    with closing(connect()) as con:
        columns = {t: [r["name"] for r in con.execute(f"PRAGMA table_info({t})")] for t in TABLES}
        for t in DELETE_ORDER:
            if t in tables:
                con.execute(f"DELETE FROM {t}")
        for t in INSERT_ORDER:
            if t not in tables:
                continue
            cols = columns[t]
            rows = []
            for raw in tables[t]:
                row = {k: raw[k] for k in cols if k in raw}
                if row:
                    rows.append(row)
            if rows:
                names = list(rows[0])
                con.executemany(
                    f"INSERT INTO {t}({','.join(names)}) VALUES ({','.join('?' * len(names))})",
                    [[r.get(n) for n in names] for r in rows],
                )
            counts[t] = len(rows)
        con.commit()
    return {"ok": True, "restored": counts}
