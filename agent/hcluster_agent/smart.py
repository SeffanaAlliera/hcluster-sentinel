"""Drive health collector. Runs as ROOT from its own systemd timer, separately from the agent.

SMART data needs raw device access, so instead of giving the long-running agent that power, this short-lived job reads
it and writes a JSON file the unprivileged agent picks up. It only READS (`smartctl -a`): no self-tests are started and
nothing is written to any drive. `-n standby` leaves a spun-down hard disk asleep; its previous reading is kept.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time

from .storage import SMART_FILE, list_disks

WEAR_ATTRS = (231, 233, 177, 202)      # SSD "life left" attributes: the NORMALISED value counts down from 100


def _int(v) -> int | None:
    return v if isinstance(v, int) and not isinstance(v, bool) and v >= 0 else None


def parse_smart(doc: dict, ssd: bool) -> dict:
    """smartctl --json output -> the few fields the dashboard shows. Missing data stays missing."""
    out: dict = {}
    passed = (doc.get("smart_status") or {}).get("passed")
    if isinstance(passed, bool):
        out["passed"] = passed
    temp = _int((doc.get("temperature") or {}).get("current"))
    if temp is not None and 0 < temp < 150:
        out["temperature_c"] = temp
    hours = _int((doc.get("power_on_time") or {}).get("hours"))
    if hours is not None:
        out["power_on_hours"] = hours
    wear = _int((doc.get("endurance_used") or {}).get("current_percent"))
    nvme = doc.get("nvme_smart_health_information_log")
    if isinstance(nvme, dict):
        for src, dst in (("percentage_used", "wear_percent"), ("media_errors", "media_errors"),
                         ("critical_warning", "critical_warning"), ("available_spare", "spare_percent"),
                         ("available_spare_threshold", "spare_threshold_percent")):
            if _int(nvme.get(src)) is not None:
                out[dst] = nvme[src]
    attrs = {a.get("id"): a for a in ((doc.get("ata_smart_attributes") or {}).get("table") or []) if isinstance(a, dict)}
    for aid, key in ((5, "reallocated_sectors"), (197, "pending_sectors"), (198, "uncorrectable_sectors")):
        raw = _int(((attrs.get(aid) or {}).get("raw") or {}).get("value"))
        if raw is not None:
            out[key] = raw
    if wear is None and ssd and "wear_percent" not in out:
        for aid in WEAR_ATTRS:
            left = _int((attrs.get(aid) or {}).get("value"))
            if left is not None and left <= 100:
                wear = 100 - left
                break
    if wear is not None:
        out["wear_percent"] = wear
    if "wear_percent" in out:
        out["wear_percent"] = min(out["wear_percent"], 255)
    return out


def read_drive(smartctl: str, name: str, ssd: bool, run=subprocess.run) -> tuple[str, dict]:
    """('ok'|'standby'|'unsupported', fields)."""
    try:
        p = run([smartctl, "-a", "-j", "-n", "standby", f"/dev/{name}"], capture_output=True, text=True, timeout=60)
        doc = json.loads(p.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return "unsupported", {}
    fields = parse_smart(doc, ssd)
    if fields:
        return "ok", fields
    messages = " ".join(str(m.get("string", "")) for m in (doc.get("smartctl") or {}).get("messages") or [])
    return ("standby" if "STANDBY" in messages.upper() or "SLEEP" in messages.upper() else "unsupported"), {}


def read_thin_pools(run=subprocess.run, which=shutil.which) -> list[dict]:
    """LVM thin pools (Proxmox 'local-lvm'): VM disks live there and no mounted filesystem shows their usage."""
    lvs = which("lvs")
    if not lvs:
        return []
    try:
        p = run([lvs, "--reportformat", "json", "--units", "b", "--nosuffix", "-o", "vg_name,lv_name,lv_attr,lv_size,data_percent"],
                capture_output=True, text=True, timeout=60)
        rows = json.loads(p.stdout)["report"][0]["lv"]
    except (OSError, ValueError, KeyError, IndexError, subprocess.SubprocessError):
        return []
    out = []
    for r in rows:
        try:
            if r["lv_attr"].startswith("t"):
                out.append({"name": f"{r['vg_name']}/{r['lv_name']}", "total_bytes": int(r["lv_size"]),
                            "used_percent": round(min(100.0, float(r["data_percent"])), 2)})
        except (KeyError, ValueError, TypeError, AttributeError):
            continue
    return out


def collect(previous: dict, sys_root: str = "/sys", run=subprocess.run, which=shutil.which, now=time.time) -> dict:
    smartctl = which("smartctl")
    old = previous.get("drives") or {}
    drives: dict[str, dict] = {}
    for d in list_disks(sys_root):
        name = d["name"]
        if not smartctl:
            break
        state, fields = read_drive(smartctl, name, d["type"] in ("ssd", "nvme"), run)
        prev = old.get(name) or {}
        if state == "ok":
            drives[name] = {**fields, "smart": "ok", "read_at": int(now())}
        elif state == "standby" and prev.get("read_at"):
            drives[name] = {**prev, "smart": "standby"}       # do not wake it: keep the last reading
        else:
            drives[name] = {"smart": state}
    return {"smartctl": bool(smartctl), "drives": drives, "pools": read_thin_pools(run, which)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="hcluster-smart")
    ap.add_argument("--out", default=SMART_FILE)
    args = ap.parse_args(argv)
    try:
        with open(args.out, "r", encoding="utf-8") as fh:
            previous = json.load(fh)
    except (OSError, ValueError):
        previous = {}
    data = collect(previous if isinstance(previous, dict) else {})
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh)
    os.chmod(tmp, 0o644)
    os.replace(tmp, args.out)
    if not data["smartctl"]:
        print("smartctl not found: install smartmontools for drive health", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
