"""Near-miss error log API (mounted under /api/nearmiss)."""
import datetime as dt
import io
import json
import re
from contextlib import closing
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from pydantic import BaseModel

from ..admin import require_admin
from . import catalog as C
from . import db
from .pdf_report import build_pdf
from .xlsx_report import build_workbook

router = APIRouter(prefix="/api/nearmiss", tags=["near-miss"])

TYPE_CODES = {t[0] for t in C.ERROR_TYPES}
TIME_CODES = {t[0] for t in C.TIMES}
PERSONNEL_KEYS = {k for k, _ in C.PERSONNEL}
REPORTED_KEYS = {k for k, _ in C.REPORTED_BY}
CAUSE_KEYS = {k for k, _ in C.CAUSES}
ACTION_KEYS = {k for k, _ in C.ACTIONS}
REC_KEYS = {k for k, _ in C.RECS}
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def err(msg: str, code: int = 400) -> HTTPException:
    return HTTPException(code, msg)


# ---------------------------------------------------------------- config
@router.get("/health")
def health():
    return {"ok": True}


@router.get("/config")
def config():
    with closing(db.connect()) as con:
        pharmacies = [dict(r) for r in con.execute("SELECT id, name FROM nm_pharmacies WHERE active=1 ORDER BY name")]
    return {
        "pharmacies": pharmacies,
        "errorTypes": [{"code": c, "name": n, "report": r} for c, n, r in C.ERROR_TYPES],
        "times": [{"code": c, "name": n, "range": r} for c, n, r in C.TIMES],
        "staffing": [{"key": k, "label": l} for k, l in C.STAFFING],
        "personnel": [{"key": k, "label": l} for k, l in C.PERSONNEL],
        "reportedBy": [{"key": k, "label": l} for k, l in C.REPORTED_BY],
        "causes": [{"key": k, "label": l} for k, l in C.CAUSES],
        "suggestedCauses": C.SUGGESTED_CAUSES,
        "consider": C.CONSIDER,
        "actions": [{"key": k, "label": l} for k, l in C.ACTIONS],
        "recs": [{"key": k, "label": l} for k, l in C.RECS],
        "defaultDepartment": C.DEFAULT_DEPARTMENT,
    }


@router.get("/drugs")
def drugs():
    with closing(db.connect()) as con:
        rows = con.execute("SELECT id, name FROM nm_drugs WHERE active=1 ORDER BY name COLLATE NOCASE").fetchall()
    return [[r["id"], r["name"]] for r in rows]


# ---------------------------------------------------------------- admin
@router.get("/admin/drugs", dependencies=[Depends(require_admin)])
def admin_drugs():
    with closing(db.connect()) as con:
        rows = con.execute(
            """SELECT d.id, d.name, d.active, (SELECT COUNT(*) FROM nm_records r WHERE r.drug_id=d.id) AS uses
               FROM nm_drugs d ORDER BY d.name COLLATE NOCASE"""
        ).fetchall()
    return [[r["id"], r["name"], r["active"], r["uses"]] for r in rows]


class DrugNames(BaseModel):
    names: List[str] | str = []


@router.post("/admin/drugs", dependencies=[Depends(require_admin)])
def admin_add_drugs(body: DrugNames):
    names = body.names or []
    if isinstance(names, str):
        names = names.splitlines()
    names = [db.norm_name(n) for n in names if db.norm_name(n)]
    if not names:
        raise err("Enter at least one drug name.")
    if any(len(n) > 200 for n in names):
        raise err("Drug names must be 200 characters or fewer.")
    added = restored = 0
    skipped: List[str] = []
    with closing(db.connect()) as con:
        for n in names:
            key = n.upper()
            row = con.execute("SELECT id, active FROM nm_drugs WHERE name_key=?", (key,)).fetchone()
            if row is None:
                con.execute("INSERT INTO nm_drugs(name, name_key) VALUES (?, ?)", (n, key))
                added += 1
            elif not row["active"]:
                con.execute("UPDATE nm_drugs SET active=1 WHERE id=?", (row["id"],))
                restored += 1
            else:
                skipped.append(n)
        con.commit()
    return {"added": added, "restored": restored, "skipped": skipped}


