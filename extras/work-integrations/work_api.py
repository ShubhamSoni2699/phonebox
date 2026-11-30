"""Read configured JSON endpoints and Cadence MCP tools from the desktop."""
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import ipaddress
import json
import os
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

MAX_BYTES = 4 * 1024 * 1024


class SourceHttpError(ValueError):
    def __init__(self, status, retry_after):
        super().__init__(f"source returned HTTP {status}")
        self.retry_after = 0
        if retry_after and status in (429, 503):
            try:
                self.retry_after = max(0, int(retry_after))
            except ValueError:
                try:
                    retry_at = parsedate_to_datetime(retry_after)
                    self.retry_after = max(0, (retry_at - datetime.now(timezone.utc)).total_seconds())
                except (ValueError, TypeError, OverflowError):
                    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def lookup(value, path):
    """An empty path selects the document itself."""
    if not isinstance(path, str):
        raise ValueError("field paths must be strings")
    for name in path.split(".") if path else ():
        if not isinstance(value, dict) or name not in value:
            raise KeyError(name)
        value = value[name]
    return value


def extract(value, path):
    try:
        return lookup(value, path)
    except KeyError:
        raise ValueError(f"response is missing the configured field {path}") from None


class Endpoint:
    def __init__(self, config):
        address = config.get("url")
        if not isinstance(address, str):
            raise ValueError("source needs a URL")
        self.url = urlsplit(address)
        if not self.url.hostname or self.url.username is not None or self.url.password is not None or self.url.fragment:
            raise ValueError("invalid source URL")
        try:
            local = ipaddress.ip_address(self.url.hostname).is_loopback
        except ValueError:
            local = self.url.hostname == "localhost"
        if self.url.scheme != "https" and not (self.url.scheme == "http" and local):
            raise ValueError("use HTTPS or loopback HTTP for the source URL")
        self.headers = {"Accept": "application/json"}
        if "tokenEnv" in config:
            name = config["tokenEnv"]
            if not isinstance(name, str) or not name or not os.environ.get(name):
                raise ValueError("source bearer environment variable is missing")
            token = os.environ[name]
            if not token.isascii() or not token.isprintable() or any(c.isspace() for c in token):
                raise ValueError("invalid source bearer token")
            self.headers["Authorization"] = "Bearer " + token
        self.opener = build_opener(NoRedirect())
        self.bytes_read = 0

    def request(self, method, payload=None, query=None, rpc_id=None):
        url = self.url
        if query:
            params = [(k, v) for k, v in parse_qsl(url.query, keep_blank_values=True) if k not in query]
            url = url._replace(query=urlencode(params + list(query.items())))
        body = None if payload is None else json.dumps(payload).encode()
        req = Request(urlunsplit(url), data=body, headers=self.headers, method=method)
        if body is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with self.opener.open(req, timeout=8) as response:
                headers = response.headers
                remaining = min(MAX_BYTES, 4 * MAX_BYTES - self.bytes_read)
                if headers.get_content_type() == "text/event-stream":
                    result, size = read_rpc_event(response, rpc_id, remaining)
                else:
                    raw = response.read(remaining + 1)
                    size = len(raw)
                    if size > remaining:
                        raise ValueError("source response too large")
                    result = json.loads(raw) if raw else None
                self.bytes_read += size
                return result, headers
        except HTTPError as error:
            error.close()
            raise SourceHttpError(error.code, error.headers.get("Retry-After")) from None
        except URLError:
            raise ValueError("source connection failed") from None


def read_rpc_event(stream, rpc_id, limit):
    size, lines = 0, []
    deadline = time.monotonic() + 8
    while size <= limit and time.monotonic() < deadline:
        line = stream.readline(limit + 1 - size)
        size += len(line)
        if size > limit:
            break
        if not line.strip() and lines:
            message = json.loads(b"\n".join(lines))
            if isinstance(message, dict) and message.get("id") == rpc_id:
                return message, size
            lines.clear()
        if not line:
            break
        if line.startswith(b"data:"):
            lines.append(line[5:].strip())
    raise ValueError("MCP stream ended without a matching response")


