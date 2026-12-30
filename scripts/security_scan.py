"""Fail on obvious credentials or local session artifacts before publishing."""

from pathlib import Path
import json
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SKIP = {".git", "node_modules", "runtime", "__pycache__", ".edge-render-profile"}
DENIED = {".private-config.json", ".prealert.pid", "startup.log"}
PATTERNS = {
    "Bearer token": re.compile(r"Bearer\s+(?:eyJ|[A-Za-z0-9_-]{30,}\.)[A-Za-z0-9._-]{20,}", re.I),
    "Basic credential": re.compile(r"Basic\s+[A-Za-z0-9+/=]{24,}", re.I),
    "private key": re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    "JWT": re.compile(r"\beyJ[A-Za-z0-9_-]{30,}\.eyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,}\b"),
}

issues = []
files = 0
for path in ROOT.rglob("*"):
    if not path.is_file() or any(part in SKIP for part in path.relative_to(ROOT).parts):
        continue
    files += 1
    relative = path.relative_to(ROOT).as_posix()
    if path.name in DENIED or path.suffix.lower() in {".db", ".log", ".pem", ".key"}:
        issues.append((relative, "forbidden runtime or credential file"))
        continue
    if path.suffix.lower() not in {".md", ".tsv", ".json", ".js", ".mjs", ".html", ".py", ".ps1", ".cmd", ".txt", ".gitignore"}:
        continue
    try:
        text = path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        issues.append((relative, "non-text in source file"))
        continue
    for label, pattern in PATTERNS.items():
        if pattern.search(text):
            issues.append((relative, label))
    if path.name.endswith("postman_environment.json"):
        data = json.loads(text)
        for item in data.get("values", []):
            if item.get("type") == "secret" and str(item.get("value") or "").strip():
                issues.append((relative, "nonempty Postman secret"))

for name, reason in issues:
    print(f"BLOCKED {name}: {reason}")
print(f"Scanned {files} files; {len(issues)} issue(s).")
sys.exit(1 if issues else 0)
