from argparse import Namespace
from datetime import datetime, timezone
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import patch

import work
from work_sources import project_summary


NOW = datetime(2026, 11, 30, 6, 30, tzinfo=timezone.utc)
LAYOUT = Path(__file__).resolve().parents[2] / "docs/work-integrations-pages.json"


class WorkPagesTests(unittest.TestCase):
    def test_preview_matches_all_widgets_in_both_orientations(self):
        pages = json.loads(LAYOUT.read_text(encoding="utf-8"))["pages"]
        self.assertEqual(len(pages), 5)
        found = set()
        for page in pages:
            widgets = page["widgets"]
            keys = {w["options"]["key"] for w in widgets if w["type"] == "push"}
            project = next(iter(keys)).split(".")[1]
            found.add(project)
            values = work.tiles(project, work.example(project, NOW), NOW, {"in review"})
            self.assertEqual(keys, {f"work.{project}.{k}" for k in values})
            self.assertEqual(len(keys), 5)
            self.assertIs(page["upright"], True)
            for upright, cols, rows in [(False, 12, 6), (True, 6, 12)]:
                cells = set()
                for widget in widgets:
                    box = widget["upright"] if upright else widget
                    for y in range(box["y"], box["y"] + box["h"]):
                        for x in range(box["x"], box["x"] + box["w"]):
                            self.assertTrue(0 <= x < cols and 0 <= y < rows)
                            self.assertNotIn((x, y), cells)
                            cells.add((x, y))
        self.assertEqual(found, set(work.INTERVALS))

    def test_plan_uses_local_date_week_boundary_and_deadline_order(self):
        records = [
            {"id": "a", "label": "All day", "state": "open", "due": "2026-11-29"},
            {"id": "b", "label": "Timed", "state": "open", "due": "2026-11-30T05:00:00Z"},
            {"id": "c", "label": "Earlier", "state": "open", "due": "2026-11-28"},
            {"id": "d", "label": "Tomorrow", "state": "open", "due": "2026-11-30"},
            {"id": "e", "label": "Complete", "state": "completed", "completedAt": "2026-11-29T12:00:00Z"},
            {"id": "f", "label": "Prior week", "state": "completed", "completedAt": "2026-11-28T22:00:00Z"},
        ]
        result = project_summary("itsaplan", {"timezone": "America/Los_Angeles", "weekStart": 6, "records": records}, NOW)
        self.assertEqual([result[k]["value"] for k in ("due", "overdue", "completed")], [2, 1, 1])
        self.assertEqual([r["label"] for r in result["today"]["items"]], ["Timed", "All day"])
        self.assertEqual(result["upcoming"]["items"][0]["label"], "Tomorrow")

    def test_cadence_orders_repeated_dst_hour_and_respects_seven_local_days(self):
        now = datetime(2026, 11, 1, 5, 40, tzinfo=timezone.utc)
        times = ["2026-11-01T01:55:00-04:00", "2026-11-01T01:30:00-05:00", "2026-11-01T01:20:00-04:00",
                 "2026-11-07T23:59:00-05:00", "2026-11-08T00:00:00-05:00"]
        records = [{"id": str(i), "label": str(i), "startsAt": t} for i, t in enumerate(times)]
        result = project_summary("cadence", {"timezone": "America/New_York", "records": records}, now)
        self.assertEqual(result["next"]["value"], "0")
        self.assertEqual(result["today"]["value"], 2)
        self.assertEqual(result["week"]["value"], 3)
        self.assertEqual([r["label"] for r in result["later"]["items"]], ["3", "4"])

    def test_invoice_partial_and_unpaid_overlap_and_lists_are_capped(self):
        records = work.example("invoice", NOW)["records"]
        records += [{"state": state, "id": state} for state in ("void", "draft", "paid")]
        records.append({"id": "settled", "state": "issued", "paid": "0.01", "balance": "0.00"})
        result = project_summary("invoice", {"records": records}, NOW)
        self.assertEqual([result[k]["value"] for k in ("open", "overdue", "partial")], [4, 2, 1])
        self.assertEqual(result["oldest"]["items"][0]["value"], "12d overdue")
        self.assertEqual(result["upcoming"]["items"][0]["label"], "INV-2083")
        for bad in ("NaN", "Infinity", "-1", None):
            records[0]["balance"] = bad
            with self.assertRaises(ValueError):
                project_summary("invoice", {"records": records}, NOW)

    def test_dev_orders_waiting_and_finished_and_counts_full_queue(self):
        records = work.example("aidev", NOW)["records"]
        for i in range(4):
            records.append({"id": f"wait{i}", "label": f"Run {i}", "state": "waiting",
                            "stateSince": f"2026-11-29T12:0{i}:00Z"})
        result = project_summary("aidev", {"records": records}, NOW)
        self.assertEqual([result[k]["value"] for k in ("running", "queued", "waiting")], [2, 1, 5])
        self.assertEqual([r["label"] for r in result["attention"]["items"]], ["Run 0", "Run 1", "Run 2"])
        self.assertEqual([r["value"] for r in result["finished"]["items"]], ["Succeeded", "Failed"])

    def test_empty_and_invalid_snapshots(self):
        for project in work.INTERVALS:
            with self.subTest(project=project):
                values = work.tiles(project, {"records": []}, NOW, set())
                self.assertEqual(len(values), 5)
                lists = [v["items"] for v in values.values() if "items" in v]
                self.assertEqual(len(lists), 2)
                self.assertTrue(all(len(items) == 1 and isinstance(items[0], str) for items in lists))
                data = work.example(project, NOW)
                data["records"].append(data["records"][0])
                with self.assertRaises(ValueError):
                    work.tiles(project, data, NOW, set())

    def test_one_failed_source_allows_other_sources_to_publish(self):
        with TemporaryDirectory() as folder:
            directory = Path(folder)
            for project in work.INTERVALS:
                data = {"records": [{}]} if project == "invoice" else work.example(project, NOW)
                (directory / (project + ".json")).write_text(json.dumps(data), encoding="utf-8")
            args = Namespace(sources=None, snapshot_dir=directory, demo=False, attention={"in review"}, port=8765, watch=False)
            with patch("work.send") as send:
                for project in work.INTERVALS:
                    self.assertEqual(work.run_reader(project, args, Event()), project != "invoice")
                self.assertEqual({c.args[0] for c in send.call_args_list}, set(work.INTERVALS) - {"invoice"})