@router.patch("/admin/drugs/{did}", dependencies=[Depends(require_admin)])
def admin_patch_drug(did: int, body: Dict[str, Any] = Body(...)):
    with closing(db.connect()) as con:
        row = con.execute("SELECT * FROM nm_drugs WHERE id=?", (did,)).fetchone()
        if not row:
            raise err("Drug not found.", 404)
        name, active = row["name"], row["active"]
        if "name" in body:
            name = db.norm_name(body["name"])
            if not name or len(name) > 200:
                raise err("Enter a drug name (200 characters or fewer).")
            clash = con.execute("SELECT id FROM nm_drugs WHERE name_key=? AND id<>?", (name.upper(), did)).fetchone()
            if clash:
                raise err("Another drug already has that name.")
        if "active" in body:
            active = 1 if body["active"] else 0
        con.execute("UPDATE nm_drugs SET name=?, name_key=?, active=? WHERE id=?", (name, name.upper(), active, did))
        con.commit()
    return {"ok": True}


@router.get("/admin/pharmacies", dependencies=[Depends(require_admin)])
def admin_pharmacies():
    with closing(db.connect()) as con:
        rows = con.execute(
            """SELECT p.id, p.name, p.active, (SELECT COUNT(*) FROM nm_records r WHERE r.pharmacy_id=p.id) AS uses
               FROM nm_pharmacies p ORDER BY p.name"""
        ).fetchall()
    return [dict(r) for r in rows]


@router.post("/admin/pharmacies", dependencies=[Depends(require_admin)])
def admin_add_pharmacy(body: Dict[str, Any] = Body(...)):
    name = db.norm_name(body.get("name"))
    if not name or len(name) > 120:
        raise err("Enter a pharmacy name.")
    with closing(db.connect()) as con:
        row = con.execute("SELECT id, active FROM nm_pharmacies WHERE name=?", (name,)).fetchone()
        if row:
            if row["active"]:
                raise err("That pharmacy is already on the list.")
            con.execute("UPDATE nm_pharmacies SET active=1 WHERE id=?", (row["id"],))
        else:
            con.execute("INSERT INTO nm_pharmacies(name) VALUES (?)", (name,))
        con.commit()
    return {"ok": True}


@router.patch("/admin/pharmacies/{pid}", dependencies=[Depends(require_admin)])
def admin_patch_pharmacy(pid: int, body: Dict[str, Any] = Body(...)):
    with closing(db.connect()) as con:
        row = con.execute("SELECT * FROM nm_pharmacies WHERE id=?", (pid,)).fetchone()
        if not row:
            raise err("Pharmacy not found.", 404)
        name, active = row["name"], row["active"]
        if "name" in body:
            name = db.norm_name(body["name"])
            if not name or len(name) > 120:
                raise err("Enter a pharmacy name.")
            clash = con.execute("SELECT id FROM nm_pharmacies WHERE name=? AND id<>?", (name, pid)).fetchone()
            if clash:
                raise err("Another pharmacy already has that name.")
        if "active" in body:
            active = 1 if body["active"] else 0
        con.execute("UPDATE nm_pharmacies SET name=?, active=? WHERE id=?", (name, active, pid))
        con.commit()
    return {"ok": True}


# ---------------------------------------------------------------- records
def clean_record(data: Dict[str, Any]) -> Dict[str, Any]:
    """Validate a posted record; raises HTTPException with a useful message."""
    v: Dict[str, Any] = {}
    with closing(db.connect()) as con:
        try:
            v["pharmacy_id"] = int(data.get("pharmacy_id"))
        except (TypeError, ValueError):
            raise err("Choose the pharmacy.")
        if not con.execute("SELECT 1 FROM nm_pharmacies WHERE id=?", (v["pharmacy_id"],)).fetchone():
            raise err("Choose the pharmacy.")

        d = str(data.get("date") or "")
        try:
            dt.date.fromisoformat(d)
        except ValueError:
            raise err("Enter the date of the near miss.")
        v["date"] = d

        if data.get("time_of_day") not in TIME_CODES:
            raise err("Choose the time of day.")
        v["time_of_day"] = data["time_of_day"]

        for key, _label in C.STAFFING:
            try:
                n = int(data.get(key) or 0)
            except (TypeError, ValueError):
                raise err("Staffing numbers must be whole numbers.")
            if not 0 <= n <= 99:
                raise err("Staffing numbers must be between 0 and 99.")
            v[key] = n

        personnel = [p for p in (data.get("personnel") or []) if p in PERSONNEL_KEYS]
        if not personnel:
            raise err("Select the personnel involved.")
        v["personnel"] = json.dumps(sorted(set(personnel)))
        v["personnel_names"] = db.norm_name(data.get("personnel_names"))[:200]

        if data.get("reported_by_role") not in REPORTED_KEYS:
            raise err("Choose who reported the near miss.")
        v["reported_by_role"] = data["reported_by_role"]
        v["reported_by_name"] = db.norm_name(data.get("reported_by_name"))[:120]

        try:
            v["drug_id"] = int(data.get("drug_id"))
        except (TypeError, ValueError):
            raise err("Choose the drug involved.")
        if not con.execute("SELECT 1 FROM nm_drugs WHERE id=?", (v["drug_id"],)).fetchone():
            raise err("Choose the drug involved.")

        if data.get("error_type") not in TYPE_CODES:
            raise err("Choose the type of error.")
        v["error_type"] = data["error_type"]

        causes = [c for c in (data.get("causes") or []) if c in CAUSE_KEYS]
        if not causes:
            raise err("Select at least one possible cause.")
        v["causes"] = json.dumps(sorted(set(causes), key=[k for k, _ in C.CAUSES].index))

        allowed = set(C.CONSIDER.get(v["error_type"], []))
        v["considerations"] = json.dumps([c for c in (data.get("considerations") or []) if c in allowed])

        actions = [a for a in (data.get("actions") or []) if a in ACTION_KEYS]
        if not actions:
            raise err("Select the action taken.")
        v["actions"] = json.dumps(sorted(set(actions), key=[k for k, _ in C.ACTIONS].index))
        v["action_other"] = db.norm_name(data.get("action_other"))[:300] if "other_action" in actions else ""

        v["adverse_discussed"] = 1 if data.get("adverse_discussed") else 0
        v["notes"] = str(data.get("notes") or "").strip()[:2000]
    return v


