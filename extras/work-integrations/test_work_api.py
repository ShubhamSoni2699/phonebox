from email.message import Message
import io
import json
import os
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from work_api import SourceHttpError, read_source


class Reply(io.BytesIO):
    def __init__(self, body, media="application/json", session=None):
        super().__init__(body if isinstance(body, bytes) else json.dumps(body).encode())
        self.headers = Message()
        self.headers["Content-Type"] = media
        if session:
            self.headers["Mcp-Session-Id"] = session


class SourceTransportTests(unittest.TestCase):
    @patch.dict(os.environ, {"CADENCE_TEST_READ": "example-read-token"})
    @patch("work_api.build_opener")
    def test_read_scoped_json_with_mapping_and_pagination(self, opener):
        config = {"url": "https://example.test/items?board=7", "tokenEnv": "CADENCE_TEST_READ",
                  "cursorParam": "cursor", "nextCursorPath": "next", "recordsPath": "page.items",
                  "fields": {"id": "key", "label": "display.name", "state": "phase"}, "states": {"Done": "completed"}}
        opener.return_value.open.side_effect = [
            Reply({"page": {"items": [{"key": 5, "display": {"name": "Brief"}, "phase": "Done"}]}, "next": "page & 2"}),
            Reply({"page": {"items": []}, "next": None})]
        data = read_source("itsaplan", config)
        self.assertEqual(data["records"][0]["id"], "5")
        self.assertEqual(data["records"][0]["state"], "completed")
        self.assertEqual(data["records"][0]["label"], "Brief")
        req = opener.return_value.open.call_args.args[0]
        self.assertEqual(req.get_header("Authorization"), "Bearer example-read-token")
        self.assertEqual(parse_qs(urlsplit(req.full_url).query), {"board": ["7"], "cursor": ["page & 2"]})

    @patch("work_api.build_opener")
    def test_incomplete_cursor_listing_fails_whole_read(self, opener):
        responses = [{"records": [], "next": "2"}, {"records": [], "next": "2"}]
        opener.return_value.open.side_effect = [Reply(value) for value in responses]
        with self.assertRaisesRegex(ValueError, "cursor"):
            read_source("aidev", {"url": "http://127.0.0.1/runs", "cursorParam": "page", "nextCursorPath": "next"})

    @patch("work_api.build_opener")
    def test_cadence_mcp_json_and_event_stream(self, opener):
        events = b'data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n'
        message = {"jsonrpc": "2.0", "id": 2, "result": {"structuredContent": {"records": [{"id": "event"}]}}}
        events += b"data: " + json.dumps(message).encode() + b"\n\n"
        opener.return_value.open.side_effect = [
            Reply({"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": "2025-06-18"}}, session="demo-session"),
            Reply(b""), Reply(events, "text/event-stream"), Reply(b"")]
        data = read_source("cadence", {"url": "https://example.test/mcp", "transport": "mcp",
                                       "tool": "installed_read_tool", "arguments": {"calendar": "mine"}})
        self.assertEqual(data["records"], [{"id": "event"}])
        calls = [c.args[0] for c in opener.return_value.open.call_args_list]
        self.assertEqual([c.method for c in calls], ["POST", "POST", "POST", "DELETE"])
        self.assertEqual(json.loads(calls[1].data)["method"], "notifications/initialized")
        self.assertEqual(json.loads(calls[2].data)["params"]["arguments"], {"calendar": "mine"})
        self.assertEqual(calls[2].get_header("Mcp-session-id"), "demo-session")

    def test_retry_after(self):
        self.assertEqual(SourceHttpError(429, "45").retry_after, 45)
        self.assertEqual(SourceHttpError(503, "invalid").retry_after, 0)
        self.assertEqual(SourceHttpError(401, "45").retry_after, 0)

    def test_invalid_url_and_absent_credential(self):
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            read_source("invoice", {"url": "http://example.test/private"})
        with patch.dict(os.environ, {}, clear=True), self.assertRaisesRegex(ValueError, "bearer"):
            read_source("invoice", {"url": "https://example.test/read", "tokenEnv": "MISSING_TOKEN"})
