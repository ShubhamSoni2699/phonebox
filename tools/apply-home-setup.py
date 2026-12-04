#!/usr/bin/env python3
"""Apply the owner's home setup to the PhoneBox agent running on this computer.

The script goes through the agent's own settings API on the local port (GET and PUT /api/settings, GET
/api/ha/entities). The agent checks and stores the result as if Settings had saved it, and the keys it keeps write-only
(project keys, the MQTT password, the Steam key) stay where they are.

What it changes:
- Home page: takes the stock widgets off (Stocks and Track-IT cards, also inside Smart Stacks) and lets the clock grow
  into their place. Landscape and upright are handled separately. In each, the clock grows only where it and the freed
  space make a clean rectangle that no other widget overlaps; otherwise the script says so.
- Shortcuts: drops Browser, Spotify, Settings and System Monitor. Adds Outlook and Teams as Chrome apps in the profile
  signed in with --chrome-email, and six intercom keys that make the home speaker announce something.
- Pages: Home music, Intercom, Home alerts, Home Server and Home Server health, from the templates, with the owner's
  Home Assistant entities picked. The old Home Assistant page is switched off, not deleted.
- Projects: the Home Server address on the tailnet, when none is set. The key stays as it is: paste it in
  Settings > Projects.

It is a dry run by default: it prints what would change (ids and titles, never a setting's value or a key). --apply saves
once, reads the settings back and checks that a second run would change nothing.

    python3 tools/apply-home-setup.py --chrome-email ADDRESS [--agent http://127.0.0.1:8765]
        [--local-state PATH] [--chrome CMD] [--tailnet-host HOST] [--apply]
"""
import argparse
import copy
import json
from pathlib import Path
import re
import shlex
import shutil
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = ROOT / "agent" / "PhoneBox.Agent" / "templates.json"
CATALOG = ROOT / "agent" / "PhoneBox.Agent" / "widgets.json"

DROPPED_SHORTCUTS = {"browser", "spotify", "settings", "monitor"}
DROPPED_PROGRAMS = {"gnome-control-center", "gnome-system-monitor", "spotify"}

CHROME_APPS = [  # id, label, icon, colour, address
    ("outlook", "Outlook", "📧", "#0f6cbd", "https://outlook.office.com/mail/"),
    ("teams", "Teams", "👥", "#5b5fc7", "https://teams.microsoft.com/"),
]
NATIVE_CHROME = ["google-chrome", "google-chrome-stable"]
FLATPAK_CHROME = ["flatpak", "run", "com.google.Chrome"]
NATIVE_STATE = Path.home() / ".config" / "google-chrome" / "Local State"
FLATPAK_STATE = Path.home() / ".var" / "app" / "com.google.Chrome" / "config" / "google-chrome" / "Local State"

# The home intercom's own quick messages (its web page offers the same four), plus bedtime and wake-up
INTERCOM_COLOR = "#0d9488"
INTERCOM = [  # id, label, icon, what the speaker says
    ("intercom-dinner", "Dinner ready", "🍽️", "Dinner is ready."),
    ("intercom-come-down", "Come downstairs", "🏠", "Please come downstairs."),
    ("intercom-bedtime", "Bedtime", "🛏️", "It is bedtime."),
    ("intercom-wake-up", "Wake up", "⏰", "Time to wake up."),
    ("intercom-door", "At the door", "🚪", "Someone is at the door."),
    ("intercom-phone", "Check phone", "📱", "Please check your phone."),
]
INTERCOM_IDS = [key[0] for key in INTERCOM]

SPEAKER = "media_player.home_server_speaker"
MUSIC = ["script.music_play_normal", "script.music_play_calm", "script.music_play_one_hour",
         "script.music_cancel_one_hour", "script.music_stop", "input_boolean.music_use_spotify"]
PODCASTS = ["script.music_play_podcast", "script.music_play_latest_podcast", "script.music_play_podcast_one_hour"]
NOW = ["input_select.music_mode", "input_select.podcast_show", "timer.music_one_hour"]

NEW_PAGES = ["home-music", "home-intercom", "home-alerts", "home-server", "home-server-health"]
OLD_HA_PAGE = "home-assistant"
HOME_SERVER_PORT = 8449
HOST = re.compile(r"^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$")


class SetupError(Exception):
    """Stops the script before it saves anything."""


# ---------------------------------------------------------------- Home page: stock widgets out, the clock grows

