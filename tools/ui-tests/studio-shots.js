// Before/after screenshots of the most-seen templates in the default and Studio themes, landscape and upright.
// Run the demo server first (python tools/demo-server.py), then: node tools/ui-tests/studio-shots.js [template…]
// The pictures land in ui-shots/studio/ (not committed).
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const out = path.join(root, 'ui-shots', 'studio');
const base = process.env.PANEL_URL || 'http://127.0.0.1:8790/panel/';
const templates = JSON.parse(fs.readFileSync(path.join(root, 'agent', 'PhoneBox.Agent', 'templates.json'), 'utf8'));
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ['home', 'ai', 'work', 'planner', 'deck', 'feeds'];
const sizes = { landscape: { width: 780, height: 360 }, upright: { width: 360, height: 780 } };

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  for (const id of wanted) {
    const t = templates.find((x) => x.id === id);
    if (!t) { console.warn('no template', id); continue; }
    for (const [orientation, viewport] of Object.entries(sizes)) {
      for (const theme of ['default', 'studio']) {
        const page = await browser.newPage({ viewport });
        const config = JSON.stringify({
          night: { enabled: false }, rules: [], shortcuts: [],
          display: { theme, orientation: 'auto', ...(theme === 'studio' ? { appearance: { style: 'studio' } } : {}) },
          pages: [{ id: t.id, title: t.title, icon: t.icon, widgets: t.widgets.map((w, i) => ({ id: 'w' + i, ...w })) }],
        });
        await page.addInitScript((c) => { localStorage.setItem('cfg', c); localStorage.setItem('pb-demo-config', c); }, config);
        await page.goto(base);
        await page.waitForTimeout(2500); // demo data, weather and fonts settle
        const file = path.join(out, `${id}-${orientation}-${theme}.png`);
        await page.screenshot({ path: file });
        await page.close();
        console.log(file);
      }
    }
  }
  await browser.close();
})();
