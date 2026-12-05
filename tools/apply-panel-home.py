#!/usr/bin/env python3
"""Apply the grouped Home layout and add recording to the existing Intercom shortcut grid."""
import argparse
from pathlib import Path
from runpy import run_path

setup = run_path(str(Path(__file__).with_name("apply-home-setup.py")))


def layout(cfg, workspace):
    home = next(p for p in cfg["pages"] if p["id"] == "home")
    intercom = next(p for p in cfg["pages"] if p["id"] == "home-intercom")
    shortcuts = next(w for w in intercom["widgets"] if w["type"] == "shortcuts")
    clock = next(w for w in home["widgets"] if w["type"] == "clock")
    clock.update(x=0, y=0, w=4, h=6, upright=dict(x=0, y=0, w=6, h=4))
    clock.setdefault("options", {}).update(status=False, weather=False, date=True, timeSource=True)
    home["upright"] = True
    home["widgets"] = [clock, dict(id="home-pages", type="pagebuttons", x=4, y=0, w=8, h=6,
                                  upright=dict(x=0, y=4, w=6, h=8),
                                  options=dict(grouped=True, voiceControl=True, voiceWorkspace=str(workspace)))]
    shortcuts.setdefault("options", {})["recordVoice"] = True


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--apply", action="store_true")
    args.add_argument("--workspace", type=Path, default=Path(__file__).resolve().parents[1])
    options = args.parse_args()
    agent = "http://127.0.0.1:8765"
    cfg, version = setup["get_settings"](agent)
    from copy import deepcopy
    revised = deepcopy(cfg)
    layout(revised, options.workspace.resolve(strict=True))
    if revised == cfg:
        print("The grouped Home layout and Intercom recorder are already configured.")
    elif options.apply:
        setup["put_settings"](agent, revised, version)
        saved, _ = setup["get_settings"](agent)
        check = deepcopy(saved)
        layout(check, options.workspace.resolve())
        if check != saved:
            raise SystemExit("Saved layout did not match the requested Home and Intercom settings.")
        print("Verified the saved grouped Home layout and Intercom recorder.")
    else:
        print("Ready to replace the Home widgets with the clock and grouped shortcuts, enable voice commands, and add Record voice.")