def _is_stock(widget):
    kind = widget.get("type") or ""
    return kind == "stocks" or kind.startswith("tk-")


def _stack_cards(widget):
    """A Smart Stack's cards, as a list the caller may change. Older versions saved them as text, which is parsed and
    stored back as a list."""
    options = widget.get("options")
    if widget.get("type") != "stack" or not isinstance(options, dict):
        return []
    cards = options.get("widgets")
    if isinstance(cards, str):
        try:
            cards = json.loads(cards)
        except ValueError:
            return []
        if not isinstance(cards, list):
            return []
        # parsed only when there is something to change, so a stack the script leaves alone stays as it was
        if any(isinstance(c, dict) and (_is_stock(c) or c.get("type") == "shortcuts") for c in cards):
            options["widgets"] = cards
    return [c for c in cards if isinstance(c, dict)] if isinstance(cards, list) else []


def remove_stocks(page):
    """Takes the stock widgets (Stocks and Track-IT cards) off a page, also out of Smart Stacks; a stack left with no
    card goes too. Returns what was taken off, the page's own widgets with their places."""
    removed, kept = [], []
    for widget in page.get("widgets") or []:
        if _is_stock(widget):
            removed.append(widget)
            continue
        cards = _stack_cards(widget)
        stocks = [c for c in cards if _is_stock(c)]
        if stocks:
            left = [c for c in widget["options"]["widgets"] if not (isinstance(c, dict) and _is_stock(c))]
            removed += stocks
            if not any(isinstance(c, dict) for c in left):
                removed.append(widget)
                continue
            widget["options"]["widgets"] = left
        kept.append(widget)
    if removed:
        page["widgets"] = kept
    return removed


def place(widget, layout):
    """(x, y, w, h) of a widget in a layout, or None when the layout leaves it out."""
    if layout == "landscape":
        if widget.get("landscapeHidden") is True:
            return None
        box = widget
    else:
        box = widget.get("upright")
    try:
        return tuple(int(box[key]) for key in ("x", "y", "w", "h"))
    except (KeyError, TypeError, ValueError):
        return None


def _set_place(widget, layout, box):
    target = widget if layout == "landscape" else widget["upright"]
    target.update(x=box[0], y=box[1], w=box[2], h=box[3])


def _area(box):
    return box[2] * box[3]


def _overlap(a, b):
    return a[0] < b[0] + b[2] and b[0] < a[0] + a[2] and a[1] < b[1] + b[3] and b[1] < a[1] + a[3]


def _touch(a, b):
    """True when two boxes share part of an edge; a corner is not enough."""
    side = (a[0] + a[2] == b[0] or b[0] + b[2] == a[0]) and a[1] < b[1] + b[3] and b[1] < a[1] + a[3]
    level = (a[1] + a[3] == b[1] or b[1] + b[3] == a[1]) and a[0] < b[0] + b[2] and b[0] < a[0] + a[2]
    return side or level


def _bounds(boxes):
    x, y = min(b[0] for b in boxes), min(b[1] for b in boxes)
    return x, y, max(b[0] + b[2] for b in boxes) - x, max(b[1] + b[3] for b in boxes) - y


def _grow(box, freed, others):
    """Grows a box into the freed boxes it touches, as long as the result is a rectangle that the box and the freed
    boxes fill exactly and no other widget overlaps. Returns the new box and the indexes of the freed boxes it took."""
    taken = []
    while True:
        touching = [i for i, f in enumerate(freed) if i not in taken and _touch(box, f)]
        groups = [touching] + ([[i] for i in touching] if len(touching) > 1 else [])
        for group in groups if touching else []:
            parts = [box] + [freed[i] for i in group]
            whole = _bounds(parts)
            apart = all(not _overlap(p, q) for k, p in enumerate(parts) for q in parts[k + 1:])
            if apart and _area(whole) == sum(map(_area, parts)) and not any(_overlap(whole, o) for o in others):
                box, taken = whole, taken + group
                break
        else:
            return box, taken


