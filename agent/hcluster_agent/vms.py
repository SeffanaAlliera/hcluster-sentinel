"""Running virtual machines on a Proxmox (or plain QEMU/libvirt) host, and the services inside them.

Everything works as the unprivileged agent user; `qm`, the Proxmox API and /etc/pve (all root-only) are not used:
  * running VMs   <- the command line of each QEMU process in /proc (id, name, memory, vCPUs, NIC MAC)
  * VM addresses  <- the kernel neighbour table /proc/net/arp, matched on the NIC MAC
  * VM services   <- TCP connects to the well-known ports of the service signatures, confirmed over HTTP where possible

Limits: only RUNNING VMs are seen, LXC containers are not listed, and a service that listens only inside the VM
(loopback or firewalled) cannot be detected from the host.
"""
from __future__ import annotations

import ipaddress
import logging
import os
import re
import socket
import struct
import time
from concurrent.futures import Future, ThreadPoolExecutor
from urllib.parse import urljoin, urlsplit

from .svcdiscover import Scanner, _http_matches, load_signatures

log = logging.getLogger("hcluster.vms")

MAX_VMS = 32
MAX_VM_SERVICES = 20
RESCAN_SECONDS = 300
ARP_POKE_SECONDS = 300
CONNECT_TIMEOUT = 0.5
MAC_RE = re.compile(r"""mac(?:addr)?["']?\s*[=:]\s*["']?((?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2})""")
# ports whose protocol is fixed enough to be named without an HTTP answer
PROTOCOLS = {22: "SSH", 53: "DNS", 445: "SMB", 3389: "RDP"}
PLAIN_WEB = {80: "http", 443: "https", 8006: "https"}


def _read(path: str) -> str:
    with open(path, "rb") as fh:
        return fh.read(65536).decode("utf-8", "replace")


def _opt(argv: list[str], flag: str) -> str | None:
    for i, a in enumerate(argv[:-1]):
        if a == flag:
            return argv[i + 1]
    return None


def parse_qemu(argv: list[str]) -> dict | None:
    """A QEMU command line -> {vmid, name, vcpus, mem_total_bytes, macs}; None if it is not a VM."""
    exe = os.path.basename(argv[0]) if argv else ""
    if not (exe == "kvm" or exe.startswith("qemu-system-")):
        return None
    raw_name = _opt(argv, "-name")
    if not raw_name:
        return None
    parts = raw_name.split(",")
    name = parts[0].removeprefix("guest=")
    vmid = _opt(argv, "-id") or name
    smp = (_opt(argv, "-smp") or "1").split(",")
    opts = dict(p.split("=", 1) for p in smp if "=" in p)
    first = smp[0].removeprefix("cpus=")
    try:
        if "sockets" in opts and "cores" in opts:
            vcpus = int(opts["sockets"]) * int(opts["cores"]) * int(opts.get("threads", 1))
        else:
            vcpus = int(first)
    except ValueError:
        vcpus = 1
    mem = None
    m = re.match(r"^(?:size=)?(\d+)([KMGT]?)", _opt(argv, "-m") or "", re.I)
    if m:
        mem = int(m.group(1)) * {"K": 1024, "": 1024**2, "M": 1024**2, "G": 1024**3, "T": 1024**4}[m.group(2).upper()]
    macs: list[str] = []
    for a in argv:
        for mac in MAC_RE.findall(a):
            if mac.lower() not in macs:
                macs.append(mac.lower())
    return {"vmid": str(vmid)[:64], "name": name[:80], "vcpus": max(1, min(vcpus, 4096)), "mem_total_bytes": mem, "macs": macs}


