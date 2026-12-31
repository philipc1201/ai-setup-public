import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


CATALOG = Path(__file__).resolve().parents[1] / "catalog-local"


def invoke(script, *args, data=b""):
    return subprocess.run([sys.executable, "-B", CATALOG / script, *args],
                          input=data, capture_output=True, timeout=10)


@unittest.skipUnless(sys.version_info >= (3, 11), "delivery helper needs 3.11")
class DeliveryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.a, self.b = [Path(temp.name).resolve() / name for name in ("ref", "copy")]
        for root in (self.a, self.b):
            root.mkdir()
            (root / "圖").mkdir()

    def check(self, code, *args):
        result = invoke("release-audit/scripts/compare_delivery.py", *(args or (self.a, self.b)))
        self.assertEqual(result.returncode, code, result)
        return result.stdout

    def test_bytes_names_and_hidden(self):
        self.check(2)
        for root in self.a, self.b:
            (root / "圖/1").write_bytes(b"AB")
            (root / "2").write_bytes(b"C")
        self.check(0)
        (self.b / "圖/1").write_bytes(b"AC")
        (self.b / "2").rename(self.b / ".extra")
        report = self.check(1)
        for label in (b"changed", b"missing", b"extra"):
            self.assertIn(label, report)
        self.assertEqual((self.b / "圖/1").read_bytes(), b"AC")

    def test_same_nested_and_links(self):
        (self.a / "1").write_bytes(b"x")
        self.check(2, self.a, self.a)
        self.check(2, self.a, self.a / "圖")
        self.check(2, self.a, self.b / "..")
        try:
            (self.b / "link").symlink_to(self.a / "1")
        except OSError as error:
            self.skipTest(str(error))
        self.check(2)

    @unittest.skipUnless(hasattr(os, "mkfifo"), "requires FIFO support")
    def test_special_file(self):
        (self.a / "1").write_bytes(b"x")
        os.mkfifo(self.b / "1")
        self.check(2)


if __name__ == "__main__":
    unittest.main()