def grow_clock(page, removed):
    """Lets the page's clock take the place of the removed widgets, in landscape and (for a page with its own upright
    layout) upright, each on its own. Returns notes for the output."""
    notes = []
    name = _page_name(page)
    widgets = page.get("widgets") or []
    for layout in ["landscape"] + (["upright"] if page.get("upright") is True else []):
        freed = [b for b in (place(w, layout) for w in removed) if b]
        if not freed:
            continue
        clocks = [w for w in widgets if w.get("type") == "clock" and place(w, layout)]
        clock = next((c for c in clocks if any(_touch(place(c, layout), f) for f in freed)), clocks[0] if clocks else None)
        if clock is None:
            notes.append(f"Note: {name}: there is no clock in the {layout} layout to take the freed space; "
                         "arrange the page in Settings > Pages")
            continue
        others = [b for b in (place(w, layout) for w in widgets if w is not clock) if b]
        grown, taken = _grow(place(clock, layout), freed, others)
        if taken:
            _set_place(clock, layout, grown)
            notes.append(f"{name}: the clock grows to {grown[2]} x {grown[3]} ({layout})")
        if len(taken) < len(freed):
            notes.append(f"Note: {name}: the clock could not take all of the freed space in the {layout} layout "
                         "(not beside it, or another widget is in the way); arrange the page in Settings > Pages")
    return notes


# ---------------------------------------------------------------- Chrome, the tailnet host, the agent

def chrome_profile(local_state, email):
    """The folder of the Chrome profile signed in with this address (Local State's profile.info_cache), any case."""
    cache = ((local_state or {}).get("profile") or {}).get("info_cache") or {}
    wanted = (email or "").strip().casefold()
    for folder, info in cache.items():
        if wanted and isinstance(info, dict) and str(info.get("user_name") or "").strip().casefold() == wanted:
            if '"' in folder or "\\" in folder:
                raise SetupError("The Chrome profile's folder name has a quote or a backslash; pass --chrome yourself")
            return folder
    raise SetupError("No Chrome profile is signed in with that address. Sign in to Chrome with it first "
                     "(or check --local-state).")


def _quote(arg):
    return '"' + arg.replace('"', '\\"') + '"' if any(c in arg for c in ' "\t') else arg


def launcher_for(chrome, profile):
    """(program, arguments before --app) for a Chrome app shortcut."""
    return chrome[0], " ".join([_quote(a) for a in chrome[1:]] + [f'--profile-directory="{profile}"'])


def find_chrome(chrome=None, local_state=None):
    """Chrome's command as a list and its Local State file: google-chrome, else the Flatpak, else --chrome."""
    state = Path(local_state).expanduser() if local_state else None
    if chrome:
        command = shlex.split(chrome)
        if not command:
            raise SetupError("--chrome is empty")
        return command, state or (FLATPAK_STATE if "com.google.Chrome" in command else NATIVE_STATE)
    native = next((name for name in NATIVE_CHROME if shutil.which(name)), None)
    if native and (state or NATIVE_STATE.exists()):
        return [native], state or NATIVE_STATE
    if shutil.which("flatpak") and (state or FLATPAK_STATE.exists()):
        return list(FLATPAK_CHROME), state or FLATPAK_STATE
    raise SetupError("Google Chrome was not found (google-chrome or the Flatpak); pass --chrome and --local-state")


def tailnet_host(cfg, given=None):
    """The home server's tailnet name: --tailnet-host, else the Home Assistant address when it is a .ts.net name."""
    host = (given or "").strip().lower()
    if not host:
        url = str((cfg.get("homeAssistant") or {}).get("url") or "").strip()
        try:
            host = (urllib.parse.urlsplit(url).hostname or "").lower()
        except ValueError:
            host = ""
        if not host.endswith(".ts.net"):
            raise SetupError("The Home Assistant address is not a tailnet name (...ts.net): pass --tailnet-host")
    if not HOST.match(host):
        raise SetupError("--tailnet-host must be a host name, such as box.tailnet-name.ts.net")
    return host


def _agent_url(url):
    parts = urllib.parse.urlsplit(url.strip())
    if parts.scheme != "http" or parts.hostname not in ("127.0.0.1", "localhost") or parts.path not in ("", "/"):
        # the settings carry the agent's keys: they go to this computer's local port and nowhere else
        raise SetupError("--agent must be this computer's local port, such as http://127.0.0.1:8765")
    return f"http://{parts.netloc}"


def _request(agent, method, path, body=None, version=None):
    req = urllib.request.Request(agent + path, method=method, data=body, headers={"Accept": "application/json"})
    if body is not None:
        req.add_header("Content-Type", "application/json; charset=utf-8")
    if version is not None:
        req.add_header("X-Config-Version", version)
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            return res.status, res.headers, res.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()
    except (urllib.error.URLError, OSError) as e:
        raise SetupError(f"The agent did not answer at {agent}: is it running? ({type(e).__name__})") from None


