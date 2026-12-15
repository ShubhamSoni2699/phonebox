## Recipe: new-ui-test

**Trigger:** any change visible in the panel (`www/`) or the settings page (`settings.html`), or a new widget.

### Checklist
- [ ] File: `tools/ui-tests/<feature>.spec.js`. Shared helpers go in a non-spec file (`time-progress.js`, `media.js`).
- [ ] Config through `localStorage` `cfg` **and** `pb-demo-config` in `page.addInitScript`. Agent data through
      `tools/pages/demo.js` only (add the mock there if the route is new).
- [ ] Native bridge calls: define a fake `window.Android` in the init script and record the calls. Also cover the
      no-bridge case (empty state).
- [ ] Time: `test.use({ timezoneId: 'UTC' })` + `page.clock.install(...)`. Never the real clock.
- [ ] Sizes: the default viewport is 780×360. Test upright at 360×780 when the widget has an `upright` layout.
- [ ] Locate by role/label (`getByRole('button', { name: '+250 ml' })`) or by `.w-<type>`.
- [ ] Studio: run with `display: { theme: 'studio', appearance: { style: 'studio' } }` when the look matters.
- [ ] Run: `cd tools/ui-tests && npx playwright test <feature>.spec.js syntax-level.spec.js`. The web server is
      started by `playwright.config.js` (builds `.ui-site/`, serves `:8781`).

### Template (real, `tools/ui-tests/water-intake.spec.js`, trimmed)

```js
const { test, expect } = require('@playwright/test');

test.use({ timezoneId: 'UTC' });

async function openWidget(page) {
  await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
  await page.addInitScript(() => {
    const config = JSON.stringify({
      display: { language: 'en' }, night: { enabled: false }, rules: [], shortcuts: [],
      pages: [{ id: 'wellness', title: 'Wellness', widgets: [{
        id: 'glass', type: 'water-intake', x: 0, y: 0, w: 4, h: 3,
        options: { goalMl: 600, reminderMinutes: 1 },
      }] }],
    });
    localStorage.setItem('cfg', config);
    localStorage.setItem('pb-demo-config', config);
    window.waterBuzzes = [];
    window.Android = { buzz: pattern => window.waterBuzzes.push(pattern), haptic() {} };
  });
  await page.goto('/panel/');
  const widget = page.locator('.w-water-intake');
  await expect(widget.getByRole('progressbar')).toBeVisible();
  return widget;
}

test('quick and custom amounts persist locally and reset at midnight', async ({ page }) => {
  const widget = await openWidget(page);
  await expect(widget.locator('.water-total')).toHaveText('0 ml / 600 ml');
  await widget.getByRole('button', { name: '+250 ml' }).click();
  // …
});
```