@router.get("/records")
def list_records(pharmacy: Optional[int] = None, month: str = "", type: str = "", q: str = "",
                 limit: int = 50, offset: int = 0):
    where, args = [], []
    if pharmacy:
        where.append("r.pharmacy_id=?")
        args.append(pharmacy)
    if MONTH_RE.match(month or ""):
        where.append("substr(r.date,1,7)=?")
        args.append(month)
    if type in TYPE_CODES:
        where.append("r.error_type=?")
        args.append(type)
    for tok in (q or "").split()[:6]:
        like = f"%{tok}%"
        where.append("(d.name LIKE ? OR r.notes LIKE ? OR r.personnel_names LIKE ? OR r.reported_by_name LIKE ?)")
        args += [like, like, like, like]
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    limit = max(1, min(200, int(limit)))
    offset = max(0, int(offset))
    with closing(db.connect()) as con:
        total = con.execute(
            "SELECT COUNT(*) FROM nm_records r JOIN nm_drugs d ON d.id=r.drug_id" + clause, args
        ).fetchone()[0]
        rows = con.execute(
            db.RECORD_SELECT + clause + " ORDER BY r.date DESC, r.id DESC LIMIT ? OFFSET ?", args + [limit, offset]
        ).fetchall()
    return {"total": total, "items": [db.row_to_record(r) for r in rows]}


@router.get("/records/{rid}")
def get_record(rid: int):
    with closing(db.connect()) as con:
        row = con.execute(db.RECORD_SELECT + " WHERE r.id=?", (rid,)).fetchone()
    if not row:
        raise err("That record no longer exists.", 404)
    return db.row_to_record(row)


@router.post("/records", status_code=201)
def create_record(payload: Dict[str, Any] = Body(...)):
    v = clean_record(payload)
    cols = ",".join(v)
    with closing(db.connect()) as con:
        cur = con.execute(f"INSERT INTO nm_records({cols}) VALUES ({','.join('?' * len(v))})", list(v.values()))
        con.commit()
    return {"id": cur.lastrowid}


@router.put("/records/{rid}")
def update_record(rid: int, payload: Dict[str, Any] = Body(...)):
    with closing(db.connect()) as con:
        if not con.execute("SELECT 1 FROM nm_records WHERE id=?", (rid,)).fetchone():
            raise err("Record not found.", 404)
        v = clean_record(payload)
        sets = ",".join(f"{k}=?" for k in v)
        con.execute(f"UPDATE nm_records SET {sets}, updated_at=datetime('now') WHERE id=?", list(v.values()) + [rid])
        con.commit()
    return {"id": rid}


@router.delete("/records/{rid}", dependencies=[Depends(require_admin)])
def delete_record(rid: int):
    with closing(db.connect()) as con:
        con.execute("DELETE FROM nm_records WHERE id=?", (rid,))
        con.commit()
    return {"ok": True}


class DeleteBody(BaseModel):
    month: str = "all"
    pharmacy_id: Optional[int] = None
    dry_run: bool = True


