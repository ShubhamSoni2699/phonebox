"""Fictional records for the five project pages. Dates follow the preview day."""
from datetime import timedelta

from trackit import demo_records


def example(project, now):
    day = now.date()
    if project == "trackit":
        return {"records": demo_records()}
    if project == "itsaplan":
        records = [
            {"id": "p1", "label": "Review release notes", "state": "open", "due": day.isoformat()},
            {"id": "p2", "label": "Sign off handover", "state": "open", "due": day.isoformat()},
            {"id": "p3", "label": "Confirm milestones", "state": "open", "due": (day - timedelta(days=1)).isoformat()},
            {"id": "p4", "label": "Publish the roadmap", "state": "open", "due": (day + timedelta(days=2)).isoformat()},
            {"id": "p5", "label": "Prepare weekly brief", "state": "completed", "completedAt": now.isoformat()},
        ]
    elif project == "cadence":
        records = [{"id": str(i), "label": label, "startsAt": (now + timedelta(minutes=delay)).isoformat()}
                   for i, (label, delay) in enumerate([
                       ("Design review", 20), ("Release check-in", 95), ("Planning session", 1440),
                       ("Customer feedback", 2880)])]
    elif project == "invoice":
        records = [{"id": str(i), "reference": f"INV-{2081 + i}", "state": "issued", "balance": balance,
                    "paid": paid, "due": (day + timedelta(days=offset)).isoformat()}
                   for i, (offset, balance, paid) in enumerate([
                       (-12, "125.50", "50.00"), (-3, "900", "0"), (0, "280", "0"), (4, "675", "0")])]
    else:
        records = [{"id": str(i), "label": label, "state": state, "stateSince": (now - timedelta(minutes=i*7)).isoformat()}
                   for i, (label, state) in enumerate([
                       ("Build desktop agent", "running"), ("Test mobile layout", "running"),
                       ("Package release", "queued"), ("Review migration", "waiting"),
                       ("Sync fixtures", "succeeded"), ("Lint assets", "failed")])]
    return {"records": records}
