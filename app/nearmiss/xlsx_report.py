"""Excel summary + log workbook for the near-miss monthly report."""
import datetime as dt

from openpyxl import Workbook

from . import catalog as C


def build_workbook(rep):
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

    wb = Workbook()
    ws = wb.active
    ws.title = "Summary Report"
    thin = Side(style="thin", color="8A9A9A")
    box = Border(left=thin, right=thin, top=thin, bottom=thin)
    head = PatternFill("solid", fgColor="F2D98B")
    soft = PatternFill("solid", fgColor="FBF3D9")

    def put(ref, val, bold=False, fill=None, border=True, align=None, size=10, wrap=False):
        c = ws[ref]
        c.value = val
        c.font = Font(name="Arial", size=size, bold=bold)
        c.alignment = Alignment(horizontal=align, vertical="center", wrap_text=wrap)
        if fill:
            c.fill = fill
        if border:
            c.border = box
        return c

    def merge_box(rng):
        ws.merge_cells(rng)
        for row in ws[rng]:
            for c in row:
                c.border = box

    month_label = dt.date(int(rep["month"][:4]), int(rep["month"][5:]), 1).strftime("%B %Y")
    pharm = rep["pharmacy"]["name"] if rep["pharmacy"] else "All pharmacies"
    meta = rep["meta"] or {}

    ws.merge_cells("A1:H1")
    put("A1", "PHARMACY SERVICES NEAR MISS SUMMARY REPORT", bold=True, size=14, border=False, align="center")
    ws.row_dimensions[1].height = 26

    info = [("NAME OF PHARMACY:", pharm, "NAME OF DEPARTMENT:", meta.get("department", "")),
            ("SUBMITTED BY:", meta.get("submitted_by", ""), None, None),
            ("MONTH:", month_label, None, None),
            ("DATE:", dt.date.today().strftime("%d %B %Y"), None, None)]
    for i, (a, b, e, f) in enumerate(info):
        r = 3 + i
        put(f"A{r}", a, bold=True, fill=soft)
        ws.merge_cells(f"B{r}:C{r}")
        put(f"B{r}", b)
        ws[f"C{r}"].border = box
        if e:
            put(f"E{r}", e, bold=True, fill=soft)
            ws.merge_cells(f"F{r}:H{r}")
            put(f"F{r}", f)
            for col in "GH":
                ws[f"{col}{r}"].border = box

    put("A8", "Table 1: Pharmacy Near Miss Error Report", bold=True, border=False)
    put("E8", "Table 2", bold=True, border=False)

    # ---- left block (A:B)
    r = 9

    def section(title, total):
        nonlocal r
        put(f"A{r}", title, bold=True, fill=head)
        put(f"B{r}", total, bold=True, fill=head, align="center")
        r += 1

    def line(label, n):
        nonlocal r
        put(f"A{r}", label, wrap=True)
        put(f"B{r}", n, align="center")
        r += 1

    put("A9", "", fill=head)
    put("B9", "Total", bold=True, fill=head, align="center")
    r = 10
    section("Number of errors for the month", rep["total"])
    section("Error code / type of error", rep["total"])
    for t in rep["types"]:
        line(t["label"], t["count"])
    section("Time of day", rep["total"])
    for t in rep["times"]:
        line(t["label"], t["count"])
    section("Personnel involved", sum(p["count"] for p in rep["personnel"]))
    for p in rep["personnel"]:
        line(p["label"], p["count"])
    section("Reported by", rep["total"])
    for p in rep["reportedBy"]:
        line(p["label"], p["count"])
    section("Potential adverse event discussed", rep["adverseDiscussed"])
    left_end = r

    # ---- right block, causes (E:F)
    put("E9", "Possible causes (non-exhaustive)", bold=True, fill=head)
    put("F9", sum(c["count"] for c in rep["causes"]), bold=True, fill=head, align="center")
    rr = 10
    for c in rep["causes"]:
        put(f"E{rr}", c["label"], wrap=True)
        put(f"F{rr}", c["count"], align="center")
        rr += 1
    put(f"E{rr}", "Total", bold=True, fill=soft)
    put(f"F{rr}", sum(c["count"] for c in rep["causes"]), bold=True, fill=soft, align="center")
    causes_end = rr + 1

    # ---- right block, actions and recommendations (G:H)
    put("G9", "Action taken", bold=True, fill=head)
    put("H9", sum(a["count"] for a in rep["actions"]), bold=True, fill=head, align="center")
    gr = 10
    for a in rep["actions"]:
        put(f"G{gr}", a["label"], wrap=True)
        put(f"H{gr}", a["count"], align="center")
        gr += 1
    put(f"G{gr}", "Total action taken to correct near miss errors", bold=True, fill=soft, wrap=True)
    put(f"H{gr}", sum(a["count"] for a in rep["actions"]), bold=True, fill=soft, align="center")
    gr += 2
    put(f"G{gr}", "Recommendations", bold=True, fill=head)
    put(f"H{gr}", sum(x["count"] for x in rep["recs"]), bold=True, fill=head, align="center")
    gr += 1
    for x in rep["recs"]:
        put(f"G{gr}", x["label"], wrap=True)
        put(f"H{gr}", x["count"], align="center")
        gr += 1
    actions_end = gr + 1

    # ---- drugs involved
    r = max(left_end, causes_end, actions_end) + 1
    put(f"E{r}", "Drug involved", bold=True, border=False)
    r += 1
    put(f"D{r}", "", fill=head)
    put(f"E{r}", "Drugs most frequently involved in near miss error", bold=True, fill=head)
    put(f"F{r}", "Frequency", bold=True, fill=head, align="center")
    note_row = r
    r += 1
    for i in range(20):
        d = rep["drugs"][i] if i < len(rep["drugs"]) else None
        put(f"D{r}", i + 1, align="center")
        put(f"E{r}", d["name"] if d else "", wrap=True)
        put(f"F{r}", d["count"] if d else "", align="center")
        r += 1
    notes = [
        "The names of the drugs that show repeated human errors must be listed under this section.",
        "Causes such as look-a-like, sound-a-like, wrong formulation packed, wrong strength packed.",
        "Time of day must be distinctly reported. No combining of lunch time with afternoon.",
        "Only the Summary Report must be submitted in the Monthly Report.",
    ]
    for i, n in enumerate(notes):
        ws.merge_cells(start_row=note_row + i * 2, start_column=7, end_row=note_row + i * 2 + 1, end_column=8)
        put(f"G{note_row + i * 2}", n, border=False, wrap=True, size=9)
        ws[f"G{note_row + i * 2}"].alignment = Alignment(wrap_text=True, vertical="top")

    for col, w in {"A": 50, "B": 9, "C": 3, "D": 5, "E": 58, "F": 11, "G": 50, "H": 10}.items():
        ws.column_dimensions[col].width = w
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True

    # ---- log sheet, same columns as the Near Miss Form
    lg = wb.create_sheet("Near Miss Log")
    cols = ["No.", "Pharmacy", "Date", "Time of day", "Staffing level", "Personnel involved", "Reported by",
            "Name and brand of drug", "Type of pharmacy error", "Possible causes", "Things to consider",
            "Action taken", "Potential adverse event discussion", "Notes"]
    widths = [7, 22, 12, 14, 30, 30, 24, 46, 26, 46, 46, 40, 16, 40]
    lg.append(cols)
    for i, w in enumerate(widths):
        lg.column_dimensions[chr(65 + i)].width = w
    lbl = lambda pairs: dict(pairs)
    pers, rb = lbl(C.PERSONNEL), lbl(C.REPORTED_BY)
    cause, act = lbl(C.CAUSES), lbl(C.ACTIONS)
    tm = {c: n for c, n, _ in C.TIMES}
    tp = {c: f"{c} - {n}" for c, n, _ in C.ERROR_TYPES}
    for x in rep["_rows"]:
        staff = ", ".join(f"{x[k]} {l.lower()}" for k, l in C.STAFFING if x[k])
        names = f" ({x['personnel_names']})" if x["personnel_names"] else ""
        by = rb[x["reported_by_role"]] + (f" ({x['reported_by_name']})" if x["reported_by_name"] else "")
        actions = [act[a] if a != "other_action" or not x["action_other"] else f"Others: {x['action_other']}"
                   for a in x["actions"]]
        lg.append([
            x["id"], x["pharmacy_name"], dt.date.fromisoformat(x["date"]), tm[x["time_of_day"]], staff or "-",
            ", ".join(pers[p] for p in x["personnel"]) + names, by, x["drug_name"], tp[x["error_type"]],
            "; ".join(cause[c] for c in x["causes"]), "; ".join(x["considerations"]), "; ".join(actions),
            "Yes" if x["adverse_discussed"] else "", x["notes"],
        ])
    for c in lg[1]:
        c.font = Font(name="Arial", size=10, bold=True)
        c.fill = head
        c.border = box
        c.alignment = Alignment(wrap_text=True, vertical="center")
    for row in lg.iter_rows(min_row=2):
        for c in row:
            c.font = Font(name="Arial", size=10)
            c.border = box
            c.alignment = Alignment(wrap_text=True, vertical="top")
        row[2].number_format = "dd mmm yyyy"
    lg.freeze_panes = "A2"
    lg.auto_filter.ref = lg.dimensions
    lg.page_setup.orientation = "landscape"
    lg.page_setup.fitToWidth = 1
    lg.page_setup.fitToHeight = 0
    lg.sheet_properties.pageSetUpPr.fitToPage = True
    return wb
