"""Project dated, scoped export records into PhoneBox push-widget payloads."""
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def field(record, key):
    value = record.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"expected a nonempty string for {key}")
    return value.strip()


def state_of(record, allowed):
    state = field(record, "state")
    if state not in allowed:
        raise ValueError("unrecognized state")
    return state


def instant(value):
    if not isinstance(value, str):
        raise ValueError("expected a timestamp")
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if stamp.tzinfo is not None:
            return stamp.astimezone(timezone.utc)
    except (ValueError, OverflowError):
        pass
    raise ValueError("expected an ISO timestamp with UTC offset")


def day_of(value):
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError("expected a YYYY-MM-DD date")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValueError("invalid calendar date") from None


def rows(entries, empty):
    return {"items": [{"label": label[:80], "value": value} for label, value in entries[:3]] or [empty]}


def count(n, warning=False):
    result = {"value": n}
    if n and warning:
        result["level"] = "warn"
    return result


def itsaplan(records, now, data):
    today = now.date()
    week_start = data.get("weekStart", 0)
    if type(week_start) is not int or not 0 <= week_start <= 6:
        raise ValueError("weekStart must be 0 (Monday) through 6 (Sunday)")
    start = today - timedelta(days=(today.weekday() - week_start) % 7)
    overdue = completed = 0
    tasks = []
    for task in records:
        state = state_of(task, ("open", "completed", "cancelled"))
        label = field(task, "label")
        if state == "completed":
            stamp = instant(task.get("completedAt"))
            if start <= stamp.astimezone(now.tzinfo).date() and stamp <= now.astimezone(timezone.utc):
                completed += 1
        if state != "open":
            continue
        due = task.get("due")
        if due is None:
            continue
        if isinstance(due, str) and len(due) == 10:
            day, clock, order = day_of(due), "Any time", float("inf")
        else:
            local = instant(due).astimezone(now.tzinfo)
            day, clock, order = local.date(), local.strftime("%H:%M"), local.timestamp()
        if day < today:
            overdue += 1
        else:
            tasks.append((day, order, task["id"], label, clock))
    tasks.sort()
    current = [(label, clock) for day, _, _, label, clock in tasks if day == today]
    upcoming = [(label, day.strftime("%d %b")) for day, _, _, label, _ in tasks if day > today]
    return {"due": count(len(current)), "overdue": count(overdue, True), "completed": count(completed),
            "today": rows(current, "Nothing due today"), "upcoming": rows(upcoming, "No upcoming deadlines")}


def cadence(records, now, data):
    events = []
    for event in records:
        stamp = instant(event.get("startsAt"))
        label = field(event, "label")
        if stamp >= now.astimezone(timezone.utc):
            events.append((stamp, event["id"], label))
    events.sort()
    today, later = [], []
    week = 0
    for stamp, _, label in events:
        local = stamp.astimezone(now.tzinfo)
        days = (local.date() - now.date()).days
        week += days < 7
        if days == 0:
            today.append((label, local.strftime("%H:%M")))
        else:
            later.append((label, local.strftime("%d %b · %H:%M")))
    next_up = {"value": "No upcoming events"}
    if events:
        stamp, _, label = events[0]
        next_up = {"value": label[:80], "sub": stamp.astimezone(now.tzinfo).strftime("%d %b · %H:%M")}
    return {"next": next_up, "today": count(len(today)), "week": count(week),
            "agenda": rows(today, "Clear for today"), "later": rows(later, "No later entries")}


def amount(record, key):
    value = record.get(key)
    if type(value) not in (int, str):
        raise ValueError(f"{key} must be a decimal string or integer")
    try:
        result = Decimal(value)
    except InvalidOperation:
        raise ValueError(f"invalid {key}") from None
    if not result.is_finite() or result < 0:
        raise ValueError(f"invalid {key}")
    return result


def invoice(records, now, data):
    unpaid = partial = 0
    deadlines = []
    for doc in records:
        if state_of(doc, ("issued", "draft", "void", "paid")) != "issued":
            continue
        balance, paid = amount(doc, "balance"), amount(doc, "paid")
        if balance == 0:
            continue
        unpaid += 1
        partial += paid > 0
        reference = field(doc, "reference")
        if doc.get("due") is not None:
            deadlines.append((day_of(doc["due"]), doc["id"], reference))
    deadlines.sort()
    today = now.date()
    late = [(ref, f"{(today - due).days}d overdue") for due, _, ref in deadlines if due < today]
    upcoming = [(ref, due.strftime("%d %b")) for due, _, ref in deadlines if due >= today]
    return {"open": count(unpaid), "overdue": count(len(late), True), "partial": count(partial),
            "oldest": rows(late, "No overdue invoices"), "upcoming": rows(upcoming, "No upcoming payments")}


def aidev(records, now, data):
    states, waiting, finished = Counter(), [], []
    terminal = ("succeeded", "failed", "cancelled")
    for run in records:
        state = state_of(run, ("queued", "running", "waiting") + terminal)
        label = field(run, "label")
        stamp = instant(run.get("stateSince"))
        states[state] += 1
        if state == "waiting":
            waiting.append((stamp, run["id"], label))
        if state in terminal:
            finished.append((stamp, run["id"], label, state))
    waiting.sort()
    finished.sort(reverse=True)
    attention = [(label, stamp.astimezone(now.tzinfo).strftime("%d %b · %H:%M")) for stamp, _, label in waiting]
    outcomes = [(label, state.capitalize()) for _, _, label, state in finished]
    return {"running": count(states["running"]), "queued": count(states["queued"]),
            "waiting": count(states["waiting"], True), "attention": rows(attention, "No input needed"),
            "finished": rows(outcomes, "No finished runs")}


READERS = {"itsaplan": itsaplan, "cadence": cadence, "invoice": invoice, "aidev": aidev}


def project_summary(project, data, now):
    zone = data.get("timezone", "UTC")
    try:
        local = now.astimezone(timezone.utc if zone == "UTC" else ZoneInfo(zone))
    except (TypeError, ValueError, ZoneInfoNotFoundError):
        raise ValueError("unknown snapshot timezone") from None
    records = data.get("records")
    if not isinstance(records, list):
        raise ValueError("expected a records array")
    seen = set()
    for record in records:
        if not isinstance(record, dict):
            raise ValueError("expected a record object")
        key = field(record, "id")
        if key in seen:
            raise ValueError("duplicate record ID")
        seen.add(key)
    return READERS[project](records, local, data)
