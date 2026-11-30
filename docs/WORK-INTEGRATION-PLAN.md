# Integrating five work services with PhoneBox

Give each project a dedicated read-only PhoneBox page. Import the five layouts from **Settings → Pages → Import**, choose the page file, then save. Switch projects from the panel's page navigation. Each layout has three headline tiles across the top and two wider detail lists below. The layouts can be imported now. All five readers publish summaries from local JSON exports, configured JSON APIs or fictional demo data. Cadence can also use its MCP read tool. Each page includes a heading, a landscape layout and a separate portrait layout. [Download the five-page layout](work-integrations-pages.json)

## Run the five pages

**Preview in a browser.** Run `python3 tools/demo-server.py` from the repository root and open `http://127.0.0.1:8790/panel/work.html`. The preview uses the real panel widgets and the same five readers as the desktop publisher. Use the page bar to switch projects. Resize to 780 × 360 for landscape or 360 × 780 for portrait. The preview uses fictional records.

**On the paired panel.** In Settings → Pages → Import, choose the five-page layout file. To append it on an existing installation, choose **Cancel** at the replace-all prompt. Review the pages before saving, especially if you previously imported an earlier version. On the computer running PhoneBox, use Python 3.9 or newer:

```sh
python3 extras/work-integrations/work.py --demo --watch
```

**Live exports.** Place one complete UTF-8 JSON snapshot per project in a directory on the agent computer. The following command reads all five and publishes the summaries to the local PhoneBox agent:

```sh
python3 extras/work-integrations/work.py --snapshot-dir /path/to/exports --watch
```

Use `--project cadence` to enable a single page, or repeat the flag for a subset. Use `--port` for a nondefault loopback port. Omit `--watch` for a one-shot check. A one-shot run reports failure if any selected source fails, and still processes the other projects. Run one publisher per selected project. Stop a demo publisher before switching that project to live data.

### Read directly from a service

Use `python3 extras/work-integrations/work.py --sources /path/to/sources.json --watch` on the desktop. The file selects which projects to enable. All five support read-only JSON endpoints. Cadence also supports Streamable HTTP MCP. Choose the installed read operation and the account, business or project scope from the service's own documentation. The example URLs, tool name and source fields below are placeholders.

```json
{
  "itsaplan": {
    "url": "https://plan.example.invalid/path-to-project-tasks",
    "tokenEnv": "PLAN_READ_TOKEN",
    "timezone": "Europe/London",
    "recordsPath": "data.tasks",
    "fields": {"id":"key","label":"title","state":"status","due":"dueDate","completedAt":"finishedAt"},
    "states": {"active":"open","done":"completed","archived":"cancelled"},
    "cursorParam": "cursor",
    "nextCursorPath": "data.nextCursor"
  },
  "cadence": {
    "url": "https://cadence.example.invalid/mcp",
    "transport": "mcp",
    "tokenEnv": "CADENCE_READ_TOKEN",
    "tool": "your_installed_read_tool",
    "arguments": {"calendar":"your-selected-calendar"},
    "recordsPath": "occurrences",
    "fields": {"id":"occurrenceId","label":"title","startsAt":"start"}
  }
}
```

Set the named environment variables to the service's read tokens on the desktop. HTTPS uses certificate verification. A service on loopback may use HTTP. The reader declines redirects. For each JSON source, `recordsPath` selects the array (`records` by default, or an empty string for a root array). Map fields from nested objects with dot paths. Fields already using the snapshot names pass through. `states` maps upstream state names to the reader's state values. Use the cursor options together when the source paginates. A missing or repeated cursor, oversized response, or failed page discards that read. Configure a non-paginated route only when it returns the complete selected scope.

For Cadence MCP, the reader initializes a session, calls the configured tool with the supplied arguments, and accepts structured content or a JSON text result. It supports JSON responses and server-sent event responses. Give it the read bearer and a tool that returns dated entries. Use `--project` to check each mapping against the installed service before enabling continuous refresh.

### Snapshot formats

Each file holds one selected collection, plan, calendar, business or development project. Every row needs a unique string `id`. For the four dated readers, optional root field `timezone` selects an IANA timezone from the desktop Python installation, with UTC as the default. Timestamps include a UTC offset or `Z`. Dates without times use `YYYY-MM-DD`. The examples define the bridge's input contract. A source exporter must map its installed version's fields and states to this contract.

