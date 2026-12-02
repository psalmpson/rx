"""Convert a generated Excel workbook to PDF with LibreOffice.

Using the real spreadsheet engine means the PDF is the Excel document: the same
merged cells, borders, print area and page scaling. Conversions are serialised
because each one starts a short-lived headless LibreOffice process.
"""
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

_LOCK = threading.Lock()
_SOFFICE = shutil.which("soffice") or shutil.which("libreoffice")


class ConversionError(RuntimeError):
    pass


def convert(xlsx: bytes, name: str = "workbook.xlsx") -> bytes:
    if not _SOFFICE:
        raise ConversionError("LibreOffice is not installed in this container.")
    work = Path(tempfile.mkdtemp(prefix="rx-pdf-"))
    try:
        src = work / name
        src.write_bytes(xlsx)
        profile = work / "profile"
        env = dict(os.environ, HOME=str(work))
        cmd = [
            _SOFFICE, "--headless", "--nologo", "--norestore", "--nolockcheck",
            f"-env:UserInstallation=file://{profile}",
            "--convert-to", "pdf", "--outdir", str(work), str(src),
        ]
        with _LOCK:
            proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                  timeout=180, env=env)
        pdf = work / (src.stem + ".pdf")
        if proc.returncode != 0 or not pdf.exists():
            detail = proc.stdout.decode("utf8", "replace")[-800:]
            raise ConversionError(f"Could not convert the workbook to PDF. {detail}".strip())
        return pdf.read_bytes()
    finally:
        shutil.rmtree(work, ignore_errors=True)
