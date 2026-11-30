#!/usr/bin/env python3
"""Publish one or more project pages to a local PhoneBox agent."""
import argparse
from concurrent.futures import FIRST_EXCEPTION, ThreadPoolExecutor, wait
from datetime import datetime, timezone
import http.client
import json
import random
from pathlib import Path
import sys
from threading import Event

import trackit
from work_api import read_source
from work_demo import example
from work_push import read_snapshot, send
from work_sources import project_summary

INTERVALS = {"trackit": 60, "itsaplan": 60, "cadence": 60, "invoice": 300, "aidev": 15}


def tiles(project, data, now, attention):
    if project == "trackit":
        return trackit.summary(data.get("records"), attention)
    return project_summary(project, data, now)


def run_reader(project, args, stop):
    interval = INTERVALS[project]
    failures = 0
    while not stop.is_set():
        now = datetime.now(timezone.utc)
        try:
            if args.demo:
                data, expires = example(project, now), now.timestamp() + interval * 3
            elif args.sources is not None:
                data = read_source(project, args.sources[project])
                expires = now.timestamp() + interval * 3
            else:
                data, expires = read_snapshot(args.snapshot_dir / (project + ".json"), interval * 3)
            send(project, tiles(project, data, now, args.attention), expires, args.port)
            print(f"{project}: published five tiles", flush=True)
            delay = interval
            failures = 0
            success = True
        except (ValueError, OverflowError, RecursionError, OSError, http.client.HTTPException) as error:
            print(f"{project}: {error}", file=sys.stderr, flush=True)
            failures = min(4, failures + 1)
            delay = interval * 2 ** (failures - 1) * random.uniform(1, 1.1)
            delay = max(delay, min(getattr(error, "retry_after", 0), 86400))
            success = False
        if not args.watch or stop.wait(delay):
            return success


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--demo", action="store_true", help="use fictional project data")
    source.add_argument("--snapshot-dir", type=Path, help="read <project>.json files from this directory")
    source.add_argument("--sources", type=Path, help="JSON config for upstream read endpoints")
    parser.add_argument("--project", choices=INTERVALS, action="append", help="select a project (repeatable, default all)")
    parser.add_argument("--port", type=int, default=8765, help="local PhoneBox agent port")
    parser.add_argument("--attention", action="append", help="Track-IT status to flag (repeatable, default In review)")
    parser.add_argument("--watch", action="store_true", help="refresh each page at its own interval")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    args.attention = {state.strip().casefold() for state in args.attention or ["In review"]}
    if args.sources is not None:
        try:
            with args.sources.open(encoding="utf-8") as source_file:
                args.sources = json.load(source_file)
            if not isinstance(args.sources, dict) or not args.sources or args.sources.keys() - INTERVALS.keys():
                parser.error("sources must contain one or more supported project keys")
            if args.project and set(args.project) - args.sources.keys():
                parser.error("no source configured for a selected project")
        except (ValueError, OSError) as error:
            parser.error(str(error))
    projects = list(dict.fromkeys(args.project or args.sources or INTERVALS))
    stop = Event()
    with ThreadPoolExecutor(max_workers=len(projects)) as pool:
        workers = [pool.submit(run_reader, project, args, stop) for project in projects]
        try:
            done, _ = wait(workers, return_when=FIRST_EXCEPTION)
            results = [job.result() for job in done]
            return 0 if all(results) else 1
        except KeyboardInterrupt:
            return 130
        finally:
            stop.set()


if __name__ == "__main__":
    sys.exit(main())
