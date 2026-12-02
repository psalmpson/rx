"""Clinical intervention records API (mounted under /api/clinical)."""
import json
import re
from contextlib import closing
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel

from ..admin import require_admin
from ..xlsx_pdf import convert as xlsx_to_pdf
from . import db, report
from .pdf_form import render_pdf
from .xlsx_form import fill_xlsx

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

router = APIRouter(prefix="/api/clinical", tags=["clinical"])


class Payload(BaseModel):
    data: Dict[str, Any]


def safe(v: Any) -> str:
    return re.sub(r"[^A-Za-z0-9_-]+", "", str(v or ""))


def get_record(item_id: int) -> Dict[str, Any]:
    with closing(db.connect()) as c:
        row = c.execute("SELECT * FROM interventions WHERE id = ?", (item_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Not found")
    return db.to_dict(row)


def file_name(rec: Dict[str, Any], ext: str) -> str:
    f = rec["data"].get("fields", {})
    return "-".join(p for p in ("intervention", str(rec["id"]), safe(f.get("initials")), safe(f.get("date"))) if p) + ext


@router.get("/health")
def health():
    return {"ok": True}


# ---- records ---------------------------------------------------------------
@router.get("/interventions")
def list_interventions():
    with closing(db.connect()) as c:
        rows = c.execute("SELECT * FROM interventions ORDER BY intervention_date DESC, id DESC").fetchall()
    return [db.to_dict(r) for r in rows]


@router.get("/interventions/{item_id}")
def get_intervention(item_id: int):
    return get_record(item_id)


@router.get("/interventions/{item_id}/pdf")
def intervention_pdf(item_id: int, inline: bool = Query(False)):
    rec = get_record(item_id)
    disposition = "inline" if inline else "attachment"
    return Response(content=render_pdf(rec), media_type="application/pdf",
                    headers={"Content-Disposition": f'{disposition}; filename="{file_name(rec, ".pdf")}"'})


@router.get("/interventions/{item_id}/xlsx")
def intervention_xlsx(item_id: int):
    rec = get_record(item_id)
    return Response(content=fill_xlsx(rec), media_type=XLSX_TYPE,
                    headers={"Content-Disposition": f'attachment; filename="{file_name(rec, ".xlsx")}"'})


@router.post("/interventions", status_code=201)
def create_intervention(payload: Payload):
    cols = db.columns(payload.data)
    ts = db.now()
    with closing(db.connect()) as c:
        cur = c.execute(
            """INSERT INTO interventions
               (created_at, updated_at, intervention_date, pharmacy, ward, mrn,
                patient_initials, drug_name, disease, pharmacist, hours, data)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (ts, ts, *cols, json.dumps(payload.data)))
        c.commit()
        row = c.execute("SELECT * FROM interventions WHERE id = ?", (cur.lastrowid,)).fetchone()
    return db.to_dict(row)


@router.put("/interventions/{item_id}")
def update_intervention(item_id: int, payload: Payload):
    """Editing never needs the admin PIN."""
    cols = db.columns(payload.data)
    with closing(db.connect()) as c:
        cur = c.execute(
            """UPDATE interventions SET updated_at=?, intervention_date=?, pharmacy=?, ward=?,
               mrn=?, patient_initials=?, drug_name=?, disease=?, pharmacist=?, hours=?, data=?
               WHERE id=?""",
            (db.now(), *cols, json.dumps(payload.data), item_id))
        c.commit()
        if cur.rowcount == 0:
            raise HTTPException(404, "Not found")
        row = c.execute("SELECT * FROM interventions WHERE id = ?", (item_id,)).fetchone()
    return db.to_dict(row)


@router.delete("/interventions/{item_id}", status_code=204, dependencies=[Depends(require_admin)])
def delete_intervention(item_id: int):
    """Deleting needs the admin PIN (X-Admin-Pin header)."""
    with closing(db.connect()) as c:
        cur = c.execute("DELETE FROM interventions WHERE id = ?", (item_id,))
        c.commit()
        if cur.rowcount == 0:
            raise HTTPException(404, "Not found")
    return Response(status_code=204)


# ---- suggestions and monthly report ---------------------------------------
@router.get("/pharmacies")
def pharmacies():
    return db.pharmacy_options()


@router.get("/drugs")
def drugs():
    """Active drug names from the shared list, used for the searchable dropdown."""
    with closing(db.connect()) as c:
        rows = c.execute("SELECT id, name FROM nm_drugs WHERE active=1 ORDER BY name COLLATE NOCASE").fetchall()
    return [[r["id"], r["name"]] for r in rows]


def resolve_month(month: str) -> str:
    if month == "latest":
        months = db.month_options()
        return months[0]["value"] if months else "all"
    return month or "all"


@router.get("/report")
def monthly_report(month: str = "latest", pharmacy: str = ""):
    month = resolve_month(month)
    recs = db.select_records("" if month == "all" else month, pharmacy)
    values = report.compute(recs)
    return {
        "month": month,
        "pharmacy": pharmacy,
        "count": len(recs),
        "tables": report.ui_tables(values),
        "options": {
            "months": db.month_options(),
            "pharmacies": sorted(db.pharmacy_options(), key=lambda p: p["name"].lower()),
        },
    }


@router.get("/report/xlsx")
def monthly_report_xlsx(month: str = "latest", pharmacy: str = "", submitted_by: str = ""):
    month = resolve_month(month)
    recs = db.select_records("" if month == "all" else month, pharmacy)
    data = report.fill_report_xlsx(report.compute(recs), month, pharmacy.strip(), submitted_by.strip())
    name = "-".join(p for p in ("Clinical_Intervention_Monthly_Report", month, safe(pharmacy)) if p) + ".xlsx"
    return Response(content=data, media_type=XLSX_TYPE,
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/report/pdf")
def monthly_report_pdf(month: str = "latest", pharmacy: str = "", submitted_by: str = "",
                       inline: bool = Query(True)):
    month = resolve_month(month)
    recs = db.select_records("" if month == "all" else month, pharmacy)
    workbook = report.fill_report_xlsx(report.compute(recs), month, pharmacy.strip(), submitted_by.strip())
    name = "-".join(p for p in ("Clinical_Intervention_Monthly_Report", month, safe(pharmacy)) if p) + ".pdf"
    disposition = "inline" if inline else "attachment"
    return Response(content=xlsx_to_pdf(workbook, "report.xlsx"), media_type="application/pdf",
                    headers={"Content-Disposition": f'{disposition}; filename="{name}"'})


# ---- admin -----------------------------------------------------------------
class RenameBody(BaseModel):
    old: str
    new: str


class DeleteBody(BaseModel):
    month: str = ""
    pharmacy: str = ""
    dry_run: bool = True


class RestoreBody(BaseModel):
    records: List[Dict[str, Any]]


@router.get("/admin/backup", dependencies=[Depends(require_admin)])
def backup():
    with closing(db.connect()) as c:
        rows = c.execute("SELECT * FROM interventions ORDER BY id").fetchall()
    return {"app": "clinical-interventions", "exported_at": db.now(), "records": [db.to_dict(r) for r in rows]}


@router.post("/admin/restore", dependencies=[Depends(require_admin)])
def restore(body: RestoreBody):
    added = skipped = 0
    with closing(db.connect()) as c:
        existing = {(r["created_at"], r["data"]) for r in c.execute("SELECT created_at, data FROM interventions")}
        for rec in body.records:
            data = rec.get("data")
            if not isinstance(data, dict):
                skipped += 1
                continue
            cols = db.columns(data)
            blob = json.dumps(data)
            created = str(rec.get("created_at") or db.now())
            if (created, blob) in existing:
                skipped += 1
                continue
            c.execute(
                """INSERT INTO interventions
                   (created_at, updated_at, intervention_date, pharmacy, ward, mrn,
                    patient_initials, drug_name, disease, pharmacist, hours, data)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                (created, str(rec.get("updated_at") or created), *cols, blob))
            existing.add((created, blob))
            added += 1
        c.commit()
    return {"added": added, "skipped": skipped}


@router.post("/admin/rename-pharmacy", dependencies=[Depends(require_admin)])
def rename_pharmacy(body: RenameBody):
    new = body.new.strip()
    if not new:
        raise HTTPException(422, "Enter the new pharmacy name.")
    key, changed = db.norm(body.old), 0
    with closing(db.connect()) as c:
        for row in c.execute("SELECT id, data FROM interventions").fetchall():
            data = json.loads(row["data"])
            fields = data.setdefault("fields", {})
            if db.norm(fields.get("pharmacy")) == key:
                fields["pharmacy"] = new
                c.execute("UPDATE interventions SET pharmacy=?, data=?, updated_at=? WHERE id=?",
                          (new, json.dumps(data), db.now(), row["id"]))
                changed += 1
        c.commit()
    return {"changed": changed}


@router.post("/admin/delete-matching", dependencies=[Depends(require_admin)])
def delete_matching(body: DeleteBody):
    ids = [r["id"] for r in db.select_records(body.month if body.month != "all" else "", body.pharmacy)]
    if not body.dry_run and ids:
        with closing(db.connect()) as c:
            c.executemany("DELETE FROM interventions WHERE id = ?", [(i,) for i in ids])
            c.commit()
    return {"count": len(ids), "deleted": not body.dry_run}
