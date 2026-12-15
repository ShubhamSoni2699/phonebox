## Recipe: new-setting

**Trigger:** the user asks for a new option under Settings (global, not a per-widget option), or to change a default.

### Checklist
- [ ] Model property with a default in `agent/PhoneBox.Agent/Config.cs` (in the right `*Config` class), with a `///`
      summary if the behaviour isn't obvious.
- [ ] Normalisation in `ConfigStore.Normalize`: `??= new()` for sections, whitelist strings, `Math.Clamp` numbers,
      `.Take(n)` lists, control characters stripped from tokens. **Migrate** old values instead of renaming (anti-drift #14).
- [ ] The same key and default in all three: `config.default.json`, `config.default.linux.json`, `config.default.macos.json`.
- [ ] UI in `agent/PhoneBox.Agent/settings.html`: a field with `data-bind="<section>.<key>"` and `data-i18n`, plus the
      client-side default list where the page fills missing keys (e.g. the `display` defaults near line 4974).
- [ ] Phone visibility decided: add it explicitly to `AgentConfig.ToPublic()` only if the panel needs it. Secrets
      never go there. If it's a secret, make it write-only (P5: `Redact` + `Keep*`).
- [ ] Panel default in `www/main.js` `DEFAULT_CFG` if the panel reads it before the first config arrives.
- [ ] Translations for the label (`s.<section>.<key>` keys in the settings dictionaries).
- [ ] Docs: `docs/GUIDE.md` (or `docs/PROJECTS.md`) if users need to know.
- [ ] Tests: default, normalisation of bad values, round trip, absence from `ToPublic()` if secret
      (`ConfigTests.cs` style with a real temp-file `ConfigStore`). A settings UI spec if the page changed (`settings-*.spec.js`).
- [ ] Evidence: `evidence/decisions/` for a schema change, renamed key or changed default.

### Template (real, `display.weekStart`)

```csharp
// Config.cs
public sealed class DisplayConfig
{
    …
    public string WeekStart { get; set; } = "monday";
}

// ConfigStore.Normalize
c.Display ??= new();
c.Display.WeekStart = c.Display.WeekStart is "auto" or "sunday" ? c.Display.WeekStart : "monday";
c.Display.IdleReturnSec = Math.Clamp(c.Display.IdleReturnSec, 0, 3600);
```

```json
// config.default.json, config.default.linux.json, config.default.macos.json (line 86)
"display": { "showSeconds": true, "weekStart": "monday", "idleReturnSec": 90, … }
```

```html
<!-- settings.html -->
<div class="field" style="max-width:420px"><label for="weekStart" data-i18n="s.display.weekStart">First day of the week</label>
  <select id="weekStart" data-bind="display.weekStart"><option value="monday" data-i18n="s.display.weekStart.monday">Monday</option><option value="sunday" data-i18n="s.display.weekStart.sunday">Sunday</option><option value="auto" data-i18n="s.display.weekStart.auto">Follow the display language</option></select></div>
```
