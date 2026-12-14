"""Offline source checks, not model training or full service integration."""
import ast
import hashlib
import json
from html.parser import HTMLParser
from urllib.parse import urlsplit
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
SERVICES = ("deid", "fraud-graph", "mta-scan", "smt-verify")


class HeadMetadata(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.icons = []
        self.touch_icons = []
        self.images = []
        self.meta = {}
        self.feed(html)

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "link" and "icon" in attrs.get("rel", "").split():
            self.icons.append(attrs.get("href"))
        if tag == "link" and "apple-touch-icon" in attrs.get("rel", "").split():
            self.touch_icons.append(attrs.get("href"))
        if tag == "img":
            self.images.append(attrs.get("src"))
        if tag == "meta":
            key = attrs.get("property") or attrs.get("name")
            if key:
                self.meta[key] = attrs.get("content", "")


class SourceChecks(unittest.TestCase):
    def test_demo_brand_assets_resolve_to_published_originals(self):
        for asset in ("favicon.ico", "apple-touch-icon.png", "assets/personal-logo.png"):
            self.assertTrue((ROOT.parent / "public" / asset).is_file())
        for service in SERVICES:
            with self.subTest(service=service):
                head = HeadMetadata((ROOT / service / "static/index.html").read_text())
                self.assertEqual(head.icons, ["/favicon.ico?v=658c0aee6f5f"])
                self.assertEqual(head.touch_icons, ["/apple-touch-icon.png?v=17f05e49a500"])
                self.assertIn("/assets/personal-logo.png?v=1537a439d4da", head.images)

    def test_local_social_images_exist_and_mta_shares_the_map(self):
        for service in SERVICES:
            head = HeadMetadata((ROOT / service / "static/index.html").read_text())
            for key in ("og:image", "twitter:image"):
                if key not in head.meta:
                    continue
                url = urlsplit(head.meta[key])
                if url.netloc in ("", "stelioszach.com"):
                    with self.subTest(service=service, metadata=key):
                        self.assertTrue((ROOT.parent / "public" / url.path.lstrip("/")).is_file())
        mta = HeadMetadata((ROOT / "mta-scan/static/index.html").read_text()).meta
        self.assertEqual(mta["twitter:card"], "summary_large_image")
        self.assertEqual(mta["og:image"], "https://stelioszach.com/assets/mta-explorer-20261213.jpg")
        self.assertEqual(mta["og:image:type"], "image/jpeg")
        self.assertEqual((mta["og:image:width"], mta["og:image:height"]), ("1280", "880"))
        for suffix in ("image", "image:alt", "title", "description"):
            self.assertTrue(mta["og:" + suffix])
            self.assertEqual(mta["twitter:" + suffix], mta["og:" + suffix])
        self.assertEqual(mta["description"], mta["og:description"])
        self.assertIn("23 New York transit lines", mta["description"])
        self.assertIn("ten forecasting methods on 214 platforms across four lines", mta["description"])

    def test_runtime_python_parses(self):
        count = 0
        for service in (*SERVICES, "service-tests"):
            for path in (ROOT / service).rglob("*.py"):
                if any(part.startswith(".") or part == "__pycache__" for part in path.relative_to(ROOT).parts):
                    continue
                with self.subTest(file=str(path.relative_to(ROOT))):
                    ast.parse(path.read_text(encoding="utf-8"), filename=path.name)
                    count += 1
        self.assertGreater(count, 20)

    def test_published_json_is_parseable(self):
        count = 0
        for service in SERVICES:
            for folder in [ROOT / service / "data", ROOT / service / "static" / "data"]:
                if not folder.exists():
                    continue
                for path in folder.rglob("*.json"):
                    with self.subTest(file=str(path.relative_to(ROOT))):
                        json.loads(path.read_text(encoding="utf-8"))
                        count += 1
        self.assertGreater(count, 5)

    def test_bundled_synthetic_checkpoint_matches_reviewed_bytes(self):
        model = (ROOT / "fraud-graph/artifacts/models/edge_model.pt").read_bytes()
        self.assertEqual(len(model), 9209)
        self.assertEqual(hashlib.sha256(model).hexdigest(), "68ddc82c4d19741e2d617b570daab0254dd2a9de612ace9a3ba85cc39b817023")


if __name__ == "__main__":
    unittest.main()