def _json(raw, what):
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise SetupError(f"The agent sent something that is not JSON for {what}") from None


def get_settings(agent):
    status, headers, raw = _request(agent, "GET", "/api/settings")
    if status != 200:
        raise SetupError(f"The agent refused to show its settings (HTTP {status})")
    return _json(raw, "the settings"), headers.get("X-Config-Version")


def get_entities(agent):
    status, _, raw = _request(agent, "GET", "/api/ha/entities")
    listing = _json(raw, "the Home Assistant entities") if status == 200 else {}
    if listing.get("configured") is False:
        raise SetupError("Home Assistant is not set up in the agent: add it in Settings > General, then run again")
    if status != 200 or listing.get("error") or not isinstance(listing.get("entities"), list):
        raise SetupError("Home Assistant did not list its entities: try Settings > General > Home Assistant > Test, "
                         "then run again")
    return listing["entities"]


def put_settings(agent, cfg, version):
    body = json.dumps(cfg, ensure_ascii=False).encode("utf-8")
    status, _, raw = _request(agent, "PUT", "/api/settings", body, version)
    if status == 409:
        raise SetupError("The settings changed while the script ran, so nothing was saved: run it again")
    if status != 200:
        try:
            reason = json.loads(raw.decode("utf-8")).get("error") or ""
        except (UnicodeDecodeError, ValueError, AttributeError):
            reason = ""
        raise SetupError(f"The agent did not save the settings (HTTP {status}){': ' + reason if reason else ''}")


# ---------------------------------------------------------------- The plan

def _page_name(page):
    return page.get("title") or page.get("id") or "a page"


def _every_widget(cfg):
    """(page, widget) for each widget, the cards of Smart Stacks included."""
    for page in cfg.get("pages") or []:
        for widget in page.get("widgets") or []:
            yield page, widget
            for card in _stack_cards(widget):
                yield page, card


def _program(cmd):
    words = str(cmd or "").strip().split()
    return Path(words[0]).name.lower() if words else ""


def intercom_args(host, message):
    """curl's arguments for one announcement. The agent splits them like Windows does (\\" is a quote in a quoted
    argument), so the message must hold neither quotes nor backslashes."""
    if '"' in message or "\\" in message:
        raise ValueError("an intercom message holds a quote or a backslash")
    body = json.dumps({"message": message, "language": "en-in"}, separators=(",", ":"))
    quoted = body.replace('"', '\\"')
    return f'-fsS -m 20 -H "Content-Type: application/json" -d "{quoted}" https://{host}/intercom/tts'


def _defaults(catalog, kind):
    """A widget's option defaults, as Settings fills them in for a page made from a template."""
    entry = next((w for w in catalog if w.get("type") == kind), {})
    # "providers" follows the shared list until the widget picks its own (no widget of these pages has it)
    return {o["key"]: copy.deepcopy(o.get("default")) for o in entry.get("options") or []
            if "key" in o and o["key"] != "providers"}


def _automations(entities, test):
    return [e["id"] for e in entities if str(e.get("id", "")).startswith("automation.") and test(str(e.get("name") or ""))]


def _picks(page_id, widget, entities):
    """The owner's entities for a widget of a new page: (option changes, ids Home Assistant does not list)."""
    kind, title = widget.get("type"), (widget.get("options") or {}).get("title")
    if kind == "shortcuts" and page_id == "home-intercom":
        return {"ids": list(INTERCOM_IDS)}, []
    if kind == "ha-player":
        wanted, control = [SPEAKER], True
    elif kind == "ha" and title in ("Music", "Podcasts", "Now"):
        wanted, control = {"Music": MUSIC, "Podcasts": PODCASTS, "Now": NOW}[title], title != "Now"
    elif kind == "ha-alerts" and page_id == "home-intercom":
        wanted, control = _automations(entities, lambda name: name.lower().startswith("home intercom")), False
    elif kind == "ha-alerts" and page_id == "home-alerts":
        wanted, control = _automations(entities, lambda name: "alert" in name.lower() or "failure" in name.lower()), False
    else:
        return {}, []
    listed = {e.get("id") for e in entities}
    return ({"items": [{"id": i, "control": control} for i in wanted if i in listed]},
            [i for i in wanted if i not in listed])


