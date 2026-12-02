"""Shared admin PIN for both tools.

One PIN protects the settings panel on the home page and record deletion in the
clinical and near-miss records lists. Editing records never needs it.
"""
import hmac
import time
from typing import List, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from .config import ADMIN_PIN

router = APIRouter(prefix="/api/admin", tags=["admin"])

MAX_FAILS, FAIL_WINDOW, LOCKOUT = 5, 300, 300  # 5 wrong PINs in 5 min => locked for 5 min
_fails: List[float] = []
_locked_until = 0.0


def check_pin(pin: str) -> None:
    global _locked_until
    t = time.time()
    if t < _locked_until:
        raise HTTPException(429, f"Too many wrong PINs. Try again in {int(_locked_until - t) + 1} seconds.")
    if not ADMIN_PIN:
        raise HTTPException(403, "The admin PIN is not set. Add ADMIN_PIN to the container environment.")
    if pin and hmac.compare_digest(pin.encode("utf8"), ADMIN_PIN.encode("utf8")):
        _fails.clear()
        return
    _fails.append(t)
    _fails[:] = [x for x in _fails if t - x < FAIL_WINDOW]
    if len(_fails) >= MAX_FAILS:
        _locked_until = t + LOCKOUT
        _fails.clear()
    raise HTTPException(403, "Wrong admin PIN.")


def require_admin(x_admin_pin: Optional[str] = Header(None)) -> None:
    check_pin(x_admin_pin or "")


class PinBody(BaseModel):
    pin: str = ""


@router.get("/status")
def status():
    return {"configured": bool(ADMIN_PIN), "default_pin": ADMIN_PIN == "change-me"}


@router.post("/verify")
def verify(body: PinBody):
    check_pin(body.pin)
    return {"ok": True}
