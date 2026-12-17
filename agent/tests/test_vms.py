import os
import tempfile
import unittest

from hcluster_agent.vms import VmCollector, parse_qemu

ARGV = ["/usr/bin/kvm", "-id", "100", "-name", "pihole2,debug-threads=on", "-smp", "2,sockets=1,cores=2,maxcpus=2",
        "-m", "2048", "-device", "virtio-net-pci,mac=BC:24:11:AA:BB:CC,netdev=net0"]


def write(root, rel, text):
    path = os.path.join(root, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as fh:
        fh.write(text)


class VmTests(unittest.TestCase):
    def test_parse(self):
        vm = parse_qemu(ARGV)
        self.assertEqual((vm["vmid"], vm["name"], vm["vcpus"]), ("100", "pihole2", 2))
        self.assertEqual(vm["mem_total_bytes"], 2048 * 1024**2)
        self.assertEqual(vm["macs"], ["bc:24:11:aa:bb:cc"])
        self.assertIsNone(parse_qemu(["/usr/sbin/sshd", "-D"]))

    def test_not_a_vm_host_reports_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIsNone(VmCollector(proc=d, pve_dir=d + "/none").collect())
            self.assertEqual(VmCollector(proc=d, pve_dir=d).collect(), [])

    def test_collect_matches_ip_by_mac(self):
        with tempfile.TemporaryDirectory() as d:
            write(d, "42/cmdline", "\0".join(ARGV) + "\0")
            write(d, "42/status", "VmRSS:\t1024 kB\n")
            write(d, "42/stat", "42 (kvm) S " + " ".join(["0"] * 30))
            write(d, "uptime", "100.0 100.0")
            write(d, "net/arp", "IP HW Flags MAC Mask Dev\n192.168.100.190 0x1 0x2 bc:24:11:aa:bb:cc * vmbr0\n")
            [vm] = VmCollector(scan_services=False, proc=d).collect()
            self.assertEqual(vm["ips"], ["192.168.100.190"])
            self.assertEqual(vm["mem_used_bytes"], 1024 * 1024)
            self.assertNotIn("macs", vm)

    def test_bridge_subnets(self):
        with tempfile.TemporaryDirectory() as d:
            write(d, "net/route", "Iface Dest Gw Flags Ref Use Metric Mask\n"
                  "vmbr0 0064A8C0 00000000 0001 0 0 0 00FFFFFF\n")
            self.assertEqual([str(n) for n in VmCollector(proc=d).bridge_subnets()], ["192.168.100.0/24"])

    def test_probe_names_apps_only_on_http_evidence(self):
        c = VmCollector()
        c._open = lambda ip, port: port in (22, 80, 8096)
        c.scanner.http_get = lambda scheme, ip, port, path, timeout=3.0: (
            {"status": 200, "headers": {}, "body": "Healthy"} if port == 8096 else None)
        self.assertEqual([(s["name"], s["web"]) for s in c.probe("10.0.0.5")],
                         [("SSH", None), ("Web server :80", "http"), ("Jellyfin", "http")])

    def test_probe_recognises_pihole_v6_behind_its_login_redirect(self):
        def get(scheme, ip, port, path, timeout=3.0):
            if path == "/admin/":
                return {"status": 302, "headers": {"Location": "/admin/login"}, "body": ""}
            if path == "/admin/login":
                return {"status": 200, "headers": {}, "body": "<title>Pi-hole pihole2</title>"}
            return {"status": 404, "headers": {}, "body": ""}
        c = VmCollector()
        c._open = lambda ip, port: port in (80, 443)
        c.scanner.http_get = get
        self.assertEqual([(s["name"], s["port"], s["web"], s["path"]) for s in c.probe("10.0.0.5")],
                         [("Pi-hole", 80, "http", "/admin/"), ("Pi-hole", 443, "https", "/admin/")])


if __name__ == "__main__":
    unittest.main()