| Filename | Example record | Scope and field rules |
| --- | --- | --- |
| `trackit.json` | `{"id":"1042","label":"Item 1042","status":"In review","updatedAt":"2026-11-30T09:42:00Z"}` | Current tracked records. Repeat `--attention` to select status names, case-insensitively. Default is “In review”. |
| `itsaplan.json` | `{"id":"t7","label":"Review release notes","state":"open","due":"2026-12-01"}` | States are `open`, `completed` and `cancelled`. Open tasks may have a date, timestamp or no due date. Completed tasks require `completedAt`. Root field `weekStart` accepts 0 for Monday through 6 for Sunday, default 0. |
| `cadence.json` | `{"id":"review-12-01","label":"Design review","startsAt":"2026-12-01T15:00:00Z"}` | Supply individual scheduled occurrences with distinct IDs. Expand recurrences in the exporter using Cadence's calendar rules. |
| `invoice.json` | `{"id":"42","reference":"INV-2042","state":"issued","balance":"25.50","paid":"75.00","due":"2026-11-28"}` | States are `draft`, `issued`, `paid` and `void`. Issued rows supply remaining balance and amount paid as nonnegative decimal strings or integers. An outstanding invoice needs a display reference. A missing due date still counts toward the outstanding total. |
| `aidev.json` | `{"id":"r9","label":"Build desktop agent","state":"waiting","stateSince":"2026-11-30T09:30:00Z"}` | Supply the current row per run. Use `queued`, `running`, `waiting`, `succeeded`, `failed` or `cancelled`. Include finished runs for the recent outcomes list. |

Wrap the records in a JSON object, for example:

```json
{"timezone":"UTC","records":[{"id":"t7","label":"Review release notes","state":"open","due":"2026-12-01"}]}
```

**Refresh and expiry.** Replace each snapshot atomically after a successful source read, including fresh empty arrays. Track-IT, It's a Plan and Cadence refresh every minute, Export Invoice every five minutes, and ai-dev-platform every 15 seconds. File-based tiles expire three intervals after the export's modification time. API-based tiles expire three intervals after the start of their successful fetch. Each page owns five keys. A reader validates the full snapshot before publishing. If an individual POST fails, the next successful cycle republishes all five. Empty collections show zero counts and descriptive list messages. Expired tiles show the panel's no-data state.

## Run the Track-IT page

Import the layout above in the desktop editor. On an existing installation, choose **Cancel** at the replace-all prompt to append pages, then keep the project pages you want and save. Track-IT includes a 💹 heading, three summary cards and two lists. In portrait it pairs the counts at the top and stacks the latest change and both lists beneath them.

From the repository root on the agent computer, populate the page with the mockup's fictional data:

```sh
python3 extras/work-integrations/trackit.py --demo --watch
```

For live data, have the source exporter write a complete UTF-8 snapshot for one collection every minute, including when the collection is empty. Replace the file atomically after each successful fetch. The snapshot format below is the reader's input contract. The upstream field mapping needs verification against your Track-IT installation.

```json
{"records":[{"id":"1042","label":"Item 1042","status":"In review","updatedAt":"2026-11-30T09:42:00+00:00"}]}
```

```sh
python3 extras/work-integrations/trackit.py --snapshot /path/to/trackit.json --attention "In review" --watch
```

Use one reader per page. Omit `--watch` for a single refresh. Repeat `--attention` for additional statuses. Recent changes use the desktop's local time. The reader publishes labels, states, counts and change times to the agent on loopback port 8765. Use `--port` for an isolated agent. Each value expires three minutes after the export file's modification time, so repeatedly reading an old export cannot keep it fresh. An invalid export leaves the last successful snapshot to expire. If delivery is interrupted after some tiles have updated, the next successful cycle republishes all five.

## What each project page shows

Read each row left to right in screen order. Each headline or list has its own widget. Counts cover the full selected scope, while lists show up to three entries. The titles below match the import file.

