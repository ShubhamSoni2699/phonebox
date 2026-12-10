"""Checks tools/apply-home-setup.py: the Home page clock, the Chrome profile, the plan, the command line against a fake
agent, and (when ~/.dotnet/dotnet is there) a real agent built from this checkout. Standard library only; every name,
address and key below is made up."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shlex
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "apply-home-setup.py"
sys.dont_write_bytecode = True  # no __pycache__ in tools/
spec = importlib.util.spec_from_file_location("apply_home_setup", SCRIPT)
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)

TEMPLATES = json.loads((ROOT / "agent/PhoneBox.Agent/templates.json").read_text(encoding="utf-8"))
CATALOG = json.loads((ROOT / "agent/PhoneBox.Agent/widgets.json").read_text(encoding="utf-8"))
HOST = "box.tail0000.ts.net"
EMAIL = "owner@example.org"
LAUNCHER = ("google-chrome", '--profile-directory="Profile 3"')
SECRETS = ["fixture-ha-token", "fixture-wifi-key", "fixture-webhook-key", "fixture-project-key"]


def widget(kind, x, y, w, h, upright=None, **options):
    made = {"id": f"{kind}-{x}-{y}", "type": kind, "x": x, "y": y, "w": w, "h": h, "options": options}
    if upright:
        made["upright"] = dict(zip("xywh", upright))
    return made


def home(*widgets, upright=False):
    page = {"id": "home", "title": "Home", "icon": "H", "enabled": True, "widgets": list(widgets)}
    if upright:
        page["upright"] = True
    return page


def clock_of(page):
    return next(w for w in page["widgets"] if w["type"] == "clock")


def box(w, layout="landscape"):
    return setup.place(w, layout)


ENTITIES = [
    {"id": "media_player.home_server_speaker", "name": "Speaker", "switchable": True},
    *({"id": i, "name": i.split(".")[1], "switchable": True} for i in setup.MUSIC if i != "script.music_cancel_one_hour"),
    *({"id": i, "name": i.split(".")[1], "switchable": True} for i in setup.PODCASTS + setup.NOW),
    {"id": "automation.say_text", "name": "Home Intercom - Say text", "switchable": True},
    {"id": "automation.nightly_copy", "name": "Nightly copy failure", "switchable": True},
    {"id": "automation.disk_space", "name": "Disk space ALERT", "switchable": True},
    {"id": "automation.evening", "name": "Evening lights", "switchable": True},
    {"id": "light.alert_lamp", "name": "Alert lamp", "switchable": True},
]


def sample_config():
    """Settings as GET /api/settings gives them: project keys already redacted to keySet / keyHint."""
    return {
        "homeAssistant": {"url": f"https://{HOST}:8123", "token": "fixture-ha-token"},
        "lan": {"enabled": False, "port": 8766, "token": "fixture-wifi-key", "webhookToken": "fixture-webhook-key"},
        "projects": {"trackIt": {"url": "https://trackit.example.com/api/v1", "keySet": True, "keyHint": "...0001"},
                     "homeServer": {"keySet": False, "keyHint": None}},
        "shortcuts": [
            {"id": "browser", "label": "Browser", "icon": "B", "color": "#0ea5e9", "cmd": "https://example.com"},
            {"id": "spotify", "label": "Spotify", "icon": "S", "color": "#1db954", "cmd": "spotify"},
            {"id": "terminal", "label": "Terminal", "icon": "T", "color": "#334155", "cmd": "gnome-terminal"},
            {"id": "settings", "label": "Settings", "icon": "G", "color": "#94a3b8", "cmd": "gnome-control-center"},
            {"id": "monitor", "label": "System Monitor", "icon": "M", "color": "#22c55e", "cmd": "gnome-system-monitor"},
            {"id": "tasks", "label": "Tasks", "icon": "K", "color": "#22c55e", "cmd": "/usr/bin/gnome-system-monitor"},
        ],
        "controls": {"actions": [{"id": "deck-settings", "label": "Open settings", "kind": "shortcut", "target": "settings"}]},
        "pages": [
            home(widget("clock", 0, 0, 6, 4), widget("stocks", 6, 0, 6, 4), widget("stat", 0, 4, 12, 2)),
            {"id": "deck", "title": "Deck", "icon": "D", "enabled": True, "widgets": [
                widget("shortcuts", 0, 0, 12, 3, columns=4, ids=[], hide=["terminal"]),
                widget("shortcuts", 0, 3, 6, 3, ids=["browser", "terminal"]),
                widget("button", 6, 3, 6, 3, id="spotify"),
            ]},
            {"id": "home-assistant", "title": "Home Assistant", "icon": "A", "enabled": True, "widgets": []},
            {"id": "focus", "title": "Focus", "icon": "F", "enabled": True, "widgets": []},
        ],
    }


def run_plan(cfg=None):
    return setup.plan(cfg or sample_config(), TEMPLATES, ENTITIES, LAUNCHER, HOST, CATALOG)


class ClockTests(unittest.TestCase):
    def test_stocks_beside_the_clock_grow_it_to_full_width(self):
        page = home(widget("clock", 0, 0, 6, 4), widget("stocks", 6, 0, 6, 4), widget("stat", 0, 4, 12, 2))
        removed = setup.remove_stocks(page)
        self.assertEqual([w["type"] for w in removed], ["stocks"])
        notes = setup.grow_clock(page, removed)
        self.assertEqual(box(clock_of(page)), (0, 0, 12, 4))
        self.assertEqual([w["type"] for w in page["widgets"]], ["clock", "stat"])
        self.assertFalse([n for n in notes if n.startswith("Note:")], notes)

    def test_stocks_below_the_clock_grow_it_down(self):
        page = home(widget("clock", 0, 0, 6, 3), widget("stocks", 0, 3, 6, 3), widget("media", 6, 0, 6, 6))
        setup.grow_clock(page, setup.remove_stocks(page))
        self.assertEqual(box(clock_of(page)), (0, 0, 6, 6))

    def test_track_it_cards_beside_the_clock_count_too(self):
        page = home(widget("clock", 0, 0, 6, 4), widget("stocks", 6, 0, 6, 2), widget("tk-holdings", 6, 2, 6, 2))
        removed = setup.remove_stocks(page)
        self.assertEqual([w["type"] for w in removed], ["stocks", "tk-holdings"])
        setup.grow_clock(page, removed)
        self.assertEqual(box(clock_of(page)), (0, 0, 12, 4))

    def test_stocks_apart_from_the_clock_leave_it_and_say_so(self):
        # the stocks only meet the clock at a corner
        page = home(widget("clock", 0, 0, 6, 4), widget("media", 6, 0, 6, 4), widget("stat", 0, 4, 6, 2),
                    widget("stocks", 6, 4, 6, 2))
        notes = setup.grow_clock(page, setup.remove_stocks(page))
        self.assertEqual(box(clock_of(page)), (0, 0, 6, 4))
        self.assertTrue(any(n.startswith("Note:") and "landscape" in n for n in notes), notes)

    def test_a_widget_in_the_way_leaves_the_clock_alone(self):
        page = home(widget("clock", 0, 0, 6, 4), widget("stocks", 6, 0, 6, 2), widget("media", 6, 2, 6, 2))
        notes = setup.grow_clock(page, setup.remove_stocks(page))
        self.assertEqual(box(clock_of(page)), (0, 0, 6, 4))
        self.assertTrue(any(n.startswith("Note:") for n in notes), notes)

    def test_empty_cells_beside_the_stocks_leave_the_clock_alone(self):
        # the clock may only take the freed space, not the empty cells under the stocks
        page = home(widget("clock", 0, 0, 6, 4), widget("stocks", 6, 0, 6, 2), widget("stat", 0, 4, 12, 2))
        notes = setup.grow_clock(page, setup.remove_stocks(page))
        self.assertEqual(box(clock_of(page)), (0, 0, 6, 4))
        self.assertTrue(any(n.startswith("Note:") for n in notes), notes)

    def test_the_upright_layout_grows_on_its_own(self):
        # landscape: the stocks sit beside the clock; upright: below it
        page = home(widget("clock", 0, 0, 6, 4, upright=(0, 0, 6, 3)), widget("stocks", 6, 0, 6, 4, upright=(0, 3, 6, 3)),
                    widget("stat", 0, 4, 12, 2, upright=(0, 6, 6, 2)), upright=True)
        setup.grow_clock(page, setup.remove_stocks(page))
        self.assertEqual(box(clock_of(page)), (0, 0, 12, 4))
        self.assertEqual(box(clock_of(page), "upright"), (0, 0, 6, 6))

    def test_an_upright_layout_with_a_widget_in_the_way_keeps_its_clock(self):
        page = home(widget("clock", 0, 0, 6, 4, upright=(0, 0, 6, 3)), widget("stocks", 6, 0, 6, 4, upright=(0, 3, 3, 3)),
                    widget("stat", 0, 4, 12, 2, upright=(3, 3, 3, 3)), upright=True)
        notes = setup.grow_clock(page, setup.remove_stocks(page))
        self.assertEqual(box(clock_of(page)), (0, 0, 12, 4))
        self.assertEqual(box(clock_of(page), "upright"), (0, 0, 6, 3))
        self.assertTrue(any(n.startswith("Note:") and "upright" in n for n in notes), notes)

    def test_stocks_in_a_smart_stack_leave_the_stack(self):
        stack = widget("stack", 6, 0, 6, 4, widgets=[{"type": "stocks", "enabled": True}, {"type": "weather", "enabled": True}])
        page = home(widget("clock", 0, 0, 6, 4), stack)
        removed = setup.remove_stocks(page)
        self.assertEqual([w["type"] for w in removed], ["stocks"])
        self.assertEqual(stack["options"]["widgets"], [{"type": "weather", "enabled": True}])
        setup.grow_clock(page, removed)
        self.assertEqual(box(clock_of(page)), (0, 0, 6, 4), "a stack that keeps a card keeps its place")

    def test_a_stack_of_only_stocks_goes_and_the_clock_takes_its_place(self):
        page = home(widget("clock", 0, 0, 6, 4), widget("stack", 6, 0, 6, 4, widgets=json.dumps([{"type": "stocks"}])))
        setup.grow_clock(page, setup.remove_stocks(page))
        self.assertEqual([w["type"] for w in page["widgets"]], ["clock"])
        self.assertEqual(box(clock_of(page)), (0, 0, 12, 4))


class ChromeTests(unittest.TestCase):
    STATE = {"profile": {"info_cache": {"Default": {"user_name": "someone@example.com"},
                                        "Profile 3": {"user_name": "Owner@Example.ORG"}, "Guest Profile": {}}}}

    def test_the_profile_is_found_by_email_in_any_case(self):
        self.assertEqual(setup.chrome_profile(self.STATE, " OWNER@example.org "), "Profile 3")
        self.assertEqual(setup.launcher_for(["flatpak", "run", "com.google.Chrome"], "Profile 3"),
                         ("flatpak", 'run com.google.Chrome --profile-directory="Profile 3"'))

    def test_an_unknown_email_stops_before_writing(self):
        with FakeAgent() as agent, tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / "Local State"
            state.write_text(json.dumps(self.STATE), encoding="utf-8")
            code, out = run_main(["--agent", agent.url, "--chrome-email", "nobody@example.net", "--local-state", str(state),
                                  "--chrome", "google-chrome", "--apply"])
            self.assertEqual(code, 1)
            self.assertIn("No Chrome profile", out)
            self.assertNotIn("nobody@example.net", out)
            self.assertEqual(agent.requests, [], "nothing is read from or written to the agent")


class PlanTests(unittest.TestCase):
    def test_shortcuts_go_and_come_as_the_owner_asked(self):
        new, notes = run_plan()
        ids = [s["id"] for s in new["shortcuts"]]
        self.assertEqual(ids, ["terminal", "outlook", "teams", *setup.INTERCOM_IDS])
        outlook = new["shortcuts"][1]
        self.assertEqual((outlook["cmd"], outlook["args"]),
                         ("google-chrome", '--profile-directory="Profile 3" --app=https://outlook.office.com/mail/'))
        self.assertEqual(shlex.split(outlook["args"])[0], "--profile-directory=Profile 3")
        dinner = new["shortcuts"][3]
        words = shlex.split(dinner["args"])  # the agent splits a key's arguments the same way for these
        self.assertEqual(dinner["cmd"], "curl")
        self.assertEqual(json.loads(words[words.index("-d") + 1]), {"message": "Dinner is ready.", "language": "en-in"})
        self.assertEqual(words[-1], f"https://{HOST}/intercom/tts")
        self.assertTrue(any("tasks (Tasks)" in n for n in notes), "a key that starts System Monitor goes too")

    def test_grids_buttons_and_deck_actions_follow(self):
        new, notes = run_plan()
        deck = next(p for p in new["pages"] if p["id"] == "deck")
        every, chosen, button = deck["widgets"]
        self.assertEqual(every["options"]["hide"], ["terminal", *setup.INTERCOM_IDS])
        self.assertEqual(chosen["options"], {"ids": ["terminal"], "hide": []})
        self.assertEqual(button["options"], {"id": "spotify"}, "a button is reported, not changed")
        self.assertTrue(any(n.startswith("Note: Deck: a big button runs spotify") for n in notes), notes)
        self.assertTrue(any(n.startswith("Note: Control Deck action deck-settings") for n in notes), notes)

    def test_the_home_pages_come_from_the_templates_with_the_owners_entities(self):
        new, notes = run_plan()
        self.assertEqual([p["id"] for p in new["pages"]],
                         ["home", "deck", "home-assistant", *setup.NEW_PAGES, "focus"])
        self.assertFalse(next(p for p in new["pages"] if p["id"] == "home-assistant")["enabled"])
        pages = {p["id"]: p for p in new["pages"]}
        music = {w["options"].get("title") or w["type"]: w["options"] for w in pages["home-music"]["widgets"]}
        self.assertEqual(music["ha-player"]["items"], [{"id": setup.SPEAKER, "control": True}])
        self.assertEqual([i["id"] for i in music["Music"]["items"]], [i for i in setup.MUSIC if i != "script.music_cancel_one_hour"])
        self.assertTrue(all(i["control"] for i in music["Music"]["items"] + music["Podcasts"]["items"]))
        self.assertFalse(any(i["control"] for i in music["Now"]["items"]))
        self.assertTrue(any("script.music_cancel_one_hour" in n and n.startswith("Note:") for n in notes), notes)
        intercom = {w["type"]: w["options"] for w in pages["home-intercom"]["widgets"]}
        self.assertEqual(intercom["shortcuts"]["ids"], setup.INTERCOM_IDS)
        self.assertEqual(intercom["shortcuts"]["columns"], 3)
        self.assertEqual(intercom["ha-alerts"]["items"], [{"id": "automation.say_text", "control": False}])
        alerts = next(w for w in pages["home-alerts"]["widgets"] if w["type"] == "ha-alerts")
        self.assertEqual([i["id"] for i in alerts["options"]["items"]], ["automation.nightly_copy", "automation.disk_space"])
        self.assertTrue(pages["home-music"]["upright"])
        self.assertEqual({w["type"] for w in pages["home-server-health"]["widgets"]} & {"hs-apps"}, {"hs-apps"})

    def test_the_home_server_address_is_set_and_its_key_left_alone(self):
        new, _ = run_plan()
        self.assertEqual(new["projects"]["homeServer"]["url"], f"https://{HOST}:8449")
        self.assertNotIn("key", new["projects"]["homeServer"])
        self.assertEqual(new["projects"]["trackIt"], sample_config()["projects"]["trackIt"])
        cfg = sample_config()
        cfg["projects"]["homeServer"] = {"keySet": True, "keyHint": "...0002"}
        new, notes = run_plan(cfg)
        self.assertNotIn("url", new["projects"]["homeServer"], "a new address would make the agent drop the saved key")
        self.assertTrue(any("Home Server has a key but no address" in n for n in notes), notes)

    def test_the_settings_given_are_not_changed(self):
        cfg = sample_config()
        run_plan(cfg)
        self.assertEqual(cfg, sample_config())

    def test_the_second_run_changes_nothing(self):
        new, _ = run_plan()
        again, notes = run_plan(new)
        self.assertEqual(again, new)
        self.assertFalse([n for n in notes if not n.startswith("Note:")], notes)

    def test_the_tailnet_host_comes_from_home_assistant_or_the_command_line(self):
        self.assertEqual(setup.tailnet_host(sample_config()), HOST)
        self.assertEqual(setup.tailnet_host({"homeAssistant": {"url": "http://192.0.2.7:8123"}}, "Other.tail0000.ts.net"),
                         "other.tail0000.ts.net")
        for bad in [None, "box.example.ts.net -o /tmp/x", "https://box.ts.net"]:
            with self.assertRaises(setup.SetupError):
                setup.tailnet_host({"homeAssistant": {"url": "http://192.0.2.7:8123"}}, bad)

    def test_only_the_local_agent_gets_the_settings(self):
        self.assertEqual(setup._agent_url("http://127.0.0.1:8765/"), "http://127.0.0.1:8765")
        for bad in ["http://192.0.2.7:8765", "https://127.0.0.1:8766", "http://127.0.0.1:8765/api"]:
            with self.assertRaises(setup.SetupError):
                setup._agent_url(bad)


class FakeAgent:
    """GET and PUT /api/settings and GET /api/ha/entities, like the agent's local port; records every request."""

    def __init__(self, settings=None, conflict=False):
        self.settings, self.version, self.conflict = settings or sample_config(), 7, conflict
        self.requests, self.puts = [], []

    def __enter__(self):
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def send(self, status, body, version=None):
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                if version is not None:
                    self.send_header("X-Config-Version", str(version))
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                fake.requests.append(("GET", self.path))
                if self.path == "/api/settings":
                    self.send(200, fake.settings, fake.version)
                elif self.path == "/api/ha/entities":
                    self.send(200, {"configured": True, "error": None, "entities": ENTITIES})
                else:
                    self.send(404, {})

            def do_PUT(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                fake.requests.append(("PUT", self.path))
                fake.puts.append((self.headers.get("X-Config-Version"), json.loads(body)))
                if fake.conflict:
                    return self.send(409, {"error": "conflict"})
                fake.settings, fake.version = json.loads(body), fake.version + 1
                self.send(200, {"version": str(fake.version)})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()


def run_main(args):
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        code = setup.main(args)
    return code, out.getvalue()


class CommandLineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = Path(self.tmp.name) / "Local State"
        self.state.write_text(json.dumps(ChromeTests.STATE), encoding="utf-8")
        self.args = ["--chrome-email", EMAIL, "--local-state", str(self.state), "--chrome", "google-chrome"]

    def tearDown(self):
        self.tmp.cleanup()

    def test_a_dry_run_shows_the_changes_and_saves_nothing(self):
        with FakeAgent() as agent:
            code, out = run_main(self.args + ["--agent", agent.url])
        self.assertEqual(code, 0, out)
        self.assertIn("Pages: adds home-music (Home music)", out)
        self.assertIn("Dry run", out)
        self.assertEqual(agent.puts, [])
        for secret in SECRETS + [EMAIL, HOST]:
            self.assertNotIn(secret, out)

    def test_apply_saves_once_over_the_version_it_read(self):
        with FakeAgent() as agent:
            code, out = run_main(self.args + ["--agent", agent.url, "--apply"])
            self.assertEqual(code, 0, out)
            self.assertEqual(len(agent.puts), 1)
            self.assertEqual(agent.puts[0][0], "7")
            self.assertIn("Saved. A second run would change nothing.", out)
            code, out = run_main(self.args + ["--agent", agent.url, "--apply"])
            self.assertEqual((code, len(agent.puts)), (0, 1), out)
            self.assertIn("Nothing to change", out)

    def test_a_save_in_between_stops_the_script(self):
        with FakeAgent(conflict=True) as agent:
            code, out = run_main(self.args + ["--agent", agent.url, "--apply"])
        self.assertEqual(code, 1)
        self.assertIn("run it again", out)


DOTNET = Path.home() / ".dotnet" / "dotnet"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class FakeHomeAssistant(ThreadingHTTPServer):
    """GET /api/states with the right token: the entities above, as Home Assistant lists them."""

    def __init__(self):
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                if self.headers.get("Authorization") != "Bearer fixture-ha-token":
                    self.send_response(401)
                    self.end_headers()
                    return
                states = [{"entity_id": e["id"], "state": "off", "attributes": {"friendly_name": e["name"]}}
                          for e in ENTITIES] if self.path == "/api/states" else {"message": "API running."}
                data = json.dumps(states).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        super().__init__(("127.0.0.1", 0), Handler)


@unittest.skipUnless(DOTNET.exists(), "~/.dotnet/dotnet is missing: the end-to-end check needs to build the agent")
class EndToEndTests(unittest.TestCase):
    def test_end_to_end_keeps_secrets(self):
        project = ROOT / "agent" / "PhoneBox.Agent" / "PhoneBox.Agent.csproj"
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            out = tmp / "build"
            subprocess.run([str(DOTNET), "build", str(project), "--nologo", "-v", "q", "-o", str(out)], check=True,
                           timeout=600, stdout=subprocess.DEVNULL)
            ha = FakeHomeAssistant()
            threading.Thread(target=ha.serve_forever, daemon=True).start()
            cfg = sample_config()
            cfg.update(deviceSerial="fixture-serial", updates={"auto": False})
            cfg["homeAssistant"]["url"] = f"http://127.0.0.1:{ha.server_address[1]}"
            cfg["projects"] = {"trackIt": {"url": "https://trackit.example.com/api/v1", "key": "fixture-project-key"}}
            config = tmp / "config.json"
            config.write_text(json.dumps(cfg), encoding="utf-8")
            before = json.loads(config.read_text(encoding="utf-8"))
            port = free_port()
            # its own home: the agent built from source keeps its logs and certificate there, and sees no real
            # sign-ins, phones or adb
            env = {**os.environ, "HOME": str(tmp), "XDG_CONFIG_HOME": str(tmp / ".config"),
                   "XDG_DATA_HOME": str(tmp / ".local/share"), "DOTNET_ROOT": str(DOTNET.parent)}
            log = open(tmp / "agent.log", "wb")
            agent = subprocess.Popen([str(DOTNET), str(out / "PhoneBoxAgent.dll"), "--config", str(config), "--port", str(port)],
                                     env=env, stdout=log, stderr=subprocess.STDOUT, cwd=tmp)
            try:
                url = f"http://127.0.0.1:{port}"
                deadline = time.monotonic() + 60
                while True:
                    try:
                        urllib.request.urlopen(url + "/api/settings", timeout=2).close()
                        break
                    except OSError:
                        if agent.poll() is not None or time.monotonic() > deadline:
                            self.fail("the agent did not start: " + (tmp / "agent.log").read_text(errors="replace")[-2000:])
                        time.sleep(0.3)
                state = tmp / "Local State"
                state.write_text(json.dumps(ChromeTests.STATE), encoding="utf-8")
                command = [sys.executable, str(SCRIPT), "--agent", url, "--chrome-email", EMAIL, "--local-state", str(state),
                           "--chrome", "google-chrome", "--tailnet-host", HOST]
                first = subprocess.run(command + ["--apply"], capture_output=True, text=True, timeout=120)
                self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
                self.assertIn("Saved. A second run would change nothing.", first.stdout)
                saved = json.loads(config.read_text(encoding="utf-8"))
                self.assertEqual(saved["homeAssistant"]["token"], before["homeAssistant"]["token"])
                self.assertEqual((saved["lan"]["token"], saved["lan"]["webhookToken"]),
                                 (before["lan"]["token"], before["lan"]["webhookToken"]))
                self.assertEqual(saved["projects"]["trackIt"]["key"], "fixture-project-key")
                self.assertEqual(saved["projects"]["homeServer"]["url"], f"https://{HOST}:8449")
                self.assertNotIn("key", saved["projects"]["homeServer"])
                pages = {p["id"]: p for p in saved["pages"]}
                self.assertTrue(set(setup.NEW_PAGES) <= set(pages), list(pages))
                self.assertFalse(pages["home-assistant"]["enabled"])
                self.assertEqual([w["type"] for w in pages["home"]["widgets"]], ["clock", "stat"])
                self.assertEqual([s["id"] for s in saved["shortcuts"]], ["terminal", "outlook", "teams", *setup.INTERCOM_IDS])
                second = subprocess.run(command, capture_output=True, text=True, timeout=120)
                self.assertEqual(second.returncode, 0, second.stdout + second.stderr)
                self.assertIn("Nothing to change", second.stdout)
                for secret in SECRETS + [EMAIL]:
                    self.assertNotIn(secret, first.stdout + first.stderr + second.stdout + second.stderr)
            finally:
                agent.terminate()
                try:
                    agent.wait(15)
                except subprocess.TimeoutExpired:
                    agent.kill()
                    agent.wait()
                log.close()
                ha.shutdown()
                ha.server_close()


if __name__ == "__main__":
    unittest.main()
