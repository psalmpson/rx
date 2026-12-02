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

The **Settings** panel on the home page is protected by `ADMIN_PIN` and manages both tools:
near-miss pharmacies/drugs, clinical pharmacies, backups and other maintenance actions.

## Quick start

```bash
# 1. Set a real PIN in docker-compose.yml (ADMIN_PIN)
# 2. Build and start
docker compose up -d --build

# 3. Open the dashboard
xdg-open http://localhost:8080
```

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
- Printing opens the generated PDF form inline, so the printed page matches the Excel form.
- Monthly report with pharmacy/month filters, totals, Excel export and print.

### Near-miss error log

- Step-by-step near-miss form with the same searchable drug picker.
- Records list styled like the clinical records list, with search and stats.
- Monthly summary report with pharmacy/month filters.
- **Download Excel** and **Print** both produce the same workbook layout; print opens the
  generated PDF, so the printed summary and log match the Excel report.
- Pharmacies, drug catalogue and monthly recommendations are managed from the home
  dashboard Settings panel.

## Data and backups

- Everything lives in one SQLite file (`DB_PATH`).
- Back up by copying `data/rx.db` (or the mounted `/data` directory) while the app is stopped.
- The clinical Settings panel also exposes database backup/restore endpoints.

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
- `app/nearmiss/pdf_report.py` renders the printable near-miss summary/log PDF.
- `app/nearmiss/xlsx_report.py` builds the matching near-miss Excel workbook.
- Static front ends live in `app/static/`.

## Container image

`.github/workflows/docker.yml` builds and publishes `ghcr.io/psalmpson/rx:latest` on every
push to `main`. To use the published image instead of building locally, uncomment the
`image:` line in `docker-compose.yml`.
