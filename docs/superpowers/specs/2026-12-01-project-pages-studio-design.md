# PhoneBox project pages and the Studio look: design

Approved 2026-12-01. The reviewed mock-ups, the full component gallery and the sample data live on the review page
(https://claude.ai/artifact/HEtRQQKs8uPHLepiuvBkNT, version 2); this file is the written record the plans argue from.

## Intent

PhoneBox (this fork of ersinkoc/phonebox) becomes the owner's daily glance at their own projects: one page per project,
read-only for now, drawn in one calm new look ("Studio") that also restyles the existing widgets. Actions come later,
in their own design, through one reserved route.

## Decided by the owner

- The PhoneBox agent runs on the laptop (`shubham-soni`). Home-server services are reached over Tailscale; Track-IT
  and Export Invoice over the internet.
- PhoneBox holds AI dev platform's full dashboard token. The agent uses it on two GET routes only; it never reaches
  the phone or a log.
- Money amounts start hidden. The eye on a money page shows them for 10 minutes; percentages always show.
- Track-IT is two pages, Stocks and Cash, with only what is worth checking daily. No SIPs (and no IPOs, capital
  gains, allocation or net worth).
- Home Kiosk is out: no page, and nothing is routed through its hub.
- Export Invoice is built and tested, then left hidden (its page is added turned off).

## Goals, non-goals, anti-goals

- Goals: seven pages (Track-IT Stocks, Track-IT Cash, AI dev platform, Cadence, It's a Plan, Home Assistant, Export
  Invoice), each answering one question; Studio as a theme and surface preset; keys only on the laptop.
- Non-goals this round: any write or action (Home Assistant control stays off too); a light Studio theme; an
  "all projects" page; upstream pull requests; the iOS companion.
- Anti-goals: a card that shows a guess (a 0 or NaN where the API failed); a key in a log, in `ToPublic()` or on the
  phone; calls to a service whose page is not on screen; running animations or blur.

## Approaches considered

| | Native sources + widgets (chosen) | Bridge script + Pushed value tiles | Each app's web page in a widget |
|---|---|---|---|
| Look | Purpose-built, one Studio look | One label and number per tile | Six apps' own looks, tiny text |
| Lists, charts | Yes | No | Whatever the app shows |
| Actions later | One guarded route each | Not possible | Inside each app |
| Keys | Agent config on the computer | A second script's environment | The phone's browser |
| Fork upkeep | Mostly new files | None | None |

Native sources won because Track-IT is a portfolio and cash book, not an issue tracker, and only purpose-built widgets
can show its returns and categories. This replaces the `ai/work` branch's draft (left untouched).

## Architecture

The panel never talks to a project. The agent holds the keys, reads a project only while one of its widgets is on an
enabled page and a phone has asked for it in the last 90 seconds, and returns a small display snapshot per source:

`GET /api/projects/{id}` → `{ id, state, at, note, keyEnds, data }` where `state` is `ok`, `loading`, `off`,
`unreachable`, `refused`, `limited` or `unreadable`, `at` is when `data` was last read successfully, and `data` is the
source's display view (or null). Stale = `state != ok` with data present: the card shows the last good data dimmed with
its time.

Every project client sends GET only (Cadence: MCP `initialize` plus read tools only), to a fixed route list, no
redirects, HTTPS or loopback/tailnet HTTP, 20 s timeout, 4 MB cap, ETag/If-None-Match, backoff on errors and on 429
(`Retry-After`).

Reserved for later: `POST /api/projects/{id}/actions/{name}`, an Allow actions option per widget, a confirm sheet,
separate write keys, request ids, a fresh read afterwards and an audit line.

## Sources

| Source id | Service | Address default | Key | Routes | Refresh while wanted |
|---|---|---|---|---|---|
| `trackit-stocks` | Track-IT Data API v1 | `https://track-it-3-0.vercel.app/api/v1` | `trk_live_` key, scopes stocks + cash, 1 year | `/stocks/analytics`, `/stocks/holdings`, `/me` | 5 min weekdays 09:15–15:30 IST, else 30 min |
| `trackit-cash` | same key | same | same | `/cash/dashboard`, `/cash/categories`, `/cash/transactions`, `/accounts`, `/me` | 15 min |
| `aidev` | AI dev platform local pilot | `https://home-server.<tailnet>.ts.net:8443` | full dashboard token (Bearer) | `/api/state?view=dashboard`, `/api/usage` | state 10 s, usage 60 s |
| `cadence` | Cadence MCP | `https://home-server.<tailnet>.ts.net:8452/mcp` | `cadence token create --name "PhoneBox" --access read` | tools `get_today`, `get_agenda`, `get_goals`, `get_scorecard` | today 60 s, rest 5 min |
| `itsaplan` | It's a Plan 1.11 | `https://home-server.<tailnet>.ts.net:8450/api` | API key (`x-api-key`), full permissions, 365 days | `/me`, `/projects`, `/issues`, `/notifications`, `/notifications/unread`, `/projects/{key}/initiatives`, `/cycles?status=planned` | 60 s |
| `ha` | Home Assistant (existing connection) | existing `homeAssistant.url` | existing long-lived token, non-admin user | `/api/states`, `/api/history/period` | states 60 s, history 10 min |
| `invoice` | Export Invoice | `https://api.exportinvoice.in` | `ek_live_` key, Read reports only (`Authorization: Bearer`) | `/v1/dashboard/facts?from&to` (April–March) | 15 min; no calls while its page is off |

The key's expiry comes from `/me` (Track-IT) or is typed in Settings (It's a Plan, Cadence, Export Invoice). The agent
warns 14 days before.

