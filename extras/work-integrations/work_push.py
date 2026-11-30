"""Snapshot freshness and local PhoneBox webhook delivery for the work pages."""
import http.client
import json
import math
import os
import time


def read_snapshot(path, max_age):
    with path.open(encoding="utf-8") as source:
        expires = os.fstat(source.fileno()).st_mtime + max_age
        now = time.time()
        if expires <= now:
            raise ValueError("snapshot expired; refresh the export")
        data = json.load(source)
    if not isinstance(data, dict):
        raise ValueError("expected a JSON snapshot object")
    return data, min(expires, now + max_age)


def send(project, values, expires, port):
    for key, value in values.items():
        ttl = math.floor(expires - time.time())
        if ttl < 1:
            raise ValueError("snapshot expired; refresh the export")
        path = f"/api/push/work.{project}.{key}"
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            conn.request("POST", path, json.dumps({**value, "ttl": ttl}).encode(), {"Content-Type": "application/json"})
            response = conn.getresponse()
            response.read()
            if not 200 <= response.status < 300:
                raise ValueError(f"PhoneBox rejected {key} (HTTP {response.status})")
        finally:
            conn.close()
