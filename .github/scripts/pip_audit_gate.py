"""Fail CI only on HIGH or CRITICAL Python vulnerabilities (docs/SECURITY.md section 8).

pip-audit has no severity filter: it fails on any known advisory. This reads its JSON report and
looks up each advisory's severity in OSV (the GitHub advisory "severity": LOW / MODERATE / HIGH /
CRITICAL). HIGH or CRITICAL -> exit 1. An advisory whose severity can't be found also fails
(better a false alarm than a missed high). Lower ones are listed as warnings.

Usage: python .github/scripts/pip_audit_gate.py report1.json [report2.json ...]
Standard library only.
"""
from __future__ import annotations

import json
import sys
import urllib.request

BLOCK = {"HIGH", "CRITICAL"}
_cache: dict[str, str | None] = {}


def osv_severity(vuln_id: str) -> str | None:
    if vuln_id not in _cache:
        try:
            with urllib.request.urlopen(f"https://api.osv.dev/v1/vulns/{vuln_id}", timeout=30) as r:
                d = json.load(r)
            sev = (d.get("database_specific") or {}).get("severity")
            _cache[vuln_id] = sev.upper() if isinstance(sev, str) else None
        except Exception:  # noqa: BLE001 - unknown = treated as blocking below
            _cache[vuln_id] = None
    return _cache[vuln_id]


def severity(vuln: dict) -> str:
    ids = [vuln["id"], *vuln.get("aliases", [])]
    ghsa = [i for i in ids if i.startswith("GHSA-")] + [i for i in ids if not i.startswith("GHSA-")]
    for i in ghsa:
        sev = osv_severity(i)
        if sev:
            return sev
    return "UNKNOWN"


def main(paths: list[str]) -> int:
    blocking, other = [], []
    for path in paths:
        with open(path, encoding="utf-8") as f:
            report = json.load(f)
        for dep in report.get("dependencies", []):
            for v in dep.get("vulns", []):
                sev = severity(v)
                line = (f"{dep['name']}=={dep['version']}: {v['id']} [{sev}] "
                        f"fixed in {', '.join(v.get('fix_versions') or ['-'])} ({path})")
                (blocking if sev in BLOCK or sev == "UNKNOWN" else other).append(line)
    for line in other:
        print(f"::warning title=Python dependency advisory (not blocking)::{line}")
        print(f"  warn  {line}")
    for line in blocking:
        print(f"::error title=High/critical Python vulnerability::{line}")
        print(f"  FAIL  {line}")
    print(f"{len(blocking)} blocking (high/critical/unknown), {len(other)} lower.")
    return 1 if blocking else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
