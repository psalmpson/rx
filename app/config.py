"""Shared settings for the combined Rx app."""
import os
from pathlib import Path

APP_DIR = Path(__file__).parent
STATIC_DIR = APP_DIR / "static"

# One database for both tools. Set DB_PATH to move it (the compose file mounts /data).
DB_PATH = os.environ.get("DB_PATH", "/data/rx.db")

# One admin PIN unlocks the settings panel on the home page and record deletion in both tools.
ADMIN_PIN = os.environ.get("ADMIN_PIN", "")

# Pharmacies created on first start for the near-miss list (comma separated).
DEFAULT_PHARMACIES = [
    p.strip()
    for p in os.environ.get("PHARMACIES", "DS Gordon Town").split(",")
    if p.strip()
]

TZ = os.environ.get("TZ", "America/Jamaica")
