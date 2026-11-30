#!/usr/bin/env python3
"""Publish a Track-IT collection snapshot to the local PhoneBox agent."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import http.client
import json
import math
import os
from pathlib import Path
import sys
import time

TTL = 180
INTERVAL = 60


def demo_records():
    """The example collection used in the Track-IT mockup, in desktop local time."""
    day = datetime.now().astimezone().replace(second=0, microsecond=0)
    records = []
    for index in range(24):
        status = "In progress" if index < 15 else "In review" if index < 18 else "Closed"
        number = 1025 + index
        hour, minute = {1042: (9, 42), 1037: (9, 28), 1040: (9, 10)}.get(number, (8, index))
        records.append({"id": str(number), "label": f"Item {number}", "status": status,
                        "updatedAt": day.replace(hour=hour, minute=minute).isoformat()})
    return records


def summary(records, attention):
    if not isinstance(records, list):
        raise ValueError("expected a records array")
    states = Counter()
    changes = []
    seen = set()
    fields = ("id", "label", "status", "updatedAt")
    for index, record in enumerate(records):
        if not isinstance(record, dict) or not all(isinstance(record.get(k), str) and record[k].strip() for k in fields):
            raise ValueError(f"record {index + 1} needs string id, label, status and updatedAt")
        record_id = record["id"].strip()
        if record_id in seen:
            raise ValueError(f"duplicate ID at record {index + 1}")
        seen.add(record_id)
        try:
            stamp = datetime.fromisoformat(record["updatedAt"].replace("Z", "+00:00"))
            if stamp.tzinfo is None:
                raise ValueError
            updated = stamp.astimezone(timezone.utc)
        except (ValueError, OverflowError):
            raise ValueError(f"record {index + 1} needs an updatedAt timestamp with timezone") from None
        status = record["status"].strip()
        states[status] += 1
        changes.append((updated, record_id, record["label"].strip()[:80], status[:80]))

    # Sort by the source timestamp and use the stable ID to break ties.
    changes.sort(reverse=True)
    counts = sorted(states.items(), key=lambda item: (-item[1], item[0]))
    if len(counts) > 3:
        counts = counts[:2] + [("Other statuses", sum(count for _, count in counts[2:]))]
    needs_attention = sum(n for state, n in states.items() if state.casefold() in attention)
    recent = [{"label": label, "value": stamp.astimezone().strftime("%H:%M")}
              for stamp, _, label, _ in changes[:3]]
    return {
        "tracked": {"value": len(records), "icon": "📦"},
        "attention": {"value": needs_attention, "level": "warn" if needs_attention else "ok", "icon": "⚠️"},
        "latest": {"value": changes[0][2], "sub": changes[0][3], "icon": "◷"} if changes else {"value": "No items"},
        "states": {"items": [{"label": state[:80], "value": count} for state, count in counts] or ["No items"]},
        "recent": {"items": recent or ["No changes"]},
    }


def publish(args):
    if args.demo:
        records = demo_records()
        expires = time.time() + TTL
    else:
        with args.snapshot.open(encoding="utf-8") as source:
            expires = min(time.time(), os.fstat(source.fileno()).st_mtime) + TTL
            data = json.load(source)
        if not isinstance(data, dict):
            raise ValueError("expected an object containing records")
        records = data.get("records")

    values = summary(records, args.attention)
    for key, value in values.items():
        ttl = math.floor(expires - time.time())
        if ttl < 1:
            raise ValueError("snapshot expired; refresh the export")
        path = f"/api/push/work.trackit.{key}"
        conn = http.client.HTTPConnection("127.0.0.1", args.port, timeout=3)
        try:
            conn.request("POST", path, json.dumps({**value, "ttl": ttl}).encode(), {"Content-Type": "application/json"})
            response = conn.getresponse()
            response.read()
            if not 200 <= response.status < 300:
                raise ValueError(f"PhoneBox rejected {key} (HTTP {response.status})")
        finally:
            conn.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--snapshot", type=Path, help="JSON export for one collection")
    source.add_argument("--demo", action="store_true", help="use the mockup's fictional collection")
    parser.add_argument("--attention", action="append", metavar="STATUS", help="flag this status (repeatable, default: In review)")
    parser.add_argument("--port", type=int, default=8765, help="local PhoneBox port (default: 8765)")
    parser.add_argument("--watch", action="store_true", help="repeat every 60 seconds")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    args.attention = {status.strip().casefold() for status in args.attention or ["In review"]}
    while True:
        try:
            publish(args)
        except (OSError, ValueError, http.client.HTTPException) as error:
            print(f"Track-IT: {error}", file=sys.stderr, flush=True)
            if not args.watch:
                return 1
        else:
            print("Published all five Track-IT tiles.", flush=True)
        if not args.watch:
            return 0
        time.sleep(INTERVAL)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
