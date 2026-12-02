"""Shared pharmacy list used by both tools.

The near-miss table (`nm_pharmacies`) is the single source of truth. Clinical
records only store the pharmacy name, so this module keeps the two in step when
a pharmacy is added, renamed or merged.
"""
import json
import re
from contextlib import closing
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from .admin import require_admin
from .clinical import db as cdb
from .nearmiss import db as ndb

router = APIRouter(prefix="/api/pharmacies", tags=["pharmacies"])

MAX_NAME = 120


def key(name: Any) -> str:
    """Case- and spacing-insensitive key."""
    return re.sub(r"\s+", " ", str(name or "")).strip().lower()


def clean(name: Any) -> str:
    return re.sub(r"\s+", " ", str(name or "")).strip()[:MAX_NAME]


def _find(con, name: str):
    wanted = key(name)
    for row in con.execute("SELECT id, name, active FROM nm_pharmacies").fetchall():
        if key(row["name"]) == wanted:
            return row
    return None


def _clinical_records():
    with closing(cdb.connect()) as con:
        return con.execute("SELECT id, data FROM interventions").fetchall()


def _clinical_counts() -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for row in _clinical_records():
        fields = (json.loads(row["data"]) or {}).get("fields") or {}
        k = key(fields.get("pharmacy"))
        if k:
            counts[k] = counts.get(k, 0) + 1
    return counts


def _replace_clinical(old_keys, new_name: str) -> int:
    """Rename the pharmacy text on every clinical record in old_keys."""
    old = set(old_keys)
    changed = 0
    with closing(cdb.connect()) as con:
        for row in con.execute("SELECT id, data FROM interventions").fetchall():
            data = json.loads(row["data"])
            fields = data.setdefault("fields", {})
            if key(fields.get("pharmacy")) in old:
                fields["pharmacy"] = new_name
                con.execute(
                    "UPDATE interventions SET pharmacy=?, data=?, updated_at=? WHERE id=?",
                    (new_name, json.dumps(data), cdb.now(), row["id"]),
                )
                changed += 1
        con.commit()
    return changed


def init() -> None:
    """Make sure every clinical pharmacy name exists in the shared list."""
    grouped: Dict[str, Dict[str, Any]] = {}
    with closing(cdb.connect()) as con:
        rows = con.execute(
            "SELECT pharmacy, COUNT(*) n FROM interventions "
            "WHERE TRIM(COALESCE(pharmacy, '')) != '' GROUP BY pharmacy"
        ).fetchall()
    for row in rows:
        k = key(row["pharmacy"])
        g = grouped.setdefault(k, {"name": clean(row["pharmacy"]), "best": 0})
        if row["n"] > g["best"]:
            g["name"], g["best"] = clean(row["pharmacy"]), row["n"]

    with closing(ndb.connect()) as con:
        known = {key(r["name"]) for r in con.execute("SELECT name FROM nm_pharmacies")}
        for k, g in grouped.items():
            if k and k not in known and g["name"]:
                con.execute("INSERT OR IGNORE INTO nm_pharmacies(name) VALUES (?)", (g["name"],))
                known.add(k)
        con.commit()


# ---------------------------------------------------------------- form list
@router.get("")
def list_pharmacies():
    with closing(ndb.connect()) as con:
        rows = con.execute(
            "SELECT id, name FROM nm_pharmacies WHERE active=1 ORDER BY name COLLATE NOCASE"
        ).fetchall()
    return [{"id": r["id"], "name": r["name"]} for r in rows]


class NameBody(BaseModel):
    name: str = ""


@router.post("")
def add_pharmacy(body: NameBody):
    """Add a pharmacy from either entry form. Duplicates return the existing row."""
    name = clean(body.name)
    if not name:
        raise HTTPException(422, "Enter a pharmacy name.")
    with closing(ndb.connect()) as con:
        row = _find(con, name)
        if row:
            if not row["active"]:
                con.execute("UPDATE nm_pharmacies SET active=1 WHERE id=?", (row["id"],))
                con.commit()
            return {"id": row["id"], "name": row["name"], "existing": True}
        cur = con.execute("INSERT INTO nm_pharmacies(name) VALUES (?)", (name,))
        con.commit()
        return {"id": cur.lastrowid, "name": name, "existing": False}


