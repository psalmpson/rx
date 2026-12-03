"""Printable PDF for the near-miss monthly report.

Mirrors the downloadable Excel: the summary report page first, then the full
near-miss log on the following pages, both in landscape.
"""
import datetime as dt
import io
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (PageBreak, Paragraph, SimpleDocTemplate,
                                Spacer, Table, TableStyle)

from . import catalog as C

PAGE = landscape(A4)
MARGIN = 12 * mm
AVAILABLE = PAGE[0] - 2 * MARGIN

GOLD_DEEP = colors.HexColor("#8A6500")
GOLD = colors.HexColor("#C08A00")
GOLD_WASH = colors.HexColor("#FBF3D9")
GOLD_HEAD = colors.HexColor("#F2D98B")
LINE = colors.HexColor("#B9A35A")
INK = colors.HexColor("#24200F")

BODY = ParagraphStyle("body", fontName="Helvetica", fontSize=6.6, leading=7.6, textColor=INK)
BODY_SM = ParagraphStyle("body_sm", parent=BODY, fontSize=5.6, leading=6.5)
BODY_B = ParagraphStyle("body_b", parent=BODY, fontName="Helvetica-Bold")
HEAD = ParagraphStyle("head", parent=BODY, fontName="Helvetica-Bold", fontSize=7.2, leading=8.2)
TITLE = ParagraphStyle("title", parent=HEAD, fontSize=13, leading=15, alignment=1)
SUB = ParagraphStyle("sub", parent=BODY, fontSize=7, leading=8.5)
TH = ParagraphStyle("th", parent=BODY_SM, fontName="Helvetica-Bold")


def P(value, style=BODY):
    return Paragraph(escape(str(value if value is not None else "")), style)


