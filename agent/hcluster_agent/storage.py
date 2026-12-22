"""Physical drive inventory for the Storage tab. Unprivileged: sysfs + /proc only.

Health and LVM thin pool usage come from the file written by the root timer (see smart.py).
"""
from __future__ import annotations

import glob
import json
import os

SMART_FILE = "/run/hcluster-smart/storage.json"
SKIP_PREFIXES = ("loop", "ram", "zram", "dm-", "md", "sr", "fd", "nbd", "rbd", "zd")
MAX_DRIVES, MAX_POOLS = 64, 16


def _read(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def list_disks(sys_root: str = "/sys") -> list[dict]:
    """Whole physical (or virtual-machine) disks, mounted or not. Empty card readers are skipped."""
    out = []
    for path in sorted(glob.glob(f"{sys_root}/block/*")):
        name = os.path.basename(path)
        if name.startswith(SKIP_PREFIXES):
            continue
        try:
            size = int(_read(f"{path}/size")) * 512            # sysfs sizes are always in 512-byte sectors
        except ValueError:
            continue
        if size <= 0:
            continue
        model = " ".join(_read(f"{path}/device/model").split()) or " ".join(_read(f"{path}/device/name").split())
        real = os.path.realpath(path)
        if name.startswith("vd") or name.startswith("xvd") or "QEMU" in model or "Virtual" in model:
            kind = "virtual"
        elif "/usb" in real:
            kind = "usb"
        elif name.startswith("nvme"):
            kind = "nvme"
        elif name.startswith("mmcblk"):
            kind = "emmc"
        else:
            kind = "hdd" if _read(f"{path}/queue/rotational") == "1" else "ssd"
        out.append({"name": name[:32], "model": model[:80], "size_bytes": size, "type": kind})
    return out[:MAX_DRIVES]


def _disks_under(node: str, depth: int = 0) -> set[str]:
    """Whole-disk names behind a resolved sysfs block node (partition -> disk, LVM/RAID -> member disks)."""
    if depth > 8:
        return set()
    slaves = glob.glob(f"{node}/slaves/*")
    if slaves:
        return set().union(*(_disks_under(os.path.realpath(s), depth + 1) for s in slaves))
    if os.path.exists(f"{node}/partition"):
        node = os.path.dirname(node)
    return {os.path.basename(node)}


def mounts_by_disk(mountpoints: list[str], sys_root: str = "/sys", proc: str = "/proc") -> dict[str, list[str]]:
    """{disk name: [mountpoints on it]}. Uses device numbers, which work even though the unit hides /dev."""
    ids: dict[str, tuple[str, str]] = {}
    for line in _read(f"{proc}/self/mountinfo").splitlines():
        f = line.split()
        if len(f) > 6 and "-" in f:
            src = f[f.index("-") + 2] if len(f) > f.index("-") + 2 else ""
            ids[f[4].replace("\\040", " ")] = (f[2], src)
    out: dict[str, list[str]] = {}
    for mnt in mountpoints:
        devno, src = ids.get(mnt, ("", ""))
        node = f"{sys_root}/dev/block/{devno}"
        if not os.path.exists(node):                           # btrfs reports an anonymous device number
            node = f"{sys_root}/class/block/{os.path.basename(src)}"
            if not src.startswith("/dev/") or not os.path.exists(node):
                continue
        for disk in _disks_under(os.path.realpath(node)):
            out.setdefault(disk, []).append(mnt)
    return out


def collect_storage(mountpoints: list[str], sys_root: str = "/sys", proc: str = "/proc", smart_file: str = SMART_FILE) -> dict:
    try:
        with open(smart_file, "r", encoding="utf-8") as fh:
            smart = json.load(fh)
        health, pools = dict(smart.get("drives") or {}), list(smart.get("pools") or [])
        status = "ok" if smart.get("smartctl") else "no_smartctl"
    except (OSError, ValueError, TypeError, AttributeError):
        health, pools, status = {}, [], "not_running"
    mounted = mounts_by_disk(mountpoints, sys_root, proc)
    drives = []
    for d in list_disks(sys_root):
        h = health.get(d["name"])
        d.update(h if isinstance(h, dict) else {})
        d["mounts"] = [m[:64] for m in mounted.get(d["name"], [])][:16]
        drives.append(d)
    return {"smart_status": status, "drives": drives, "pools": pools[:MAX_POOLS]}
