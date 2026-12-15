## Recipe: new-project-source

**Trigger:** the user asks for a new project page or service (like Track-IT, Cadence, It's a Plan, AI dev platform,
Export Invoice), or new data from an existing one.

### Checklist
- [ ] Confirm read-only. Writes and actions are reserved (ADR-0009): stop and ask.
- [ ] Get the API shape from the service's source or docs, never by guessing field names. Note the version.
- [ ] Connection: add `public ProjectConnection <Name> { get; set; } = new();` to `Projects/ProjectsConfig.cs`, and
      extend `All()` (id + connection), `JsonNames` (camelCase property name) and `Normalize`.
- [ ] Reader `agent/PhoneBox.Agent/Projects/<Name>.cs`: view `sealed record`s, plus
      `public sealed class <Name>Reader(TimeProvider time, HttpMessageHandler? handler = null) : ProjectReader(time, "<id>", "<Display name>", [widget types], [route list], handler)`.
      Override `Settings`, `Interval`, `ReadViewAsync`, `ProbeAsync`, and `Authorization` if the service doesn't use Bearer.
- [ ] Route list: the **exact** GET paths, with `{key}` for one segment. MCP: list the read tools in `McpReadClient`.
- [ ] Register in `Program.cs`: `builder.Services.AddSingleton<IProjectReader, <Name>Reader>();`, and if its id
      differs from the config id, the mapping in `POST /api/settings/projects/{id}/test`.
- [ ] Fixtures: extend `agent/PhoneBox.Agent.Tests/Projects/Fixtures/make-fixtures.py`, then generate
      `Fixtures/<id>/*.json` (sample + empty). Use `.example` hosts only.
- [ ] Tests `agent/PhoneBox.Agent.Tests/Projects/<Name>Tests.cs`: sample view, empty view, 401 → `refused`,
      429 → `limited` with `Retry-After`, an off-list route refused before connecting, key redaction round trip.
- [ ] Widgets: `www/widgets/proj-<id>.js` (imported from `widgets/projects.js`) with
      `projectWidget('<id>', '<source>', title, glyph, render)` (P8), plus
      catalogue entries (category "Projects"), `WIDGET_ICONS`, `studio.css` rules, and strings in `locale-zz-projects.js`.
- [ ] Page template in `templates.json` with landscape **and** `upright` positions. Money pages use
      `{ money: true }` and start masked.
- [ ] Demo: `PROJECT_SAMPLES` / `PROJECT_EMPTY` entries in `tools/pages/demo.js`, `projectKeys` if it has settings.
- [ ] Settings page: a connection block (address, key write-only with `keySet`/`keyHint`, Key ends, Test connection).
- [ ] UI test: add the page to the `examples` map in `tools/ui-tests/projects.spec.js` (sample/empty/refused × both orientations).
- [ ] `PRIVACY.md`: host, what is sent, what reaches the phone, how to stop it. Also `docs/PROJECTS.md`.
- [ ] Evidence: `evidence/decisions/YYYY-MM-DD-<id>-source.md` (new outbound host, new key held).

### Template (real, `Projects/Cadence.cs`, trimmed)

```csharp
using System.Text.Json;

namespace PhoneBox.Agent.Projects;

public sealed record TodayView(int Done, int Total, bool CheckinDone, int Streak);
public sealed record CadenceView(IReadOnlyList<FocusItem> Top3, TodayView Today, /* … */ IReadOnlyList<ScoreWeek> Scorecard);

public sealed class CadenceReader(TimeProvider time, HttpMessageHandler? handler = null)
    : ProjectReader(time, "cadence", "Cadence", ["cd-top3", "cd-today", "cd-week", "cd-plate", "cd-goals", "cd-scorecard"], [], handler)
{
    protected override ProjectConnection Settings(AgentConfig cfg) => cfg.Projects.Cadence;
    public override TimeSpan Interval(DateTimeOffset now) => TimeSpan.FromMinutes(1);
    protected override void ConnectionChanged() { _rpc = null; _extras = null; }

    protected override async Task<object> ReadViewAsync(AgentConfig cfg, CancellationToken ct)
    {
        var rpc = _rpc ??= new(Client);
        var today = await DataAsync(rpc, "get_today", null, ct);
        var date = ProjectJson.Day(today.Text("date"));
        // … build the view with ProjectJson helpers: Text, Rows, Count, OptionalNumber, Short
        return new CadenceView(/* … */);
    }

    protected override async Task<ProjectTest> ProbeAsync(ProjectClient client, CancellationToken ct)
    {
        (await DataAsync(new McpReadClient(client), "get_today", null, ct)).Text("date");
        return new(true, "Connected to Cadence.");
    }
}
```

Panel side (real, `widgets/proj-cadence.js`):
```js
import { h, tp, tpv } from '../main.js';
import { W } from '../registry.js';
import { chip, lineList, projectWidget, ring } from './projects-kit.js';

const widget = (title, glyph, render) => projectWidget('cadence', 'cadence', title, glyph, render);
W['cd-today'] = widget('Today', 'sun', (v) => {
  const today = v.today;
  if (!today.total && !today.streak && !today.checkinDone) return null;
  return h('div', 'project-progress', ring(today.done, today.total), /* … */);
});
```

Template page (real, `templates.json`, first two widgets):
```json
{ "id": "cadence", "title": "Cadence", "icon": "☀️", "desc": "Today’s focus, the next seven days and goals.", "upright": true,
  "widgets": [
    { "type": "cd-top3", "x": 0, "y": 0, "w": 5, "h": 3, "upright": { "x": 0, "y": 0, "w": 6, "h": 3 } },
    { "type": "cd-today", "x": 5, "y": 0, "w": 3, "h": 3, "upright": { "x": 0, "y": 3, "w": 3, "h": 3 } } ] }
```