def _table(rows, widths, header=True):
    data = []
    styles = [
        ("GRID", (0, 0), (-1, -1), 0.4, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("TOPPADDING", (0, 0), (-1, -1), 1.6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.6),
    ]
    for i, row in enumerate(rows):
        kind = row[0]
        label, value = row[1], row[2]
        if kind == "head":
            data.append([P(label, HEAD), P(value, HEAD)])
            styles += [("BACKGROUND", (0, i), (-1, i), GOLD_HEAD)]
        elif kind == "total":
            data.append([P(label, BODY_B), P(value, BODY_B)])
            styles += [("BACKGROUND", (0, i), (-1, i), GOLD_WASH)]
        else:
            data.append([P(label), P(value)])
    t = Table(data, colWidths=widths, repeatRows=1 if header else 0)
    t.setStyle(TableStyle(styles))
    return t


def _summary(rep):
    out = []
    month_label = dt.date(int(rep["month"][:4]), int(rep["month"][5:]), 1).strftime("%B %Y")
    pharm = rep["pharmacy"]["name"] if rep["pharmacy"] else "All pharmacies"
    meta = rep["meta"] or {}

    out.append(P("PHARMACY SERVICES NEAR MISS SUMMARY REPORT", TITLE))
    out.append(Spacer(1, 4))

    info = [
        [P("NAME OF PHARMACY:", HEAD), P(pharm), P("NAME OF DEPARTMENT:", HEAD), P(meta.get("department", "") or "")],
        [P("SUBMITTED BY:", HEAD), P(meta.get("submitted_by", "") or ""), "", ""],
        [P("MONTH:", HEAD), P(month_label), "", ""],
        [P("DATE:", HEAD), P(dt.date.today().strftime("%d/%m/%Y")), "", ""],
    ]
    it = Table(info, colWidths=[32 * mm, 55 * mm, 34 * mm, 50 * mm])
    it.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.4, LINE),
        ("BACKGROUND", (0, 0), (0, -1), GOLD_WASH),
        ("BACKGROUND", (2, 0), (2, 0), GOLD_WASH),
        ("SPAN", (1, 1), (3, 1)),
        ("SPAN", (1, 2), (3, 2)),
        ("SPAN", (1, 3), (3, 3)),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))
    out += [it, Spacer(1, 5)]

    # Table 1 on the left
    t1_rows = [("head", "Number of errors for the month", rep["total"]),
               ("head", "Error code / type of error", rep["total"])]
    t1_rows += [("item", t["label"], t["count"]) for t in rep["types"]]
    t1_rows += [("head", "Time of day", rep["total"])]
    t1_rows += [("item", t["label"], t["count"]) for t in rep["times"]]
    t1_rows += [("head", "Personnel involved", sum(p["count"] for p in rep["personnel"]))]
    t1_rows += [("item", p["label"], p["count"]) for p in rep["personnel"]]
    t1_rows += [("head", "Reported by", rep["total"])]
    t1_rows += [("item", p["label"], p["count"]) for p in rep["reportedBy"]]
    t1_rows += [("head", "Potential adverse event discussed", rep["adverseDiscussed"])]

    cause_rows = [("head", "Possible causes (non-exhaustive)", sum(c["count"] for c in rep["causes"]))]
    cause_rows += [("item", c["label"], c["count"]) for c in rep["causes"]]
    cause_rows += [("total", "Total", sum(c["count"] for c in rep["causes"]))]

    act_rows = [("head", "Action taken", sum(a["count"] for a in rep["actions"]))]
    act_rows += [("item", a["label"], a["count"]) for a in rep["actions"]]
    act_rows += [("total", "Total action taken to correct near miss errors", sum(a["count"] for a in rep["actions"]))]

    rec_rows = [("head", "Recommendations", sum(x["count"] for x in rep["recs"]))]
    rec_rows += [("item", x["label"], x["count"]) for x in rep["recs"]]

    w_left = AVAILABLE * 0.40
    w_mid = AVAILABLE * 0.30
    w_right = AVAILABLE * 0.30
    left = _table(t1_rows, [w_left - 14 * mm, 14 * mm])
    middle = _table(cause_rows, [w_mid - 12 * mm, 12 * mm])
    right = [
        _table(act_rows, [w_right - 12 * mm, 12 * mm]),
        Spacer(1, 5),
        _table(rec_rows, [w_right - 12 * mm, 12 * mm]),
    ]
    labels = Table([[P("Table 1: Pharmacy Near Miss Error Report", HEAD), P("Table 2", HEAD)]],
                   colWidths=[w_left, w_mid + w_right])
    labels.setStyle(TableStyle([("SPAN", (1, 0), (1, 0)), ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
    grid = Table([[left, middle, right]], colWidths=[w_left, w_mid, w_right])
    grid.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                              ("LEFTPADDING", (0, 0), (-1, -1), 0),
                              ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                              ("TOPPADDING", (0, 0), (-1, -1), 0),
                              ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    out += [labels, grid, Spacer(1, 6)]

    # drugs involved + notes
    drug_rows = [[P("#", TH), P("Drug involved", TH), P("Frequency", TH)]]
    for i in range(20):
        d = rep["drugs"][i] if i < len(rep["drugs"]) else None
        drug_rows.append([P(i + 1, BODY_SM), P(d["name"] if d else "", BODY_SM), P(d["count"] if d else "", BODY_SM)])
    dtbl = Table(drug_rows, colWidths=[8 * mm, 105 * mm, 17 * mm], repeatRows=1)
    dtbl.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.4, LINE),
        ("BACKGROUND", (0, 0), (-1, 0), GOLD_HEAD),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("TOPPADDING", (0, 0), (-1, -1), 1.3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.3),
    ]))
    notes = [
        "The names of the drugs that show repeated human errors must be listed under this section.",
        "Causes such as look-a-like, sound-a-like, wrong formulation packed, wrong strength packed.",
        "Time of day must be distinctly reported. No combining of lunch time with afternoon.",
        "Only the Summary Report must be submitted in the Monthly Report.",
    ]
    note_box = [P("Drug involved", HEAD), Spacer(1, 2)]
    note_box += [P("\u2022 " + n, BODY_SM) for n in notes]
    drug_cell = [P("Drug involved", HEAD), Spacer(1, 2), dtbl]
    drug_block = Table([[drug_cell, note_box]],
                       colWidths=[AVAILABLE * 0.63, AVAILABLE * 0.37])
    drug_block.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                    ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                                    ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    out.append(drug_block)
    return out