class VmCollector:
    def __init__(self, scan_services: bool = True, static_ips: dict[str, str] | None = None, proc: str = "/proc",
                 pve_dir: str = "/etc/pve", now=time.monotonic):
        self.scan_services, self.static_ips = scan_services, static_ips or {}
        self.proc, self.pve_dir, self.now = proc, pve_dir, now
        self.scanner = Scanner(proc)
        self._sigs: list[dict] | None = None
        self._cpu: dict[str, tuple[float, float]] = {}                 # vmid -> (cpu seconds, at)
        self._services: dict[str, tuple[float, str, list[dict]]] = {}  # vmid -> (scanned at, ip, services)
        self._pending: dict[str, tuple[str, Future]] = {}
        self._pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="vmscan")   # never delays a heartbeat
        self._next_poke = 0.0

    # ---- host facts -----------------------------------------------------
    def _processes(self) -> list[tuple[int, dict]]:
        out = []
        try:
            pids = [p for p in os.listdir(self.proc) if p.isdigit()]
        except OSError:
            return []
        for pid in pids:
            try:
                argv = _read(f"{self.proc}/{pid}/cmdline").rstrip("\0").split("\0")
            except OSError:
                continue
            vm = parse_qemu(argv)
            if vm:
                out.append((int(pid), vm))
        return out

    def _usage(self, pid: int, vm: dict) -> None:
        """CPU % of the VM's vCPUs since the last call, resident host memory and uptime of its QEMU process."""
        try:
            fields = _read(f"{self.proc}/{pid}/stat").rsplit(")", 1)[1].split()
            tick = os.sysconf("SC_CLK_TCK")
            used = (int(fields[11]) + int(fields[12])) / tick
            vm["uptime_seconds"] = max(0, int(float(_read(f"{self.proc}/uptime").split()[0]) - int(fields[19]) / tick))
            now = self.now()
            prev = self._cpu.get(vm["vmid"])
            self._cpu[vm["vmid"]] = (used, now)
            if prev and now > prev[1] and used >= prev[0]:
                vm["cpu_percent"] = round(min(100.0, (used - prev[0]) / (now - prev[1]) / vm["vcpus"] * 100), 1)
        except (OSError, ValueError, IndexError):
            pass
        try:
            m = re.search(r"^VmRSS:\s+(\d+)\s+kB", _read(f"{self.proc}/{pid}/status"), re.M)
            if m:
                rss = int(m.group(1)) * 1024
                vm["mem_used_bytes"] = min(rss, vm["mem_total_bytes"]) if vm["mem_total_bytes"] else rss
        except OSError:
            pass

    def arp_table(self) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        try:
            for line in _read(f"{self.proc}/net/arp").splitlines()[1:]:
                p = line.split()
                if len(p) >= 6 and int(p[2], 16) & 0x2:               # complete entries only
                    out.setdefault(p[3].lower(), []).append(p[0])
        except (OSError, ValueError):
            pass
        return out

    def bridge_subnets(self) -> list[ipaddress.IPv4Network]:
        """Directly connected IPv4 subnets (at most /24) on the VM bridges."""
        nets = []
        try:
            for line in _read(f"{self.proc}/net/route").splitlines()[1:]:
                p = line.split()
                if len(p) < 8 or not p[0].startswith(("vmbr", "virbr", "br")) or p[2] != "00000000" or p[7] == "00000000":
                    continue
                addr, mask = (socket.inet_ntoa(struct.pack("<I", int(x, 16))) for x in (p[1], p[7]))
                net = ipaddress.IPv4Network(f"{addr}/{mask}")
                if net.prefixlen >= 24:
                    nets.append(net)
        except (OSError, ValueError):
            pass
        return nets

    def _poke(self) -> None:
        """Make the kernel resolve neighbours we have not talked to: one empty UDP datagram per bridge address."""
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.setblocking(False)
            for net in self.bridge_subnets():
                for host in net.hosts():
                    try:
                        s.sendto(b"", (str(host), 9))
                    except OSError:
                        pass

    # ---- services inside a VM ------------------------------------------
    def _get(self, scheme: str, ip: str, port: int, path: str) -> dict | None:
        """GET that follows redirects, but only to another path on the same address and port."""
        for _ in range(3):
            resp = self.scanner.http_get(scheme, ip, port, path, 2.0)
            if not resp or not 300 <= resp["status"] < 400:
                return resp
            target = next((v for k, v in resp["headers"].items() if k.lower() == "location"), "")
            u = urlsplit(urljoin(f"{scheme}://{ip}:{port}{path}", target))
            if u.scheme != scheme or u.hostname != ip or (u.port or {"http": 80, "https": 443}[scheme]) != port:
                return resp
            path = u.path or "/"
        return resp

    def _open(self, ip: str, port: int) -> bool:
        try:
            with socket.create_connection((ip, port), timeout=CONNECT_TIMEOUT):
                return True
        except OSError:
            return False

    def probe(self, ip: str) -> list[dict]:
        if self._sigs is None:
            self._sigs = load_signatures()
        ports = {p for s in self._sigs for p in s.get("ports") or []} | set(PROTOCOLS) | set(PLAIN_WEB)
        is_open = {p for p in sorted(ports) if self._open(ip, p)}
        found: list[dict] = []
        claimed: set[int] = set()
        for sig in self._sigs:                              # an application is named only if its HTTP answer matches
            h = sig.get("http") or {}
            if not (h.get("body_contains") or h.get("header_contains")):
                continue
            known = list(sig.get("ports") or [])
            if 80 in known:                                 # the same web UI is usually served over HTTPS too
                known.append(443)
            for port in known:
                if port not in is_open or port in claimed:
                    continue
                preferred = "https" if port in (443, 9443) else h.get("scheme", "http")
                for scheme in dict.fromkeys([preferred, "http", "https"]):
                    if _http_matches(sig, self._get(scheme, ip, port, h.get("path", "/"))):
                        ui = "/admin/" if sig["id"] == "pihole" else "/"
                        found.append({"name": sig["name"], "port": port, "web": scheme, "path": ui})
                        claimed.add(port)
                        break
        for port in sorted(is_open - claimed):
            web = PLAIN_WEB.get(port)
            name = PROTOCOLS.get(port) or (f"Web server :{port}" if web else f"Port {port}")
            found.append({"name": name, "port": port, "web": web, "path": "/"})
        return sorted(found, key=lambda s: s["port"])[:MAX_VM_SERVICES]

    def _services_for(self, vmid: str, ip: str) -> list[dict]:
        pending = self._pending.get(vmid)
        if pending and pending[1].done():
            del self._pending[vmid]
            try:
                self._services[vmid] = (self.now(), pending[0], pending[1].result())
            except Exception:  # noqa: BLE001  a broken probe must not stop VM reporting
                log.exception("service scan of VM %s failed", vmid)
        cached = self._services.get(vmid)
        fresh = cached and cached[1] == ip and self.now() - cached[0] < RESCAN_SECONDS
        if not fresh and vmid not in self._pending:
            self._pending[vmid] = (ip, self._pool.submit(self.probe, ip))
        return cached[2] if cached and cached[1] == ip else []

    # ---- entry point ----------------------------------------------------
    def collect(self) -> list[dict] | None:
        """Running VMs; [] on a Proxmox host with none running; None when this is not a VM host."""
        procs = self._processes()[:MAX_VMS]
        if not procs:
            return [] if os.path.isdir(self.pve_dir) else None
        arp = self.arp_table()
        unresolved = False
        out = []
        for pid, vm in procs:
            self._usage(pid, vm)
            static = self.static_ips.get(vm["vmid"])
            ips = [static] if static else list(dict.fromkeys(ip for mac in vm.pop("macs") for ip in arp.get(mac, [])))[:4]
            vm.pop("macs", None)
            unresolved = unresolved or not ips
            vm["ips"] = ips
            vm["services"] = self._services_for(vm["vmid"], ips[0]) if ips and self.scan_services else []
            out.append(vm)
        live = {v["vmid"] for v in out}
        for cache in (self._cpu, self._services, self._pending):
            for gone in [k for k in cache if k not in live]:
                del cache[gone]
        if unresolved and self.now() >= self._next_poke:
            self._next_poke = self.now() + ARP_POKE_SECONDS
            self._poke()                                   # answers show up in the table by the next cycle
        return sorted(out, key=lambda v: (len(v["vmid"]), v["vmid"]))