def rpc(endpoint, number, method, params):
    message, headers = endpoint.request("POST", {"jsonrpc": "2.0", "id": number, "method": method, "params": params},
                                        rpc_id=number)
    if not isinstance(message, dict) or message.get("id") != number or not isinstance(message.get("result"), dict):
        raise ValueError(f"MCP {method} failed")
    return message["result"], headers


def read_pages(config, fetch):
    records, seen = [], set()
    cursor = None
    param, next_path = config.get("cursorParam"), config.get("nextCursorPath")
    if any(v is not None and (not isinstance(v, str) or not v) for v in (param, next_path)):
        raise ValueError("pagination fields must be nonempty strings")
    if bool(param) != bool(next_path):
        raise ValueError("configure both cursorParam and nextCursorPath")
    fields = config.get("fields", {})
    states = config.get("states", {})
    if not isinstance(fields, dict) or not isinstance(states, dict):
        raise ValueError("fields and states must be mappings")
    for page in range(100):
        result = fetch({param: cursor} if cursor is not None else {}, page)
        source = extract(result, config.get("recordsPath", "records"))
        if not isinstance(source, list):
            raise ValueError("recordsPath must select an array")
        for row in source:
            if not isinstance(row, dict):
                raise ValueError("expected an object per source record")
            mapped = dict(row)
            for key, path in fields.items():
                try:
                    mapped[key] = lookup(row, path)
                except KeyError:
                    mapped.pop(key, None)  # conditional fields may be absent
            if type(mapped.get("id")) is int:
                mapped["id"] = str(mapped["id"])
            if states and "state" in mapped:
                mapped["state"] = states.get(str(mapped["state"]), mapped["state"])
            records.append(mapped)
        cursor = extract(result, next_path) if next_path else None
        if cursor is None or cursor == "":
            return {"records": records, "timezone": config.get("timezone", "UTC"), "weekStart": config.get("weekStart", 0)}
        if type(cursor) not in (str, int) or cursor in seen:
            raise ValueError("invalid or repeated source cursor")
        seen.add(cursor)
    raise ValueError("source pagination limit exceeded")


def read_source(project, config):
    if not isinstance(config, dict):
        raise ValueError("expected a source configuration object")
    endpoint = Endpoint(config)
    transport = config.get("transport", "json")
    if transport == "json":
        def fetch(query, page):
            return endpoint.request("GET", query=query)[0]
        return read_pages(config, fetch)
    if transport != "mcp" or project != "cadence":
        raise ValueError("unsupported source transport")
    tool = config.get("tool")
    arguments = config.get("arguments", {})
    if not isinstance(tool, str) or not tool or not isinstance(arguments, dict):
        raise ValueError("configure the Cadence read tool and its arguments")
    endpoint.headers["Accept"] = "application/json, text/event-stream"
    init, headers = rpc(endpoint, 1, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                                     "clientInfo": {"name": "phonebox-work", "version": "1"}})
    version = init.get("protocolVersion")
    if version not in ("2025-03-26", "2025-06-18"):
        raise ValueError("unsupported Cadence MCP protocol version")
    endpoint.headers["MCP-Protocol-Version"] = version
    session = headers.get("Mcp-Session-Id")
    if session:
        endpoint.headers["Mcp-Session-Id"] = session
    try:
        endpoint.request("POST", {"jsonrpc": "2.0", "method": "notifications/initialized"})

        def fetch(query, page):
            result, _ = rpc(endpoint, page + 2, "tools/call", {"name": tool, "arguments": {**arguments, **query}})
            if result.get("isError"):
                raise ValueError("Cadence read tool reported an error")
            if "structuredContent" in result:
                return result["structuredContent"]
            content = result.get("content")
            if isinstance(content, list) and len(content) == 1 and isinstance(content[0], dict) and content[0].get("type") == "text":
                text = content[0].get("text")
                if isinstance(text, str):
                    return json.loads(text)
            raise ValueError("expected a structured or JSON text result from the Cadence read tool")
        return read_pages(config, fetch)
    finally:
        if session:
            try:
                endpoint.request("DELETE")
            except (ValueError, OSError):
                pass  # session termination is optional on MCP servers