@router.post("/admin/delete-matching", dependencies=[Depends(require_admin)])
def delete_matching(body: DeleteBody):
    where, args = [], []
    if body.month and body.month != "all":
        if not MONTH_RE.match(body.month):
            raise err("Choose a valid month.")
        where.append("substr(date,1,7)=?")
        args.append(body.month)
    if body.pharmacy_id:
        where.append("pharmacy_id=?")
        args.append(int(body.pharmacy_id))
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    with closing(db.connect()) as con:
        ids = [r["id"] for r in con.execute("SELECT id FROM nm_records" + clause, args).fetchall()]
        if not body.dry_run and ids:
            con.executemany("DELETE FROM nm_records WHERE id=?", [(i,) for i in ids])
            con.commit()
    return {"count": len(ids), "deleted": not body.dry_run}


@router.get("/months")
def months():
    with closing(db.connect()) as con:
        rows = con.execute("SELECT DISTINCT substr(date,1,7) AS m FROM nm_records ORDER BY m DESC").fetchall()
    return [r["m"] for r in rows]


# ---------------------------------------------------------------- report
def compute_report(month: str, pharmacy_id: Optional[int]) -> Optional[Dict[str, Any]]:
    with closing(db.connect()) as con:
        where, args = ["substr(r.date,1,7)=?"], [month]
        pharmacy = None
        if pharmacy_id:
            pharmacy = con.execute("SELECT id, name FROM nm_pharmacies WHERE id=?", (pharmacy_id,)).fetchone()
            if not pharmacy:
                return None
            where.append("r.pharmacy_id=?")
            args.append(pharmacy_id)
        rows = [db.row_to_record(r) for r in con.execute(
            db.RECORD_SELECT + " WHERE " + " AND ".join(where) + " ORDER BY r.date, r.id", args)]

        def tally(keys, getter):
            counts = {k: 0 for k in keys}
            for r in rows:
                for k in getter(r):
                    if k in counts:
                        counts[k] += 1
            return counts

        t_types = tally([c for c, *_ in C.ERROR_TYPES], lambda r: [r["error_type"]])
        t_times = tally([c for c, *_ in C.TIMES], lambda r: [r["time_of_day"]])
        t_pers = tally([k for k, _ in C.PERSONNEL], lambda r: r["personnel"])
        t_rep = tally([k for k, _ in C.REPORTED_BY], lambda r: [r["reported_by_role"]])
        t_cause = tally([k for k, _ in C.CAUSES], lambda r: r["causes"])
        t_act = tally([k for k, _ in C.ACTIONS], lambda r: r["actions"])

        drug_counts: Dict[int, Dict[str, Any]] = {}
        for r in rows:
            e = drug_counts.setdefault(r["drug_id"], {"id": r["drug_id"], "name": r["drug_name"], "count": 0})
            e["count"] += 1
        top_drugs = sorted(drug_counts.values(), key=lambda e: (-e["count"], e["name"].lower()))[:20]

        if pharmacy_id:
            recs = {r["key"]: r["count"] for r in con.execute(
                "SELECT key, count FROM nm_monthly_recs WHERE pharmacy_id=? AND month=?", (pharmacy_id, month))}
            m = con.execute("SELECT submitted_by, department FROM nm_monthly WHERE pharmacy_id=? AND month=?",
                            (pharmacy_id, month)).fetchone()
            meta = {"submitted_by": m["submitted_by"] if m else "",
                    "department": m["department"] if m else C.DEFAULT_DEPARTMENT}
        else:
            recs = {r["key"]: r["count"] for r in con.execute(
                "SELECT key, SUM(count) AS count FROM nm_monthly_recs WHERE month=? GROUP BY key", (month,))}
            meta = None

        by_pharmacy = None
        if not pharmacy_id:
            by_pharmacy = [dict(r) for r in con.execute(
                """SELECT p.id, p.name, COUNT(r.id) AS count FROM nm_pharmacies p
                   LEFT JOIN nm_records r ON r.pharmacy_id=p.id AND substr(r.date,1,7)=?
                   WHERE p.active=1 OR r.id IS NOT NULL GROUP BY p.id ORDER BY p.name""", (month,))]

    return {
        "month": month,
        "pharmacy": dict(pharmacy) if pharmacy else None,
        "total": len(rows),
        "types": [{"code": c, "label": rep, "count": t_types[c]} for c, _n, rep in C.ERROR_TYPES],
        "times": [{"code": c, "label": f"{n} ({rg})", "count": t_times[c]} for c, n, rg in C.TIMES],
        "personnel": [{"key": k, "label": l, "count": t_pers[k]} for k, l in C.PERSONNEL],
        "reportedBy": [{"key": k, "label": l, "count": t_rep[k]} for k, l in C.REPORTED_BY],
        "causes": [{"key": k, "label": l, "count": t_cause[k]} for k, l in C.CAUSES],
        "actions": [{"key": k, "label": l, "count": t_act[k]} for k, l in C.ACTIONS],
        "adverseDiscussed": sum(1 for r in rows if r["adverse_discussed"]),
        "drugs": top_drugs,
        "recs": [{"key": k, "label": l, "count": int(recs.get(k, 0))} for k, l in C.RECS],
        "meta": meta,
        "byPharmacy": by_pharmacy,
        "_rows": rows,
    }