### Facts settled from each service's source (2026-12-01)

- It's a Plan 1.11 rows carry no state: open issues are read as two calls, `stateTypes=started` and
  `stateTypes=backlog,unstarted`. The active cycle comes from `/cycles?status=planned` (status `active`), with
  `progress {completed, canceled, total}`. `/me` answers `{ authenticated, user { id, name } }`.
- Track-IT's per-holding `todaysChange` is the position's change in ₹ today.
- Current Export Invoice facts include due-date ageing and a `receivables` summary. The panel uses the five
  due-date buckets and the reported overdue total. It also supports the older three-bucket report and labels
  its older balance as "Over 30 days".
- Cadence's read tools return `structuredContent { ok, data, summary }`. None of the four reports a waiting review,
  so the Today card does not show one.

### Derived figures

- Monthly return (Track-IT): Track-IT's `monthly.unrealisedPnl` is the month-end level (value − invested) and
  `monthly.currentValue` the month-end value, both for the trailing twelve months ending at `to`. A month's return is
  `(U[m] − U[m−1] + R[m]) / V[m−1]` where `R` is `monthly.realisedPnl` (booked in that month). The first month has no
  opening value, so the chart shows eleven bars: ten full months and this month so far. Periods arrive as `yyyy-MM` or
  `MMM yyyy`; both are read.
- Spending windows are rolling: today, last 7 days, last 30 days (so the Cash page is full on the 1st). Categories use
  30 days; a widget option switches them to the calendar month.

## Pages and widgets

Sizes are landscape cells on the 12 × 6 grid; every template also carries an upright (6 × 12) position per widget.