def _new_page(template, catalog, entities, notes):
    page = {"id": template["id"], "title": template["title"], "icon": template["icon"],
            "enabled": template.get("enabled") is not False, "widgets": []}
    if template.get("upright") is True:
        page["upright"] = True
    for widget in copy.deepcopy(template["widgets"]):
        widget["options"] = {**_defaults(catalog, widget["type"]), **(widget.get("options") or {})}
        changes, missing = _picks(template["id"], widget, entities)
        widget["options"].update(changes)
        label = widget["options"].get("title") or widget["type"]
        if missing:
            notes.append(f"Note: {template['title']} > {label}: Home Assistant does not list {', '.join(missing)}; "
                         "left out")
        if widget["type"] == "ha-alerts" and "items" in changes and not changes["items"]:
            notes.append(f"Note: {template['title']} > {label}: no automation matched; pick them in Settings > Pages")
        page["widgets"].append(widget)
    return page


def plan(cfg, templates, entities, launcher, tailnet_host, catalog=None):
    """The settings with the owner's home setup applied, and what changed (lines for the output; a line that starts
    with "Note:" is something the script left for the owner). The settings given are not changed."""
    catalog = json.loads(CATALOG.read_text(encoding="utf-8")) if catalog is None else catalog
    new = copy.deepcopy(cfg)
    notes = []
    pages = new.get("pages") or []

    home = next((p for p in pages if p.get("id") == "home"), None)
    if home is None:
        notes.append("Note: there is no page with the id home; no stock widget was taken off")
    else:
        removed = remove_stocks(home)
        if removed:
            notes.append(f"{_page_name(home)}: takes off {', '.join(w.get('type') for w in removed)}")
            notes += grow_clock(home, removed)

    shortcuts = new.get("shortcuts") or []
    dropped = [s for s in shortcuts if s.get("id") in DROPPED_SHORTCUTS or _program(s.get("cmd")) in DROPPED_PROGRAMS]
    gone = {s.get("id") for s in dropped}
    if dropped:
        shortcuts = [s for s in shortcuts if s.get("id") not in gone]
        notes.append("Shortcuts: removes " + ", ".join(f"{s.get('id')} ({s.get('label')})" for s in dropped))
    have = {s.get("id") for s in shortcuts}
    added = []
    for sid, label, icon, color, url in CHROME_APPS:
        if sid not in have:
            shortcuts.append({"id": sid, "label": label, "icon": icon, "color": color, "cmd": launcher[0],
                              "args": f"{launcher[1]} --app={url}".strip()})
            added.append(f"{sid} ({label})")
    for sid, label, icon, message in INTERCOM:
        if sid not in have:
            shortcuts.append({"id": sid, "label": label, "icon": icon, "color": INTERCOM_COLOR, "cmd": "curl",
                              "args": intercom_args(tailnet_host, message)})
            added.append(f"{sid} ({label})")
    if added:
        notes.append("Shortcuts: adds " + ", ".join(added))
    if dropped or added:
        new["shortcuts"] = shortcuts

    for page, widget in _every_widget(new):
        options = widget.get("options") if isinstance(widget.get("options"), dict) else {}
        if widget.get("type") == "shortcuts":
            ids = [i for i in options.get("ids") or [] if i not in gone]
            hide = [i for i in options.get("hide") or [] if i not in gone]
            if not ids:  # a grid that shows every key leaves the intercom keys to their own page
                hide += [i for i in INTERCOM_IDS if i not in hide]
            if ids != (options.get("ids") or []) or hide != (options.get("hide") or []):
                widget["options"] = {**options, "ids": ids, "hide": hide}
                notes.append(f"{_page_name(page)}: a shortcut grid leaves out the removed and intercom keys")
                if options.get("ids") and not ids:
                    notes.append(f"Note: {_page_name(page)}: a shortcut grid showed only removed keys and now shows "
                                 "every key; pick its keys in Settings > Pages")
        elif widget.get("type") == "button" and options.get("id") in gone:
            notes.append(f"Note: {_page_name(page)}: a big button runs {options.get('id')}, which is removed; "
                         "pick another shortcut for it in Settings > Pages")
    for action in (new.get("controls") or {}).get("actions") or []:
        if (action.get("kind") or "shortcut") == "shortcut" and action.get("target") in gone:
            notes.append(f"Note: Control Deck action {action.get('id')} ({action.get('label')}) runs "
                         f"{action.get('target')}, which is removed; change it in Settings > Control Deck")

    existing = {p.get("id") for p in pages}
    at = next((i + 1 for i, p in enumerate(pages) if p.get("id") == OLD_HA_PAGE), len(pages))
    for page_id in NEW_PAGES:
        if page_id in existing:
            continue
        template = next((t for t in templates if t.get("id") == page_id), None)
        if template is None:
            raise SetupError(f"templates.json has no {page_id} template: update the checkout")
        page_notes = []
        pages.insert(at, _new_page(template, catalog, entities, page_notes))
        at += 1
        notes.append(f"Pages: adds {page_id} ({template['title']})")
        notes += page_notes
    old = next((p for p in pages if p.get("id") == OLD_HA_PAGE), None)
    if old is not None and old.get("enabled") is not False:
        old["enabled"] = False
        notes.append(f"Pages: switches {OLD_HA_PAGE} ({_page_name(old)}) off; it is kept")
    if pages:
        new["pages"] = pages

    server = ((new.get("projects") or {}).get("homeServer")) or {}
    if not server.get("url"):
        if server.get("keySet"):
            # the agent keeps a key only for the address it was saved with: a new address would drop it
            notes.append("Note: Projects > Home Server has a key but no address; add the address in Settings > Projects")
        else:
            new.setdefault("projects", {})["homeServer"] = {**server, "url": f"https://{tailnet_host}:{HOME_SERVER_PORT}"}
            notes.append(f"Projects: sets the Home Server address (the tailnet name, port {HOME_SERVER_PORT}); "
                         "paste its key in Settings > Projects")
    return new, notes