# ---------------------------------------------------------------- admin
@router.get("/admin", dependencies=[Depends(require_admin)])
def admin_list():
    with closing(ndb.connect()) as con:
        rows = con.execute(
            """SELECT p.id, p.name, p.active,
                      (SELECT COUNT(*) FROM nm_records r WHERE r.pharmacy_id=p.id) AS nearmiss
               FROM nm_pharmacies p ORDER BY p.name COLLATE NOCASE"""
        ).fetchall()
    clinical = _clinical_counts()
    out = []
    for r in rows:
        c = clinical.get(key(r["name"]), 0)
        out.append({
            "id": r["id"], "name": r["name"], "active": bool(r["active"]),
            "clinical": c, "nearmiss": r["nearmiss"], "uses": c + r["nearmiss"],
        })
    return out


class PatchBody(BaseModel):
    name: Optional[str] = None
    active: Optional[bool] = None


@router.patch("/{pid}", dependencies=[Depends(require_admin)])
def patch_pharmacy(pid: int, body: PatchBody):
    with closing(ndb.connect()) as con:
        row = con.execute("SELECT id, name, active FROM nm_pharmacies WHERE id=?", (pid,)).fetchone()
        if not row:
            raise HTTPException(404, "Pharmacy not found.")
        old_name = row["name"]
        new_name = old_name
        if body.name is not None:
            new_name = clean(body.name)
            if not new_name:
                raise HTTPException(422, "Enter a pharmacy name.")
            clash = _find(con, new_name)
            if clash and clash["id"] != pid:
                raise HTTPException(409, "Another pharmacy has that name. Merge them instead.")
        active = row["active"] if body.active is None else (1 if body.active else 0)
        con.execute("UPDATE nm_pharmacies SET name=?, active=? WHERE id=?", (new_name, active, pid))
        con.commit()

    changed = 0
    if key(new_name) != key(old_name):
        changed = _replace_clinical({key(old_name)}, new_name)
    return {"ok": True, "changed": changed, "name": new_name, "active": bool(active)}


class MergeBody(BaseModel):
    target_id: int
    source_ids: List[int] = []


@router.post("/merge", dependencies=[Depends(require_admin)])
def merge_pharmacies(body: MergeBody):
    """Merge one or more pharmacies into a target and move all their records."""
    sources = [int(x) for x in body.source_ids if int(x) != int(body.target_id)]
    if not sources:
        raise HTTPException(422, "Select at least one other pharmacy to merge.")

    moved_nm = 0
    removed_names: List[str] = []
    with closing(ndb.connect()) as con:
        target = con.execute("SELECT id, name FROM nm_pharmacies WHERE id=?", (body.target_id,)).fetchone()
        if not target:
            raise HTTPException(404, "Target pharmacy not found.")
        for sid in dict.fromkeys(sources):
            src = con.execute("SELECT id, name FROM nm_pharmacies WHERE id=?", (sid,)).fetchone()
            if not src:
                continue
            removed_names.append(src["name"])

            # Monthly recommendation counts add together.
            for row in con.execute(
                "SELECT month, key, count FROM nm_monthly_recs WHERE pharmacy_id=?", (sid,)
            ).fetchall():
                con.execute(
                    """INSERT INTO nm_monthly_recs(pharmacy_id, month, key, count) VALUES (?,?,?,?)
                       ON CONFLICT(pharmacy_id, month, key) DO UPDATE SET count=count+excluded.count""",
                    (target["id"], row["month"], row["key"], row["count"]),
                )
            con.execute("DELETE FROM nm_monthly_recs WHERE pharmacy_id=?", (sid,))

            # Keep the target's submitted-by details when both have the same month.
            for row in con.execute(
                "SELECT month, submitted_by, department FROM nm_monthly WHERE pharmacy_id=?", (sid,)
            ).fetchall():
                exists = con.execute(
                    "SELECT 1 FROM nm_monthly WHERE pharmacy_id=? AND month=?", (target["id"], row["month"])
                ).fetchone()
                if not exists:
                    con.execute(
                        "UPDATE nm_monthly SET pharmacy_id=? WHERE pharmacy_id=? AND month=?",
                        (target["id"], sid, row["month"]),
                    )
            con.execute("DELETE FROM nm_monthly WHERE pharmacy_id=?", (sid,))

            moved_nm += con.execute(
                "UPDATE nm_records SET pharmacy_id=? WHERE pharmacy_id=?", (target["id"], sid)
            ).rowcount
            con.execute("DELETE FROM nm_pharmacies WHERE id=?", (sid,))
        con.commit()
        target_name = target["name"]

    moved_clinical = _replace_clinical({key(n) for n in removed_names}, target_name)
    return {
        "ok": True, "merged": len(removed_names), "target": target_name,
        "nearmiss_records": moved_nm, "clinical_records": moved_clinical,
    }