| Page | Top row · three headline tiles | Bottom row · two detail lists |
| --- | --- | --- |
| **Track-IT** | **Tracked items** counts current records in the selected collection. **Needs attention** counts records in the source states the owner flags for review. **Latest change** shows the newest record label with its current status. | **Items by status** shows counts by source status, grouping any overflow into “Other” so the breakdown adds up. **Recently changed** lists record labels and their source update times, newest first. |
| **It's a Plan** | **Due today** and **Overdue** count open tasks by deadline in the plan's timezone. **Completed this week** counts tasks completed since the start of the plan's week. | **Today's tasks** lists open tasks due today, ordered by due time. **Upcoming deadlines** lists the next open tasks due after today, with due dates. |
| **Cadence** | **Next up** shows the next scheduled entry with its local start time. **Remaining today** counts entries still to start today. **Next 7 days** counts future entries through the end of the sixth day after today. | **Today's agenda** lists the next entries still to start today with local times. **After today** lists the next entries from tomorrow onward with dates and times. Use occurrence dates for recurring entries. |
| **Export Invoice** | **Awaiting payment** counts issued invoices with an outstanding balance. **Overdue** counts the subset past due. **Partially paid** counts the subset with a payment and a remaining balance. An invoice may qualify for both subsets. | **Oldest overdue** lists invoice references and days past due, oldest first. **Due next** lists outstanding invoice references and due dates, starting today. |
| **ai-dev-platform** | **Running**, **Queued** and **Awaiting input** count distinct runs by current state for the selected project. Map each run to one current state. | **Runs needing input** lists short run references and when each started waiting, oldest first. **Recent outcomes** lists the last finished runs and their terminal status, newest first. |

The readers implement these metrics against the snapshot formats above. Verify Track-IT's record and status definitions, the plan's completion timestamps, Cadence's occurrence or due-date model, the invoice balance fields and localpilot's state timestamps in milestone 1. For Cadence installations exposing a dated queue, map the same windows to due times and label the lists as due entries in the page editor. If an optional metric lacks source support, mark that tile unavailable and document the missing field.

## Where the integration belongs

Run a small bridge on the desktop that runs the PhoneBox agent. Give it five independently enabled source adapters. Each adapter reads one owner's selected scope, calculates its page's five tiles from the same source snapshot, and publishes each tile to a stable key through the existing webhook API. All five pages use the existing **Pushed value** widget. The phone receives changes through its existing agent connection over USB or paired Wi-Fi.

| Component | Implementation responsibility |
| --- | --- |
| Source projects | Supply the supported read operation, the permissions it requires, and a sample result for the installed version. If a service has only a UI, add a narrow summary export in that project. Where a Home Kiosk reader already exists, check whether it exposes a supported, appropriately scoped summary that the bridge can reuse. |
| Snapshot publisher under `extras/work-integrations/` | Read selected files or configured endpoints, validate records, compute summaries and publish over loopback. API tokens stay in the desktop environment. A user service or scheduled task can supervise the same entry point. |
| PhoneBox agent | Accept the existing `POST /api/push/{key}?ttl=<seconds>`, persist the latest value, and distribute the change. The panel already recovers missed push events from a snapshot. |
| Five project layouts | Use the [page import](work-integrations-pages.json) as the mapping of widget titles, styles and keys. The landscape layout gives lists six columns each. Cadence gives its next event half the headline row. Every page has an explicit 6 × 12 portrait arrangement. |