def _valid_month(month: str) -> str:
    if not MONTH_RE.match(month or ""):
        raise err("Choose a month.")
    return month


@router.get("/report")
def report(month: str = Query(...), pharmacy: Optional[int] = None):
    _valid_month(month)
    rep = compute_report(month, pharmacy)
    if rep is None:
        raise err("Unknown pharmacy.", 404)
    rep.pop("_rows")
    return rep


class ReportMeta(BaseModel):
    month: str = ""
    pharmacy_id: Optional[int] = None
    submitted_by: Optional[str] = None
    department: Optional[str] = None
    recs: Dict[str, Any] = {}


@router.put("/report/meta")
def report_meta(body: ReportMeta):
    if not MONTH_RE.match(body.month or ""):
        raise err("Choose a month.")
    if not body.pharmacy_id:
        raise err("Choose a single pharmacy to save these details.")
    pid = body.pharmacy_id
    with closing(db.connect()) as con:
        if not con.execute("SELECT 1 FROM nm_pharmacies WHERE id=?", (pid,)).fetchone():
            raise err("Unknown pharmacy.", 404)
        if body.submitted_by is not None or body.department is not None:
            cur = con.execute("SELECT submitted_by, department FROM nm_monthly WHERE pharmacy_id=? AND month=?",
                              (pid, body.month)).fetchone()
            sb = db.norm_name(body.submitted_by if body.submitted_by is not None else (cur["submitted_by"] if cur else ""))[:120]
            dep = db.norm_name(body.department if body.department is not None else (cur["department"] if cur else C.DEFAULT_DEPARTMENT))[:160]
            con.execute(
                """INSERT INTO nm_monthly(pharmacy_id, month, submitted_by, department) VALUES (?,?,?,?)
                   ON CONFLICT(pharmacy_id, month) DO UPDATE SET submitted_by=excluded.submitted_by, department=excluded.department""",
                (pid, body.month, sb, dep))
        for key, val in (body.recs or {}).items():
            if key not in REC_KEYS:
                continue
            try:
                n = max(0, min(9999, int(val or 0)))
            except (TypeError, ValueError):
                continue
            con.execute(
                """INSERT INTO nm_monthly_recs(pharmacy_id, month, key, count) VALUES (?,?,?,?)
                   ON CONFLICT(pharmacy_id, month, key) DO UPDATE SET count=excluded.count""",
                (pid, body.month, key, n))
        con.commit()
    return {"ok": True}


def _report_file_name(rep: Dict[str, Any], month: str, ext: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (rep["pharmacy"]["name"] if rep["pharmacy"] else "all-pharmacies").lower()).strip("-")
    return f"near-miss-report_{month}_{slug}.{ext}"


@router.get("/report.xlsx")
def report_xlsx(month: str = Query(...), pharmacy: Optional[int] = None):
    _valid_month(month)
    rep = compute_report(month, pharmacy)
    if rep is None:
        raise err("Unknown pharmacy.", 404)
    buf = io.BytesIO()
    build_workbook(rep).save(buf)
    buf.seek(0)
    return Response(content=buf.getvalue(), media_type=XLSX_TYPE,
                    headers={"Content-Disposition": f'attachment; filename="{_report_file_name(rep, month, "xlsx")}"'})


@router.get("/report.pdf")
def report_pdf(month: str = Query(...), pharmacy: Optional[int] = None, inline: bool = Query(False)):
    _valid_month(month)
    rep = compute_report(month, pharmacy)
    if rep is None:
        raise err("Unknown pharmacy.", 404)
    data = build_pdf(rep)
    disposition = "inline" if inline else "attachment"
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'{disposition}; filename="{_report_file_name(rep, month, "pdf")}"'})
