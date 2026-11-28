"""Unit & integration smoke tests for services/docling/server.py (0 PBC units spent)."""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

import server
from server import DoclingHandler, ThreadingHTTPServer, extract_file, resolve_safe_path


class DoclingServerTests(unittest.TestCase):
    def test_csv_extraction_and_entities(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            p = root / "sample.csv"
            p.write_text(
                "Record,Supplier master data\n"
                "Number,supplier-00004\n"
                "\n"
                "Supplier ID,Name,Remittance account,Onboarded by\n"
                "supplier-00004,Dorway Bearings LLC,ACCT-924702131267,Zara K. Pemwood (p-00031)\n",
                encoding="utf-8",
            )
            res = extract_file(str(p), content_type="text/csv", allowed_root=root)
            self.assertEqual(res["engine"], "csv_native")
            self.assertEqual(res["tables_detected"], 1)
            self.assertEqual(res["metadata"]["Number"], "supplier-00004")
            self.assertEqual(res["person_ids"], ["p-00031"])
            self.assertEqual(res["account_ids"], ["ACCT-924702131267"])
            self.assertIn("| Supplier ID | Name |", res["markdown"])

    def test_html_extraction_lxml(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            p = root / "po.html"
            p.write_text(
                "<html><head><style>.x{color:red}</style></head>"
                "<body><svg><text>SVG</text></svg>"
                "<h1>Purchase Order</h1><p>Requested by Zara K. Pemwood (p-00031) for GJ-2025-0008743</p></body></html>",
                encoding="utf-8",
            )
            res = extract_file(str(p), content_type="text/html", mode="auto", allowed_root=root)
            self.assertEqual(res["engine"], "bs4_lxml")
            self.assertNotIn("color:red", res["text"])
            self.assertNotIn("SVG", res["text"])
            self.assertEqual(res["person_ids"], ["p-00031"])
            self.assertEqual(res["tx_ids"], ["GJ-2025-0008743"])

    def test_path_traversal_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaises(PermissionError):
                resolve_safe_path("../outside.pdf", allowed_root=root)

    def test_http_health_extract_and_traversal(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            sample = root / "entry.csv"
            sample.write_text("Record,Test\n\nPerson,Entry\np-00031,GJ-2025-0008743\n", encoding="utf-8")

            prev_root = server.ALLOWED_ROOT
            server.ALLOWED_ROOT = root
            httpd = ThreadingHTTPServer(("127.0.0.1", 0), DoclingHandler)
            port = httpd.server_address[1]
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/health") as resp:
                    health = json.loads(resp.read())
                self.assertTrue(health["ok"])

                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/extract",
                    data=json.dumps({"path": "entry.csv", "content_type": "text/csv"}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(req) as resp:
                    data = json.loads(resp.read())
                self.assertEqual(data["engine"], "csv_native")
                self.assertEqual(data["person_ids"], ["p-00031"])
                self.assertEqual(data["tx_ids"], ["GJ-2025-0008743"])

                bad_req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/extract",
                    data=json.dumps({"path": "../outside.csv"}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(bad_req)
                self.assertEqual(ctx.exception.code, 403)
            finally:
                httpd.shutdown()
                httpd.server_close()
                server.ALLOWED_ROOT = prev_root


if __name__ == "__main__":
    unittest.main()