def _log(rep):
    lbl = dict(C.PERSONNEL)
    rb = dict(C.REPORTED_BY)
    cause = dict(C.CAUSES)
    act = dict(C.ACTIONS)
    tm = {c: n for c, n, _ in C.TIMES}
    tp = {c: f"{c} - {n}" for c, n, _ in C.ERROR_TYPES}

    widths = [8 * mm, 21 * mm, 16 * mm, 15 * mm, 20 * mm, 28 * mm, 20 * mm,
              34 * mm, 20 * mm, 30 * mm, 30 * mm, 23 * mm, 11 * mm, 23 * mm]
    widths = [w * AVAILABLE / sum(widths) for w in widths]
    header = ["No.", "Pharmacy", "Date", "Time", "Staffing", "Personnel", "Reported by", "Drug",
              "Type", "Causes", "Consider", "Action", "Adverse", "Notes"]
    rows = [[P(h, TH) for h in header]]
    for x in rep["_rows"]:
        staff = ", ".join(f"{x[k]} {l.lower()}" for k, l in C.STAFFING if x[k]) or "-"
        people = ", ".join(lbl[p] for p in x["personnel"])
        if x["personnel_names"]:
            people += f" ({x['personnel_names']})"
        by = rb[x["reported_by_role"]] + (f" ({x['reported_by_name']})" if x["reported_by_name"] else "")
        actions = [act[a] if a != "other_action" or not x["action_other"] else f"Others: {x['action_other']}"
                   for a in x["actions"]]
        rows.append([
            P(x["id"], BODY_SM), P(x["pharmacy_name"], BODY_SM),
            P(dt.date.fromisoformat(x["date"]).strftime("%d/%m/%Y"), BODY_SM),
            P(tm[x["time_of_day"]], BODY_SM), P(staff, BODY_SM), P(people, BODY_SM), P(by, BODY_SM),
            P(x["drug_name"], BODY_SM), P(tp[x["error_type"]], BODY_SM),
            P("; ".join(cause[c] for c in x["causes"]), BODY_SM),
            P("; ".join(x["considerations"]), BODY_SM),
            P("; ".join(actions), BODY_SM),
            P("Yes" if x["adverse_discussed"] else "", BODY_SM), P(x["notes"], BODY_SM),
        ])
    t = Table(rows, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.35, LINE),
        ("BACKGROUND", (0, 0), (-1, 0), GOLD_HEAD),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 2),
        ("RIGHTPADDING", (0, 0), (-1, -1), 2),
        ("TOPPADDING", (0, 0), (-1, -1), 1.3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.3),
    ]))
    return [P("Near Miss Log", HEAD), Spacer(1, 3), t]


def _footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 6)
    canvas.setFillColor(colors.HexColor("#6b6250"))
    canvas.drawString(MARGIN, 6 * mm, "Pharmacy Services Near Miss Summary Report")
    canvas.drawRightString(PAGE[0] - MARGIN, 6 * mm, f"Page {doc.page}")
    canvas.restoreState()


def build_pdf(rep) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=PAGE, leftMargin=MARGIN, rightMargin=MARGIN,
                            topMargin=10 * mm, bottomMargin=10 * mm,
                            title="Near Miss Summary Report", author="Near Miss Log")
    story = _summary(rep)
    if rep.get("_rows"):
        story += [PageBreak()] + _log(rep)
    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return buf.getvalue()