A single desktop publisher keeps the PhoneBox webhook credential in one place. It also lets the owner install one adapter and add the others later. The Copilot CLI bridge demonstrates loopback posting and certificate-pinned delivery from another host. Its page export and the Webhooks guide provide working examples. [Bridge](copilot-cli-bridge.py) · [Page export](copilot-cli-page.json) · [Webhooks](GUIDE.md#webhooks)

## Milestone 1 — establish the five source contracts

The previous investigation identified a Home Kiosk integration plan for Track-IT, Export Invoice and It's a Plan, Cadence MCP at `/mcp` with distinct read/write bearer tokens, and a Python localpilot board with runners and It's a Plan coordination in ai-dev-platform. These are leads from the handoff. The five source repositories and live responses are unavailable in this checkout. In particular, Track-IT's record type and Cadence's scheduling semantics need confirmation.

For each installed version, inspect its documented client, route table or existing kiosk reader. Record the version, read operation and transport, credential scope, selected account/project, timezone, pagination, stable identifier, update semantics and rate limit. Capture sanitized fixtures for populated and empty results plus one auth or schema error. Compare the resulting metric with the source UI for the same scope and instant. Put those fixtures beside the corresponding adapter tests. A verified adapter can go live while another still needs a source change.

| Source and key prefix | Read and project | Acceptance check before enabling |
| --- | --- | --- |
| **Track-IT** · `work.trackit` | Start with the kiosk reader's definition of a tracked record. Select one configured collection. Show the most recently changed item's short display label and source status, selected by source update time with stable ID as tie-breaker. Allow a count-only display if labels are private. | Change two records in the opposite order from their listing order. The card follows the latest change. Check a collection with zero records and confirm whether archived records belong in the selection. |
| **It's a Plan** · `work.itsaplan` | Use the supported plan/work-item listing with a read-scoped key for the chosen plan. Read open deadlines and completion timestamps for the page. Map terminal states and interpret date-only deadlines in the plan's timezone. Items without a due date contribute to neither count. | A completed item due yesterday, an open one due yesterday and an open one due today give one overdue and one due today. Repeat across local midnight. Check key expiry and out-of-scope plans. |
| **Cadence** · `work.cadence` | Inspect the installed `docs/CONNECT.md` and `docs/MCP.md`. Initialize an MCP client using the read bearer, list tools, select a documented read tool for the configured scope and validate its result schema. If it exposes scheduled occurrences, show the next occurrence and its local time. If it exposes work queues, use its next-due entry and label the tile accordingly. Record the actual tool and metric before shipping. | Check a future entry, an empty schedule or queue, equal due times and an unsupported tool version. For a recurring schedule, compare the next occurrence across a timezone change with Cadence's own view. |
| **Export Invoice** · `work.invoice` | Start from the invoice summary/list used by the kiosk. Select one business and map its issued, voided and settled states. Proposed tile counts unpaid issued invoices past their due date. Use remaining balance for partially paid invoices if available. Offer an outstanding amount only if the source can supply exact decimal amounts grouped by currency. Default to counts. | Match the source for an overdue partially paid invoice, a paid one, a draft, a void and one due today. Cover two currencies and a multi-page listing. Displaying the card must never generate an invoice, PDF or export job. |
| **ai-dev-platform** · `work.aidev` | Inspect localpilot's board/runner read model. For the configured project, count distinct current runs that are active or awaiting input. Prefer its versioned status read or event feed with a startup snapshot. If localpilot only exposes internal storage, add a read-only status export there. | Check queued, running, waiting, failed and completed fixtures using the platform's actual states. A restarted runner and an older event must not resurrect finished work. Verify the card after bridge restart with a run already in progress. |

Use the upstream service's date or state definitions where they differ from these proposals and document the field mapping beside its fixture. A missing required field marks the source unavailable. It must never silently turn into a zero. Keep It's a Plan authoritative for deadlines and localpilot authoritative for execution. An upstream plan-item ID can identify the same work in both systems if both expose it. Each page can be calculated from its own source.

## End-to-end verification for a new source exporter

1. Verify the exporter’s read scope and capture a sanitized representative snapshot.
2. Run the matching reader once with `--project` and compare its five widgets with the source UI. The widget's age measures time since the agent received its last POST.
3. Exercise an empty snapshot, a stale file and recovery from an interrupted refresh. Check the paired phone in both orientations.

Example delivery for an invoice reader polling every five minutes. The same request can serve as the first fixture-based smoke check against an isolated agent.

```sh
curl --fail -X POST 'http://127.0.0.1:18765/api/push/work.invoice.overdue?ttl=900' \
  -H 'Content-Type: application/json' \
  -d '{"title":"Overdue","value":2,"sub":"Issued invoices","level":"warn"}'
```

Set that widget's `options.key` to `work.invoice.overdue` and its style to `big`. Inspect `GET /api/push/work.invoice.overdue` for the payload, receipt time and expiry, then verify the phone shows 2 in the Overdue tile. Stop the publisher and verify the card reaches its empty state at expiry. The isolated port comes from the development guide. [Agent setup](DEVELOPMENT.md#isolated-agent-runs) · [Widget implementation](../android/app/src/main/assets/www/widgets/basic.js) · [Push store](../agent/PhoneBox.Agent/PushStore.cs)

## Milestone 3 — run all five readers reliably

- **Scheduling.** Start Track-IT, It's a Plan and Cadence at 60 seconds, Export Invoice at five minutes and localpilot at 15 seconds. These are trial intervals subject to each provider's limits. Stagger starts and allow one in-flight read/publish cycle per project. Use one active bridge instance per target and key prefix. Bound request time and pagination so one busy provider cannot delay the other four.
- **Freshness.** Republish after every successful poll, even if the value is identical. Start with a TTL of three poll periods. A successful empty result publishes an explicit “None due” or “No active runs”. A transient failure leaves the last success visible with its age until expiry. Repeated failures never extend the TTL. Record the last successful source read and last successful push separately in local diagnostics.
- **Recovery.** Back off temporary failures with jitter and honor retry-after values. Surface auth, scope and schema failures distinctly in the bridge status. The webhook writes one key per request. If delivery stops halfway through a page, keep the individual widget receipt ages visible, mark the cycle incomplete locally and republish all five tiles from the next fresh snapshot. For event-driven adapters, reconcile periodically from the source snapshot and discard obsolete events using its sequence or revision. If ordering is unavailable, treat an event as a signal to fetch again.
- **Capacity.** Allocate 25 fixed keys (five per page) and check for collisions with the owner's existing pushed values during setup. The current store allows 200 keys, 64 KiB per request and 32 nesting levels. One compact payload per tile fits the normal push and reconnect paths. Values persist in `data.json` beside agent config, including across agent restarts. Select only data suitable for that file and for every paired panel.
- **Credentials and data.** Use local secret files readable by the bridge account or its OS credential store. Prefer loopback for PhoneBox delivery. A remote bridge uses the optional HTTPS listener, pinned certificate and separate webhook bearer. That bearer covers webhook routes across keys, so keep it with the publisher. For upstream HTTPS verify the server identity and avoid forwarding credentials across redirects. Use a read token for Cadence and the least privileged supported identity for each other source. Keep customer names, invoice documents, plan notes, prompts, logs and repository paths out of published values and diagnostics.
- **Rollout and removal.** Ship each adapter and its contract tests as an independent change after the first page works. Enable the source, compare all five tiles with the source UI, observe at least one refresh and run an outage/recovery check. To withdraw a source, stop its reader first, then delete its five owned push keys and remove its page. To withdraw the bridge, stop its supervisor, remove the five project pages and revoke its dedicated source credentials. Document the configured hosts, data sent, retained summaries and opt-out in the integration guide and privacy inventory.

## Milestone 4 — verify the five project pages

| Layer | Checks and completion evidence |
| --- | --- |
| Each reader | Run offline tests against milestone 1 fixtures, including malformed fields, failed later pages, permission loss and per-service edge cases. Check a failed read leaves the prior expiry untouched. A new account selection clears the previous scope's five keys before displaying results. |
| Publisher and agent | Use a temporary config and unused port. Test successful POST, service timeout, failed POST, TTL expiry, restart and clean recovery. Simulate simultaneous refreshes from two services. Interrupt a five-key publish and verify convergence after recovery. Remove one adapter and verify the other 20 keys and pre-existing owner keys survive. |
| Panel | Import all five project pages beside an existing page. Navigate to each by title and check its headline and detail widgets with populated, empty, missing and long values in both orientations. On the phone, disconnect during a change and reconnect over the owner's transport. Values on every page must match the agent snapshot. |
| Privacy and operations | Inspect the public config, exported page, push snapshot and bridge logs with recognizable dummy secrets and private fixture fields. Confirm only intended display data appears. Rotate a source token and recover that project's five widgets independently. Run the bridge through a desktop sleep/wake cycle. |

Use the repository's existing push and UI tests for regression coverage. Extend them only for new behavior. The bridge needs its own offline adapter tests. For the pages, start with the demo server and the existing push-events spec. Final acceptance is five enabled sources matching their own UI for the configured scope, an unattended refresh after restart, and independent recovery when any one source fails. [Development checks](DEVELOPMENT.md#checks) · [Push event tests](../agent/PhoneBox.Agent.Tests/PushEventTests.cs) · [Panel tests](../tools/ui-tests/push-events.spec.js)

## Follow-up if the owner needs actions

Choose the first action from actual page use, for example opening a configured plan on the desktop. A fixed destination can use a desktop-configured shortcut. A record mutation such as completing an item needs a separate design with a narrow agent operation, an opt-in per-widget control, a scoped write credential held on the desktop, and a server-side lookup of the selected ID and allowed action. Re-read source state before submitting, handle duplicate taps and ambiguous timeouts, and refresh the authoritative snapshot afterward. Review any new paired-phone route against the Home Assistant pattern, cover the public-config filter and document the new outbound data before release. [Home Assistant integration](HOME-ASSISTANT.md) · [Contribution rules](../CONTRIBUTING.md)
