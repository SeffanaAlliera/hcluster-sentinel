"""CPU power from the Intel/AMD RAPL energy counters in /sys/class/powercap.

This is the CPU package (plus DRAM where the chip reports it), NOT what the machine draws from the wall:
drives, board, NIC and power-supply losses are not included.

The kernel exposes a running energy total in microjoules. Power is the difference between two readings divided
by the time between them, so the first cycle after a start reports nothing. energy_uj is root-only by default;
the systemd unit grants the agent's group read access to it (see hcluster-agent.service).
"""
from __future__ import annotations

import glob
import os
import time
from typing import Callable

# Longer than this between two readings (suspend, stalled agent) and the interval is dropped: the counter may
# have wrapped more than once, so the energy used cannot be known.
MAX_INTERVAL_SECONDS = 900.0
MAX_PLAUSIBLE_WATTS = 1000.0


def _read(path: str) -> str:
    with open(path, encoding="ascii") as f:
        return f.read().strip()


class PowerCollector:
    def __init__(self, sys_root: str = "/sys", clock: Callable[[], float] = time.monotonic):
        self.sys_root = sys_root
        self.clock = clock
        self.unavailable: list[str] = []
        self._last: dict[str, tuple[int, float]] = {}

    def _domains(self) -> list[str]:
        """package-* and dram only: core/uncore are already inside the package, psys overlaps it."""
        out = []
        for d in sorted(glob.glob(os.path.join(self.sys_root, "class/powercap/intel-rapl:*"))):
            try:
                name = _read(f"{d}/name")
            except (OSError, ValueError):
                continue
            if name.startswith("package-") or name == "dram":
                out.append(d)
        return out

    def collect(self) -> dict[tuple[str, str], float]:
        self.unavailable = []
        domains = self._domains()
        if not domains:
            return {}                                  # no RAPL (VM, ARM board): nothing to report
        joules, seconds, watts, complete = 0.0, 0.0, 0.0, True
        for d in domains:
            try:
                energy, now = int(_read(f"{d}/energy_uj")), self.clock()
            except (OSError, ValueError):
                self._last.pop(d, None)
                self.unavailable = ["cpu_power_watts"]  # the counter exists but cannot be read
                complete = False
                continue
            prev = self._last.get(d)
            self._last[d] = (energy, now)
            if prev is None or not 0 < now - prev[1] <= MAX_INTERVAL_SECONDS:
                complete = False
                continue
            delta = energy - prev[0]
            if delta < 0:                              # counter wrapped around
                try:
                    delta += int(_read(f"{d}/max_energy_range_uj"))
                except (OSError, ValueError):
                    delta = -1
            dt = now - prev[1]
            if delta < 0 or delta / 1e6 / dt > MAX_PLAUSIBLE_WATTS:
                complete = False
                continue
            joules += delta / 1e6
            watts += delta / 1e6 / dt
            seconds = max(seconds, dt)
        if not complete or seconds <= 0:
            return {}                                  # never report a partial total
        return {("cpu_power_watts", ""): round(watts, 2), ("cpu_energy_wh", ""): round(joules / 3600.0, 6)}
