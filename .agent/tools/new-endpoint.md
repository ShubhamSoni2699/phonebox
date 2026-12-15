## Recipe: new-endpoint

**Trigger:** the user asks for a new agent API route (for the panel, the settings page, or webhooks).

### Checklist
- [ ] **Decide the audience first** and write it down:
      local only (settings page / scripts) · phone (USB + Wi-Fi) · webhook (Wi-Fi with the webhook key).
- [ ] Choose the path so prefix matching can't expose it by accident (ISSUE-003). Local-only helpers must not sit
      under an allow-listed prefix (`/api/obs`, `/api/widget`, `/api/projects`, `/api/discord`, …). Precedent: `/api/obs-test`.
- [ ] Map it in `agent/PhoneBox.Agent/Program.cs` near its feature's section, with a comment naming the widget/setting
      and "local only" or "phone" (P1/P2/P3).
- [ ] Phone route: add the exact path to `Lan.AllowedOverLan` (`agent/PhoneBox.Agent/Lan.cs`), which `UsbLink.Allowed`
      reuses. Prefer `path == "/api/x"` over `StartsWithSegments`. **Evidence entry required.**
- [ ] Phone input arrives as ids in the route or query, with data in the query string (no POST body from the phone,
      ADR-0005). Validate and bound everything.
- [ ] Control action: check the widget option with `cfg.Get().Widgets(enabledPagesOnly: true)` inside the service.
      Off by default.
- [ ] Errors: `{ error }` + status. The phone never sees exception text or configured commands (P12).
- [ ] Response headers for binary/images: `X-Content-Type-Options: nosniff`, a fitting `Cache-Control` (the gate
      sets `no-store` by default).
- [ ] Panel caller uses `api()` (P9). Mock the route in `tools/pages/demo.js`.
- [ ] Tests: an xUnit test of the service logic, plus a gate test proving the right listener can and the wrong one
      can't reach it (`BridgeGateTests.cs` style, real ports via `TestPorts`).
- [ ] `PRIVACY.md` row if the route makes the agent contact a new host.

### Template (real, `Program.cs`)

Phone read, gated by a widget:
```csharp
// Quotes for the Stocks widget: the watchlist comes from Config.Stocks.
app.MapGet("/api/stocks", (StockService stocks, ConfigStore cfg) =>
{
    if (!cfg.Get().Widgets(enabledPagesOnly: true).Any(w => w.Type == "stocks")) return Results.NotFound();
    var (quotes, updated, error) = stocks.Snapshot();
    return Results.Json(new { quotes, updated, error });
});
```

Phone action by id, error as value:
```csharp
app.MapPost("/api/apps/open", (string id, AppCatalog apps, CancellationToken ct) =>
    apps.Open(id, ct) is { } error ? Results.BadRequest(new { error }) : Results.Ok(new { ok = true }));
```

Local-only settings helper (deliberately outside an allow-listed prefix):
```csharp
// Settings › General › OBS › Test (local only: deliberately not under /api/obs, which the phone may reach over Wi-Fi)
app.MapPost("/api/obs-test", async (ObsConfig body) => Results.Json(new { result = await ObsMonitor.TestAsync(body.Url, body.Password) }));
```

Allow-list line (`Lan.cs`), exact match preferred:
```csharp
|| path == "/api/stocks" || path == "/api/stocks/minutes"
```
