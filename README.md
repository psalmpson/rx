# Rx

One container for two pharmacy tools:

- **Clinical interventions** — record, review, print and export clinical interventions.
- **Near-miss error log** — capture near misses and produce the monthly summary and log.

Both tools share one FastAPI application, one SQLite database and one admin PIN.

## Home dashboard

Open `http://localhost:8080/` and choose a tool from the two tiles:

| Clinical interventions | Near miss error log |
| --- | --- |
| Blue theme | Gold/yellow theme |
| `/clinical/` | `/nearmiss/` |

The **Settings** panel on the home page is protected by `ADMIN_PIN`. It is one page for
both tools: shared pharmacies (add, rename, hide and merge), the shared drug list, a full
backup/restore, and bulk deletion of either tool's records.

## Quick start

```bash
# 1. Set a real PIN in docker-compose.yml (ADMIN_PIN)
# 2. Pull the published image and start
docker compose up -d

# 3. Open the dashboard
xdg-open http://localhost:8080
```

`docker-compose.yml` pulls `ghcr.io/psalmpson/rx:latest` by default. To build from the local
source instead, uncomment `build: .` and comment out the `image:` line, then run
`docker compose up -d --build`.

The SQLite database is stored in `./data/rx.db` by default and survives container rebuilds.

### Run without Docker

```bash
python3.12 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
mkdir -p data
DB_PATH="$PWD/data/rx.db" ADMIN_PIN=change-me \
  uvicorn app.main:app --host 0.0.0.0 --port 8080
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DB_PATH` | `/data/rx.db` | Location of the shared SQLite database. |
| `ADMIN_PIN` | *(empty)* | PIN for Settings and record deletion. Empty disables admin access. |
| `PHARMACIES` | `DS Gordon Town` | Comma-separated pharmacies created on first start for the near-miss tool. |
| `TZ` | `America/Jamaica` | Timezone used for timestamps. |

> Set `ADMIN_PIN` before first use. The app reports `default_pin: true` while the compose
> default `change-me` is still in place.

## Features

### Clinical interventions

- Searchable drug picker with the full drug catalogue.
- Intervention form with patient, drug, disease, pharmacist and outcome fields.
- Records list with search/filter, edit, delete and per-record **Download Excel**,
  **Download PDF** and **Print**.
- The pharmacy field is a shared dropdown with **Add new pharmacy…** at the top.
- Printing a record opens the generated PDF form inline.
- Monthly report with pharmacy/month filters, totals, Excel export and print. **Print**
  opens the same workbook rendered as a PDF, including the pharmacy/month header.

### Near-miss error log

- Step-by-step near-miss form with the same searchable drug picker and shared pharmacy
  dropdown (also with **Add new pharmacy…** at the top).
- Records list styled like the clinical records list, with search and stats.
- Monthly summary report with pharmacy/month filters.
- **Download Excel** and **Print** both produce the same workbook layout; print opens the
  generated PDF, so the printed summary and log match the Excel report.
- Pharmacies, drug catalogue and monthly recommendations are managed from the home
  dashboard Settings panel.

## Data and backups

- Everything lives in one SQLite file (`DB_PATH`).
- Back up by copying `data/rx.db` (or the mounted `/data` directory) while the app is stopped.
- Settings also has **Download full backup**, which exports both tools' records and lists in
  one JSON file. Restoring that file replaces the current data.

## API

Interactive API docs: `http://localhost:8080/api/docs`

| Area | Prefix |
| --- | --- |
| Health | `GET /api/health` |
| Admin PIN | `GET /api/admin/status`, `POST /api/admin/verify` |
| Clinical | `/api/clinical/*` |
| Near miss | `/api/nearmiss/*` |

Admin-only endpoints accept the `X-Admin-Pin` header.

## Development notes

- `app/clinical/pdf_form.py` renders the printable clinical intervention form.
- `app/clinical/xlsx_form.py` fills the official clinical Excel workbook.
- `app/clinical/report.py` fills the monthly report workbook; its print area and fit-to-page
  settings are fixed so the header and both tables print on one page.
- `app/xlsx_pdf.py` converts the monthly workbook to PDF with headless LibreOffice, which is
  why the image includes `libreoffice-calc-nogui`.
- `app/pharmacies.py` is the shared pharmacy list and merge logic.
- `app/nearmiss/pdf_report.py` renders the printable near-miss summary/log PDF.
- `app/nearmiss/xlsx_report.py` builds the matching near-miss Excel workbook.
- Static front ends live in `app/static/`.

## Container image

`.github/workflows/docker.yml` builds and publishes the public
`ghcr.io/psalmpson/rx:latest` image on every push to `main`. `docker-compose.yml` uses that
image by default.
