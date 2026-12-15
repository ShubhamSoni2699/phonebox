## Decision: A volume route for the Speaker card's slider (`POST /api/ha/volume/{id}`), on the Wi-Fi and USB lists
**Date:** 2026-12-04
**Agent:** Claude Opus 5.5 (Claude Code)
**Trigger:** Plan `docs/superpowers/plans/2026-12-04-home-server-pages.md`, Task 6: the Home music page's speaker card
shows the speaker's volume, and the owner wants to change it from the phone. The route is security-critical (a new
path on `Lan.AllowedOverLan`, which `UsbLink.Allowed` includes), so it waited for the owner. Asked whether to build it,
the owner answered: "build it but it is tailnet only rigth not public access".
**Answer to the owner's question (given in the session report):** not public, but not tailnet-only either. The route is
served where the phone's other routes are: the agent's Wi-Fi port (`lan.port`, default 8766, bound to every address,
TLS with the certificate the phone pinned at pairing, and the paired phone's key required), the USB tunnel port (the
app's key) and the loopback port for the computer's own pages. Anything that can reach the Wi-Fi port can try it: the
local network as well as the tailnet. It cannot be reached from the internet unless the owner forwards that port.
Without the phone's key the agent refuses it, as it refuses the play key's `/api/ha/toggle` already on the list. The
agent has no per-route network restriction; limiting the Wi-Fi listener to the tailnet (100.64.0.0/10) would be a
separate feature.
**Why the phone needs the path:** the panel runs on the phone and reaches the agent only over Wi-Fi or USB. The slider
cannot be built from existing routes: `/api/ha/toggle` only plays and pauses, and `/api/volume` is the computer's own
output volume.
**What changes in the security surface:**
  - The phone sends a speaker's entity id and a number, nothing else (`?value=0.4`, a plain decimal, invariant culture:
    no sign, exponent, comma or space; NaN and infinities refused). No body, no service name, no Home Assistant URL.
  - The agent sets it only for a `media_player.*` that a Speaker card (`ha-player`) on an enabled page lists with
    switching on. A switch grid's permission plays and pauses, nothing more. The option is off by default.
  - At most `ValueRateGate.PerSecond` (4) calls a second for one speaker, counted as `ha-volume:<id>` so a speaker never
    shares a count with a shortcut or an MQTT action. The panel sends only the value let go of: one request a drag.
  - Sent to Home Assistant (already a listed host): one `media_player.volume_set` with `{"entity_id", "volume_level"}`,
    the level rounded to two decimals, with the token from Settings › General.
  - Reaches the phone: `{}` or `{"error": <fixed text>}` with 400 (not a speaker, not 0–1), 403 (not allowed), 429 (too
    fast) or 502 (Home Assistant not set up, refused or silent). Exception messages stay in the agent log.
**Options considered:**
  1. **A volume route of its own, gated like the toggle** (`HaVolumeApi`, `HomeAssistant.SetVolumeAsync`). Pros: ids and
     a number only; the existing widget gate; one call to Home Assistant. Cons: one more path on the Wi-Fi list.
  2. **A generic Home Assistant service route.** Cons: the phone would name services and data, against "the phone sends
     ids, never commands".
  3. **No slider; the volume stays read-only.** Cons: the owner's request is not met.
**Decision made:** Option 1, built after the owner's go-ahead.
**Tests:** `HaVolumeGateTests` (25 cases) behind the real `RequestGate` on real loopback sockets (local, USB and Wi-Fi
ports, TLS) with a fake Home Assistant: a paired phone over Wi-Fi and USB; no key, wrong keys and the webhook key; a
foreign origin on the local and Wi-Fi ports; control off, a hidden page, a switch grid, an unlisted speaker; 1.5, -0.1,
NaN, Infinity, abc, 0,1, empty, missing, `light.desk`; the fifth call in a second; a Home Assistant failure; the
allow-list matching this route only. Ten deliberate breaks of the guards (permission, switch grid, rate, speaker check,
range, rounding, failure status, decimal comma, allow-list missing or too wide) each make a test fail.
**Risks accepted:** someone on the same Wi-Fi or tailnet who holds the phone's key could set the volume of a speaker
the owner allowed, a few times a second. That key already opens the play key and the rest of the panel's routes.
**Reversibility:** easy. Turn off **Allow switching from the phone** on the Speaker card (the route then refuses every
speaker), or remove the `HaVolumeApi.Map` line and the allow-list entry.
**Linked contracts updated:** none. `PRIVACY.md` (what Home Assistant receives) and `docs/PROJECTS.md` (the slider
follows the same switch as the play key) are updated in the same commit.
