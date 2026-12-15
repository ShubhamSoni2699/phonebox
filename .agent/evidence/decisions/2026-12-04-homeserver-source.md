## Decision: Read the home server's control center as a seventh project source (`homeserver`)
**Date:** 2026-12-04
**Agent:** Claude Opus 5.5 (Claude Code)
**Trigger:** The owner asked for two pages showing the home server's control center: one for resources, one for
application health. Plan `docs/superpowers/plans/2026-12-04-home-server-pages.md`, Task 3.
**What changes in the security surface:**
  - New outbound host: the owner's control center at the address typed in Settings › Projects (a tailnet name,
    `https://<host>:8449`). Nothing is read until both an address and a key are saved, and then only while an enabled
    page with an `hs-*` widget is on screen (ProjectsHub). The default configs carry `"homeServer": {}` (no address).
  - New key held: the control center's dashboard password. Stored in `config.json` under `projects.homeServer.key`;
    write-only like the other project keys (`ProjectsConfig.Redact` / `KeepKeys`, covered by
    `ProjectsConfigTests.TheHomeServerKeyIsWriteOnly`); never in `ToPublic()`, logs or the phone.
  - Sent: `Authorization: Basic base64("dashboard:" + key)` with six GETs (`/api/resources`, `/api/storage`,
    `/api/services`, `/api/docker`, `/api/backups`, `/api/applications`), one after another, every 30 s. No query
    strings, no writes. The route list excludes `/api/security`, `/api/system`, `/api/docker/stats`,
    `/api/backups/status` and every POST (`HomeServerTests.ARouteOutsideTheReadListIsRefusedBeforeConnecting`).
  - Reaches the phone: names, states and numbers only (`HomeServerView`). Unit names, addresses, links,
    `allowed_origins`, descriptions, interface and sensor names, disk devices, image names, container ids, error and
    reason codes and Tailscale details stay on the laptop (`HomeServerTests.NoUnitNamesAddressesOrLinksReachThePanel`).
**Options considered:**
  1. **A project source behind `ProjectClient`** (GET-only route list, HTTPS or loopback HTTP, 20 s, 4 MB). Pros: the
     existing gate, key handling, refusal states and on-screen-only polling. Cons: one more key to hold.
  2. **The control center's own web page in a web widget.** Pros: no agent code. Cons: the phone would hold the
     dashboard password and talk to the tailnet itself; no Studio look; breaks ADR-0005.
**Decision made:** Option 1.
**Risks accepted:** The control center's JSON can change shape; every field is read as optional, so a change shows as
"—" or "unknown" rather than an error.
**Reversibility:** easy. Clear the address or key in Settings › Projects; removing the source is one DI line, one
config property and the reader file.
**Linked contracts updated:** none (PRIVACY.md row and docs/PROJECTS.md come with Task 8).
