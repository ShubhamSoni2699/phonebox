from argparse import Namespace
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import trackit


class TrackItTests(unittest.TestCase):
    def test_demo_matches_page_contract(self):
        page_file = Path(__file__).resolve().parents[2] / "docs/work-integrations-pages.json"
        page = next(p for p in json.loads(page_file.read_text(encoding="utf-8"))["pages"] if p["title"] == "Track-IT")
        values = trackit.summary(trackit.demo_records(), {"in review"})
        keys = {w["options"]["key"] for w in page["widgets"] if w["type"] == "push"}
        self.assertEqual(keys, {"work.trackit." + name for name in values})
        self.assertEqual(values["tracked"]["value"], 24)
        self.assertEqual(values["attention"]["value"], 3)
        self.assertEqual(values["latest"]["sub"], "In review")
        self.assertEqual(values["recent"]["items"][0], {"label": "Item 1042", "value": "09:42"})

    def test_counts_include_overflow_and_time_order_uses_offsets(self):
        records = [
            {"id": str(i), "label": str(i), "status": status, "updatedAt": timestamp}
            for i, (status, timestamp) in enumerate([
                ("A", "2026-11-30T08:01:00Z"), ("B", "2026-11-30T08:01:00Z"),
                ("C", "2026-11-30T09:00:00+01:00"), ("D", "2026-11-30T07:59:00Z"),
            ])
        ]
        result = trackit.summary(records, {"d"})
        self.assertEqual(result["latest"]["value"], "1")
        self.assertEqual([i["value"] for i in result["states"]["items"]], [1, 1, 2])
        self.assertEqual(result["attention"]["value"], 1)
        self.assertEqual(trackit.summary([], set())["tracked"]["value"], 0)

    def test_publish_retries_a_complete_page_after_partial_failure(self):
        args = Namespace(demo=True, attention={"in review"}, port=18765)
        with patch.object(trackit.http.client, "HTTPConnection") as connect:
            connection = connect.return_value
            response = connection.getresponse.return_value
            response.status = 200
            connection.getresponse.side_effect = [response, OSError("offline")]
            with self.assertRaises(OSError):
                trackit.publish(args)
            self.assertEqual(connection.close.call_count, 2)
            connection.reset_mock()
            connection.getresponse.side_effect = None
            trackit.publish(args)
            calls = connection.request.call_args_list
            self.assertEqual(len(calls), 5)
            for call, name in zip(calls, ("tracked", "attention", "latest", "states", "recent")):
                method, path, body, headers = call.args
                self.assertEqual((method, path), ("POST", "/api/push/work.trackit." + name))
                self.assertEqual(headers["Content-Type"], "application/json")
                self.assertTrue(0 < json.loads(body)["ttl"] <= 180)

    def test_invalid_or_stale_export_never_posts(self):
        record = trackit.demo_records()[0]
        with tempfile.TemporaryDirectory() as directory:
            snapshot = Path(directory) / "snapshot.json"
            args = Namespace(snapshot=snapshot, demo=False, attention=set(), port=8765)
            with patch.object(trackit.http.client, "HTTPConnection") as connect:
                for records in ([record, record], [record, {}], [dict(record, updatedAt="2026-11-30")], None):
                    snapshot.write_text(json.dumps({"records": records}), encoding="utf-8")
                    with self.assertRaises(ValueError):
                        trackit.publish(args)
                snapshot.write_text('{"records":[]}', encoding="utf-8")
                os.utime(snapshot, (1, 1))
                with self.assertRaisesRegex(ValueError, "expired"):
                    trackit.publish(args)
                connect.assert_not_called()


if __name__ == "__main__":
    unittest.main()
