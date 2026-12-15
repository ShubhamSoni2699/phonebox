## Recipe: new-widget

**Trigger:** the user asks for a new panel widget (a tile/card on a page), or a new variant of an existing one.

### Checklist
- [ ] Catalogue entry in `agent/PhoneBox.Agent/widgets.json`: `type` (kebab-case), `category`, `name`, `icon`,
      `desc`, default `w`/`h`, `minW`/`minH`, `options[]`. Append to the right category; project widgets go under "Projects".
- [ ] Widget module: add to an existing family file in `android/app/src/main/assets/www/widgets/` (`basic.js`,
      `pc.js`, `controls.js`…), or create `widgets/<family>.js` and add `import './widgets/<family>.js';` to the
      import block at the top of `www/main.js` (project widgets: `import './proj-<id>.js';` in `widgets/projects.js`).
      File names must match `^[A-Za-z0-9_.-]+$` (`PanelFiles.Resolve`). The csproj glob embeds them automatically.
- [ ] Registry: `W['<type>'] = { needs: [...], create(box, ctx) { … return { update(kind) {} }; } }`.
- [ ] Icon: add `'<type>': '<emoji>'` to `WIDGET_ICONS` in `www/main.js` (~line 1820).
- [ ] Styles: `style.css` for the base look. Studio overrides **only** in `studio.css`
      (`body[data-theme="studio"] .w-<type> …`).
- [ ] Text: `tp()`/`tpv()`/`t()` for every visible string, with translations in `i18n.js`/`locale-*.js`
      (`locale-zz-projects.js` for project widgets).
- [ ] If it calls the agent: a route (see `new-endpoint.md`) **and** a mock in `tools/pages/demo.js`, so the web demo
      and the UI tests render it.
- [ ] Empty state outside the app (no `window.Android`): render "nothing to show", never throw.
- [ ] Controls the computer? Then add a `bool` option (default `false`, e.g. `control`/`allowKill`) and check it in
      the agent with `Widgets(enabledPagesOnly: true)`.
- [ ] README widget count updated (checked by `python3 tools/check-release.py`).
- [ ] Optional: add it to a page in `agent/PhoneBox.Agent/templates.json`, with an `upright` position for portrait.
- [ ] Test: `tools/ui-tests/<type>.spec.js` (P14), plus xUnit if it adds agent logic.
- [ ] Run: `npx playwright test <type>.spec.js syntax-level.spec.js i18n-coverage.spec.js` and `python3 tools/check-release.py`.

### Template

`widgets.json` entry (real, `cd-today`):
```json
{
  "type": "cd-today",
  "category": "Projects",
  "name": "Today",
  "icon": "☀️",
  "desc": "Today · Cadence",
  "w": 3, "h": 3, "minW": 2, "minH": 1,
  "options": []
}
```
With an option (real, `processes`):
```json
"options": [{ "key": "allowKill", "label": "Allow ending processes from the phone", "type": "bool", "default": true }]
```

Widget module (real shape from `widgets/basic.js` `W.countdown`, trimmed):
```js
import { h, t, tp } from '../main.js';
import { W } from '../registry.js';

W.countdown = {
  needs: ['tick'],
  create(box, { o }) {
    const big = h('div', 'cd-v'), sub = h('div', 'cd-s');
    box.append(h('div', 'cd-l', o.label || tp('Countdown')), big, sub);
    if (/* bad option */ false) { big.textContent = '—'; sub.textContent = t('w.setDateFormat'); return {}; }
    return {
      update() {
        // recompute and set textContent only; never innerHTML
      },
    };
  },
};
```
