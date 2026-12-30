"""Build the Windows offline archive using the verified v25.3.2 runtimes."""

from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED


ROOT = Path(__file__).resolve().parent
OUTPUTS = ROOT.parents[1] / "outputs"
BASE = OUTPUTS / "Dubo-Toolbox-v25.3.2-Windows-x64-Offline.zip"
TARGET = OUTPUTS / "Dubo-Toolbox-v25.5.0-Windows-x64-Offline.zip"
TEMP = TARGET.with_suffix(".zip.tmp")

ROOT_FILES = [
    "package.json", "package-lock.json", "server.mjs", "index.html", "cmr.js",
    "pallets.js", "diagnostics.js", "diagnostics.mjs", "i18n.js",
    "prealert2.html", "prealert2-template.js",
    "xlsx.full.min.js", "start-local.ps1", "stop-local.ps1", "start-shared.ps1",
    "install-local.ps1", "README.md", "Start-DHL-PreAlert.cmd",
    "Stop-DHL-PreAlert.cmd", "使用前请先全部解压.txt",
]
ADR_FILES = [
    "app.py", "requirements.txt", "index.html", "live-data.mjs",
    "adr-table-2025.json", "server.mjs", "truck.mjs",
]

if not BASE.is_file():
    raise SystemExit(f"Missing verified offline base: {BASE}")
if TEMP.exists():
    raise SystemExit(f"Temporary build already exists: {TEMP}")

with ZipFile(BASE) as old, ZipFile(TEMP, "w", ZIP_DEFLATED, compresslevel=6) as new:
    for member in old.infolist():
        if member.is_dir() or not member.filename.startswith(("node_modules/", "runtime/")):
            continue
        new.writestr(member, old.read(member))
    for name in ROOT_FILES + ["adr/" + name for name in ADR_FILES]:
        source = ROOT / name
        if not source.is_file():
            raise SystemExit(f"Missing package source: {source}")
        new.write(source, name)

with ZipFile(TEMP) as package:
    names = set(package.namelist())
    required = {
        "i18n.js", "adr/requirements.txt", "runtime/node/node.exe",
        "runtime/python/python.exe", "node_modules/playwright-core/package.json",
    }
    missing = required - names
    sensitive = [name for name in names if any(part in name.lower() for part in (
        ".private-config", ".fop-browser-profile", "startup.log", ".prealert.pid", "__pycache__",
    ))]
    if missing or sensitive or package.testzip():
        TEMP.unlink(missing_ok=True)
        raise SystemExit(f"Package check failed. Missing={missing}; sensitive={sensitive}")

TEMP.replace(TARGET)
print(f"Built {TARGET} ({TARGET.stat().st_size / 1024 / 1024:.1f} MiB)")
