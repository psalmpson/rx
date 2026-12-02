"""Rx: clinical interventions and near-miss error log in one container."""
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from . import admin, backup, pharmacies
from .clinical import api as clinical_api
from .clinical import db as clinical_db
from .config import STATIC_DIR
from .nearmiss import api as nearmiss_api
from .nearmiss import db as nearmiss_db

clinical_db.init()
nearmiss_db.init()
pharmacies.init()

app = FastAPI(title="Rx", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.include_router(admin.router)
app.include_router(backup.router)
app.include_router(pharmacies.router)
app.include_router(clinical_api.router)
app.include_router(nearmiss_api.router)


@app.middleware("http")
async def no_cache(request, call_next):
    """Never let browsers or proxies store responses: records are patient-related."""
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/health")
def health():
    return {"ok": True}


# Assets used by the home dashboard tiles.
app.mount("/images", StaticFiles(directory=STATIC_DIR / "images"), name="images")
# Each tool is a small self-contained page. Keep these before the "/" mount.
app.mount("/clinical", StaticFiles(directory=STATIC_DIR / "clinical", html=True), name="clinical")
app.mount("/nearmiss", StaticFiles(directory=STATIC_DIR / "nearmiss", html=True), name="nearmiss")
# Home dashboard (must be mounted last so the API and tool pages win).
app.mount("/", StaticFiles(directory=STATIC_DIR / "dashboard", html=True), name="dashboard")