# ---------------------------------------------------------------- Command line

def main(argv=None):
    parser = argparse.ArgumentParser(description="Apply the owner's home setup to the PhoneBox agent on this computer.",
                                     epilog="A dry run unless --apply is given. Settings values and keys are never printed.")
    parser.add_argument("--chrome-email", required=True, metavar="ADDRESS",
                        help="the account the Chrome profile for Outlook and Teams is signed in with")
    parser.add_argument("--agent", default="http://127.0.0.1:8765", help="the agent's local address (default %(default)s)")
    parser.add_argument("--local-state", metavar="PATH", help="Chrome's Local State file (found on its own when left out)")
    parser.add_argument("--chrome", metavar="CMD",
                        help='how to start Chrome, such as "google-chrome-stable" or "flatpak run com.google.Chrome"')
    parser.add_argument("--tailnet-host", metavar="HOST",
                        help="the home server's tailnet name (default: the Home Assistant address, when it is one)")
    parser.add_argument("--apply", action="store_true", help="save the changes; without it, only show them")
    args = parser.parse_args(argv)
    try:
        agent = _agent_url(args.agent)
        templates = json.loads(TEMPLATES.read_text(encoding="utf-8"))
        catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
        chrome, state_path = find_chrome(args.chrome, args.local_state)
        try:
            local_state = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise SetupError(f"Chrome's Local State could not be read at {state_path}; pass --local-state") from None
        profile = chrome_profile(local_state, args.chrome_email)
        launcher = launcher_for(chrome, profile)
        cfg, version = get_settings(agent)
        host = tailnet_host(cfg, args.tailnet_host)
        entities = get_entities(agent)
        new, notes = plan(cfg, templates, entities, launcher, host, catalog)
        print(f'Chrome: profile "{profile}" ({" ".join(chrome)})')
        if new == cfg:
            print("Nothing to change.")
            for note in notes:
                print("  " + note)
            return 0
        print("Changes:")
        for note in notes:
            print("  " + note)
        if not args.apply:
            print("Dry run: nothing was saved. Run again with --apply to save these changes.")
            return 0
        put_settings(agent, new, version)
        saved, _ = get_settings(agent)
        again, _ = plan(saved, templates, entities, launcher, host, catalog)
        if again != saved:
            print("Saved, but the agent changed some of it on the way in: run the script again to see what is left.")
            return 1
        print("Saved. A second run would change nothing.")
        for page in saved.get("pages") or []:
            if page.get("id") in ["home", OLD_HA_PAGE] + NEW_PAGES:
                print(f"  {page['id']}: {page.get('title')} ({'on' if page.get('enabled') is not False else 'off'})")
        return 0
    except SetupError as e:
        print(f"Stopped: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
