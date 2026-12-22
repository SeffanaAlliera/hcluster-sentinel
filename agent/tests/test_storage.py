import json
import os
import sys
import tempfile
import unittest
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from hcluster_agent import smart, storage  # noqa: E402


def write(root, rel, text):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as fh:
        fh.write(text)


def fake_sys(root):
    """sda (SSD, root on LVM over sda3), sdb (HDD with sdb1), an empty card reader and a loop device."""
    for name, size, rot in (("sda", "500000000", "0"), ("sdb", "1000000000", "1"), ("sdc", "0", "1"), ("loop0", "100", "0")):
        write(root, f"devices/{name}/size", size)
        write(root, f"devices/{name}/queue/rotational", rot)
        write(root, f"devices/{name}/device/model", f"MODEL  {name}\n")
        os.makedirs(os.path.join(root, "block"), exist_ok=True)
        os.symlink(os.path.join(root, "devices", name), os.path.join(root, "block", name))
    write(root, "devices/sda/sda3/partition", "3")
    write(root, "devices/sdb/sdb1/partition", "1")
    os.makedirs(os.path.join(root, "devices/dm-1/slaves"))
    os.symlink(os.path.join(root, "devices/sda/sda3"), os.path.join(root, "devices/dm-1/slaves/sda3"))
    os.makedirs(os.path.join(root, "dev/block"))
    os.symlink(os.path.join(root, "devices/dm-1"), os.path.join(root, "dev/block/252:1"))
    os.symlink(os.path.join(root, "devices/sdb/sdb1"), os.path.join(root, "dev/block/8:17"))


class StorageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        self.sys = os.path.join(self.root, "sys")
        fake_sys(self.sys)
        write(self.root, "proc/self/mountinfo",
              "30 1 252:1 / / rw shared:1 - ext4 /dev/mapper/pve-root rw\n"
              "31 30 8:17 / /data rw - ext4 /dev/sdb1 rw\n")
        self.proc = os.path.join(self.root, "proc")

    def tearDown(self):
        self.tmp.cleanup()

    def test_lists_real_disks_and_maps_mounts_through_lvm_and_partitions(self):
        got = storage.collect_storage(["/", "/data"], self.sys, self.proc, os.path.join(self.root, "missing.json"))
        self.assertEqual(got["smart_status"], "not_running")
        self.assertEqual([(d["name"], d["type"], d["model"], d["mounts"]) for d in got["drives"]],
                         [("sda", "ssd", "MODEL sda", ["/"]), ("sdb", "hdd", "MODEL sdb", ["/data"])])
        self.assertEqual(got["drives"][0]["size_bytes"], 500000000 * 512)

    def test_parses_ata_and_nvme(self):
        ata = {"smart_status": {"passed": True}, "temperature": {"current": 38}, "power_on_time": {"hours": 900},
               "ata_smart_attributes": {"table": [{"id": 5, "value": 100, "raw": {"value": 4}}, {"id": 231, "value": 91, "raw": {"value": 0}}]}}
        self.assertEqual(smart.parse_smart(ata, True),
                         {"passed": True, "temperature_c": 38, "power_on_hours": 900, "reallocated_sectors": 4, "wear_percent": 9})
        self.assertNotIn("wear_percent", smart.parse_smart(ata, False))
        nvme = {"nvme_smart_health_information_log": {"percentage_used": 3, "media_errors": 0, "critical_warning": 0}}
        self.assertEqual(smart.parse_smart(nvme, True), {"wear_percent": 3, "media_errors": 0, "critical_warning": 0})

    def test_sleeping_disk_keeps_last_reading_and_is_never_woken(self):
        calls = []

        def run(cmd, **_):
            calls.append(cmd)
            if cmd[0] == "lvs":
                return SimpleNamespace(stdout=json.dumps({"report": [{"lv": [
                    {"vg_name": "pve", "lv_name": "data", "lv_attr": "twi-aotz--", "lv_size": "1000", "data_percent": "25.00"},
                    {"vg_name": "pve", "lv_name": "root", "lv_attr": "-wi-ao----", "lv_size": "500", "data_percent": ""}]}]}))
            return SimpleNamespace(stdout=json.dumps({"smartctl": {"messages": [{"string": "Device is in STANDBY mode, exit(2)"}]}}))

        previous = {"drives": {"sdb": {"passed": True, "smart": "ok", "read_at": 5}}}
        got = smart.collect(previous, self.sys, run, lambda n: n)
        self.assertEqual(got["drives"]["sdb"], {"passed": True, "smart": "standby", "read_at": 5})
        self.assertEqual(got["pools"], [{"name": "pve/data", "total_bytes": 1000, "used_percent": 25.0}])
        self.assertTrue(all("standby" in c for c in calls if c[0] == "smartctl"))

    def test_without_smartctl(self):
        got = smart.collect({}, self.sys, which=lambda n: None)
        self.assertEqual(got, {"smartctl": False, "drives": {}, "pools": []})


if __name__ == "__main__":
    unittest.main()