| Page (accent) | Widget type | Shows | Size |
|---|---|---|---|
| Track-IT Stocks (#0e9fb3) | `tk-today` | Value, today's return ₹ and %, session (live / close), 12-month line | 5 × 3 |
| | `tk-returns` | XIRR, total return ₹ and % on invested, last month's return | 4 × 3 |
| | `tk-movers` | Holdings that moved most today, up or down, % and ₹ | 3 × 6 |
| | `tk-monthly` | Monthly returns as gain/loss bars in %, latest labelled | 6 × 3 |
| | `tk-holdings` | Largest positions with total return | 3 × 3 |
| Track-IT Cash (#0e9fb3) | `tk-spend` | Spent today, 7 and 30 days; a bar per day for 7 days | 5 × 3 |
| | `tk-categories` | Every category over 30 days, % and ₹, bar scaled to the biggest | 4 × 6 |
| | `tk-recent` | Latest transactions: category, amount, day, account ••last4 | 3 × 6 |
| | `tk-balance` | Cash across accounts, each by last four digits | 2 × 3 |
| | `tk-months` | Income vs spending for six months, last month's saving rate | 3 × 3 |
| AI dev platform (#9887ef) | `ad-autopilot` | Each project's mode and what it runs now | 4 × 3 |
| | `ad-waiting` | Pending decisions, overdue first | 4 × 3 |
| | `ad-running` | Jobs in progress against 3 parallel slots | 4 × 3 |
| | `ad-queue` + `ad-shipped` | Smart Stack: ready/blocked/done-today counts and next tasks; today's finished tasks | 4 × 3 |
| | `ad-subs` | Each account's 5-hour and weekly use with resets; runs in 24 h when no usage is reported | 4 × 6 |
| Cadence (#e76624) | `cd-top3` | Today's three focus items, ticked when done, with source | 5 × 3 |
| | `cd-today` | Progress ring, tonight's check-in, streak | 3 × 3 |
| | `cd-week` | Next 7 days: todos and It's a Plan due dates; empty days say so | 4 × 6 |
| | `cd-plate` | Must do, in progress, leftovers with how often they moved | 5 × 3 |
| | `cd-goals` + `cd-scorecard` | Smart Stack: goals with pace mark, behind first; check-in averages by week | 3 × 3 |
| It's a Plan (#338ced) | `ip-counts` | Late, due today, urgent, in progress, next 7 days (assigned to me) | 6 × 2 |
| | `ip-today` | Late, today and in-progress issues with priority, key, due label | 6 × 4 |
| | `ip-cycle` | Active cycle, days left, completed of total | 3 × 2 |
| | `ip-inbox` | Unread mentions, assignments, comments, status changes | 3 × 4 |
| | `ip-projects` | Open and late issues per project | 3 × 2 |
| | `ip-initiatives` | Initiatives due in 14 days with health and progress | 6 × 2 |
| Home Assistant (#d28e05) | `ha-people` | Who is home, since when | 3 × 2 |
| | `ha-climate` | Indoor temperature and humidity with a 24-hour line, and outside | 3 × 2 |
| | `ha-media` | What's playing where, with volume; no controls | 6 × 2 |
| | `ha` (existing) ×2 | Lights and switches (control off); sensors | 8 × 2 each |
| | `ha-attention` | Updates, low batteries, unavailable devices, last backup | 4 × 4 |
| Export Invoice (#e24d8b, hidden) | `ei-month` | The month's total and change on last month; FY so far | 4 × 3 |
| | `ei-receivables` | Outstanding and overdue, amount and count | 4 × 3 |
| | `ei-ageing` | Due-date ageing or invoice-age buckets as one share bar | 4 × 3 |
| | `ei-year` | Invoiced each month since April, GST and export stacked | 6 × 3 |
| | `ei-recent` | Number, customer (shortened), amount, paid state | 6 × 3 |

That is 37 new widget types. Money pages (Stocks, Cash, Export Invoice) mask every amount as `₹ ••••` until the eye
is tapped; shown amounts hide again after 10 minutes or when the panel sleeps.

## Studio

- Theme `studio` under Display › Theme and surface preset `studio` under Appearance; becomes the owner's default, the
  old themes stay. Upstream `style.css` is not edited: everything lives in `www/studio.css` keyed on
  `body[data-theme="studio"]` plus the `st-*` component classes.
- Tokens: `--bg #101317`, `--s1 #171b21` (card), `--s2 #1d222a`, `--s3 #252b34`, `--line #262c35`, `--line2 #333a46`,
  `--ink #e8ecf1`, `--ink2 #c4cbd5`, `--muted #98a1ae`, `--dim #7d8694`. Status (marks only, always with a word or
  glyph): good `#0aac23`, warn `#fbb315`, serious `#f18a59`, crit `#dc3c3d`. Data, in this order, never cycled:
  `#338ced`, `#e76624`, `#00a888`. Project accents as in the page table.
- Type: Instrument Sans (variable, wdth + wght), bundled, SIL OFL; tabular numerals; nothing below 10.5 px. Hero
  26–46 px/500, stat 18–26 px/500, card title 12 px/600 sentence case, row 12.5 px, key/ticker 80 % width/600,
  meta 11 px/500.
- Shape: cards radius 14, tiles 10, chips 5, pills round; 8 px gap; card padding 9 × 11; 1 px hairlines; no shadows,
  no blur, no running animations; WebView 83 fallbacks for `color-mix` and container units.
- Components: `st-card`, `st-hero`/`st-d`, `kpi`, `st-r`/`st-r2`, `st-pill`/`pr`, `st-meter` (20 steps, amber ≥ 70 %,
  red ≥ 90 %, `.warn`/`.crit`), `st-share`, `mr` (gain/loss bars), `ct` (category rows), `st-ring`, `st-spark`,
  `st-bars`, `ag-d`, `st-chip`/`st-badge`/`due`, `tile`, `.masked`, Smart Stack in Studio, `sheet`, page dots,
  and five states: loading, nothing to show, stale (dimmed, with time), refused key (what to fix), not connected.
- Existing widgets most seen get targeted Studio rules: clock, weather, now playing, AI quotas, AI sessions, GitHub,
  metric tiles, calendar, shortcut keys, notifications, pushed values.

## Keys and privacy

Keys live in the agent's `config.json` under `projects` beside the Home Assistant token, never in `ToPublic()`, never
in a log line or error text, and are write-only in Settings (shown as "saved, ends …a1b2"). What reaches the phone:

| Project | Reaches the phone |
|---|---|
| Track-IT | Values, returns, tickers, spending by category, recent transactions (no notes exist in the API); amounts masked |
| AI dev platform | Project names, short task titles, account labels, usage |
| Cadence | Titles of non-private todos and goals, counts, streak |
| It's a Plan | Issue keys, titles, due labels, notification lines |
| Home Assistant | Only entities picked in a widget, plus attention counts and short names |
| Export Invoice | Totals, ageing, recent invoices with shortened customer names; amounts masked |

## Calls made for the owner (correct any)

Studio is the default theme and preset; sentence-case titles in Instrument Sans everywhere; addresses default to the
tailnet; the panel polls `/api/projects/{id}` instead of a new stream event (simpler, same behaviour); Smart Stacks for
queue + shipped and goals + scorecard; page order as listed above.

## Risks

Upstream moves fast (new files carry the change; merge upstream weekly). Laptop off the tailnet (cards keep the last
numbers with an "as of" time). An API changes, as It's a Plan did from 1.7 to 1.11 (fixture tests; the card says it
can't read the answer instead of showing a wrong number). Rate limits (polling only while on screen, ETags; Track-IT
stays near 600 of 5,000 calls a day). Old phones (no blur, no running animation, WebView 83 fallbacks).
