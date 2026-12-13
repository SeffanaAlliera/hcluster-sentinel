import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from hcluster_agent.power import PowerCollector  # noqa: E402


class PowerTests(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.t = 0.0
        self.p = PowerCollector(self.root, clock=lambda: self.t)

    def domain(self, node, name, energy, max_range=262_143_000_000):
        d = os.path.join(self.root, "class/powercap", node)
        os.makedirs(d, exist_ok=True)
        for f, v in (("name", name), ("energy_uj", energy), ("max_energy_range_uj", max_range)):
            with open(os.path.join(d, f), "w") as fh:
                fh.write(f"{v}\n")

    def test_no_rapl(self):
        self.assertEqual(self.p.collect(), {})
        self.assertEqual(self.p.unavailable, [])

    def test_package_and_dram_only(self):
        def put(pkg, dram, core):
            self.domain("intel-rapl:0", "package-0", pkg)
            self.domain("intel-rapl:0:0", "core", core)
            self.domain("intel-rapl:0:1", "dram", dram)
            self.domain("intel-rapl:1", "psys", core)
        put(0, 0, 0)
        self.assertEqual(self.p.collect(), {})            # first reading has nothing to compare with
        self.t = 60.0
        put(600_000_000, 120_000_000, 999_000_000)        # 600 J + 120 J in 60 s
        out = self.p.collect()
        self.assertEqual(out[("cpu_power_watts", "")], 12.0)
        self.assertAlmostEqual(out[("cpu_energy_wh", "")], 0.2, places=6)

    def test_wraparound(self):
        self.domain("intel-rapl:0", "package-0", 900_000_000, max_range=1_000_000_000)
        self.p.collect()
        self.t = 60.0
        self.domain("intel-rapl:0", "package-0", 500_000_000, max_range=1_000_000_000)
        self.assertEqual(self.p.collect()[("cpu_power_watts", "")], 10.0)

    def test_long_gap_is_dropped(self):
        self.domain("intel-rapl:0", "package-0", 0)
        self.p.collect()
        self.t = 5000.0
        self.domain("intel-rapl:0", "package-0", 1_000_000)
        self.assertEqual(self.p.collect(), {})

    def test_unreadable_counter_is_reported(self):
        self.domain("intel-rapl:0", "package-0", "not-readable")
        self.assertEqual(self.p.collect(), {})
        self.assertEqual(self.p.unavailable, ["cpu_power_watts"])


if __name__ == "__main__":
    unittest.main()
