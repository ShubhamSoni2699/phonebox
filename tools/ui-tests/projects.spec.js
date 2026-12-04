const { test, expect } = require('@playwright/test');
const templates = require('../../agent/PhoneBox.Agent/templates.json');

const examples = {
  'trackit-stocks': ['.w-tk-today', '0.92%'],
  'trackit-cash': ['.w-tk-categories', 'Groceries'],
  aidev: ['.w-ad-waiting', 'Overdue'],
  cadence: ['.w-cd-week', 'Book train tickets'],
  itsaplan: ['.w-ip-cycle', 'Cycle 14'],
  'home-assistant': ['.w-ha-attention', '12%'],
  'export-invoice': ['.w-ei-ageing', 'Not due'],
  'home-server': ['.w-hs-vitals', '23%'],
  'home-server-health': ['.w-hs-apps', 'Forgejo'],
  'home-music': ['.w-ha-player', 'Night Drive'],
  'home-alerts': ['.w-ha-alerts', 'Backup'],
};

function samplePage(id, enabled = true) {
  const page = JSON.parse(JSON.stringify(templates.find((t) => t.id === id)));
  page.enabled = enabled;
  const picks = { 'ha-people': 'person.asha', 'ha-climate': 'sensor.office_temperature', 'ha-media': 'media_player.living_room', ha: 'light.desk',
    'ha-player': 'media_player.living_room', 'ha-alerts': ['automation.backup_failed', 'automation.disk_space_low', 'automation.dinner_call'] };
  page.widgets.forEach((w, i) => {
    w.id = id + '-' + i;
    if (picks[w.type]) w.options = { ...w.options, items: [].concat(picks[w.type]).map((pick) => ({ id: pick, control: false })) };
  });
  return page;
}

async function usePanel(page, pages, mode = '', language = null) {
  await page.addInitScript(([pages, language]) => {
    const display = { theme: 'studio', appearance: { style: 'studio' }, pageBar: 'dots', ...(language && { language }) };
    const config = { pages, display, night: { enabled: false }, rules: [], shortcuts: [] };
    localStorage.setItem('cfg', JSON.stringify(config));
    localStorage.setItem('pb-demo-config', JSON.stringify(config));
  }, [pages, language]);
  await page.goto('/panel/' + (mode ? '?sample=' + mode : ''));
}

for (const [id, [selector, text]] of Object.entries(examples)) {
  for (const [orientation, size] of [['landscape', { width: 780, height: 360 }], ['upright', { width: 360, height: 780 }]]) {
    for (const mode of ['sample', 'empty', 'refused']) {
      test(id + ' ' + orientation + ' ' + mode, async ({ page }) => {
        await page.setViewportSize(size);
        await usePanel(page, [samplePage(id)], mode);
        const widget = page.locator(selector);
        await expect(widget).toBeVisible();
        if (mode === 'sample') {
          await expect(widget).toContainText(text);
          if (id === 'aidev') await expect(page.locator('.w-ad-subs .st-meter.crit')).toHaveCount(1);
          if (id === 'trackit-stocks') {
            const monthly = page.locator('.w-tk-monthly');
            await expect(monthly.locator('.mr-c')).toHaveCount(11);
            await expect(monthly.getByText('Gain', { exact: true })).toBeVisible();
            await expect(monthly.getByText('Loss', { exact: true })).toBeVisible();
            const tickers = page.locator('.w-tk-holdings .n');
            expect(await tickers.evaluateAll(nodes => nodes.every(n => n.scrollWidth <= n.clientWidth + 1))).toBe(true);
          }
          if (id === 'trackit-cash') {
            const spending = page.locator('.w-tk-spend');
            await expect(spending.locator('.wk-c')).toHaveCount(7);
            await expect(spending.locator('.cur-m')).toHaveText('Today');
            await expect(page.locator('.w-tk-months .pair2')).toHaveCount(6);
            const categoryBar = widget.locator('.cbar i').first();
            await expect(categoryBar).toBeVisible();
            const balance = page.locator('.w-tk-balance');
            await expect(balance).toContainText('••4821');
            await expect(spending.locator('.st-hero .a-v')).toBeHidden();
            await balance.getByRole('button', { name: 'Show amounts for 10 minutes' }).click();
            await expect(spending.locator('.st-hero .a-v')).toHaveText('₹1,240');
            await expect(spending.locator('.st-hero .a-v')).toBeVisible();
            const widthsFit = await page.locator('.project-body').evaluateAll(bodies =>
              bodies.every(body => body.scrollWidth <= body.clientWidth + 1));
            expect(widthsFit).toBe(true);
          }
          if (id === 'export-invoice') await expect(widget.locator('.st-leg')).toHaveCount(5);
          if (id === 'home-assistant') {
            await expect(page.locator('.w-ha-people')).toContainText('Asha');
            await expect(page.locator('.w-ha-media')).toContainText('Night Drive');
            await expect(page.locator('.w-ha .ha-tile.can')).toHaveCount(0);
          }
          if (id === 'home-server') {
            await expect(page.locator('.w-hs-storage .hs-d')).toHaveCount(3);
            await expect(page.locator('.w-hs-storage .hs-d.shared')).toContainText('Shared');
            await expect(page.locator('.w-hs-status .hs-head')).toContainText('Critical');
          }
          if (id === 'home-server-health') {
            await expect(page.locator('.w-hs-apps .tile')).toHaveCount(6);
            await expect(page.locator('.w-hs-containers')).toContainText('Missing');
            await expect(page.locator('.w-hs-backups')).toContainText('Verified');
          }
          if (id === 'home-music') {
            await expect(widget).toContainText('Sam Rivera');
            await expect(widget.locator('.st-meter')).toHaveCount(1);
            await expect(widget.locator('.hp-key')).toHaveCount(0); // the picks leave control off
            await expect(page.locator('.w-ha .ha-tile.can')).toHaveCount(0);
          }
          if (id === 'home-alerts') {
            await expect(widget.locator('.st-r')).toHaveCount(3);
            await expect(page.locator('.w-hs-status .hs-head')).toContainText('Critical');
          }
        }
        if (mode !== 'sample') {
          const template = templates.find(t => t.id === id);
          const widgets = template.widgets.flatMap(w => w.type === 'stack' ? w.options.widgets : [w]);
          const cards = page.locator('.page .card:not(.w-stack)');
          await expect(cards).toHaveCount(widgets.length);
          for (const [index, { type }] of widgets.entries()) {
            const card = cards.nth(index);
            await expect(card).toHaveClass(new RegExp('\\bw-' + type + '\\b'));
            if (type === 'ha' && mode === 'empty') {
              // The two standard HA tiles retain the selected entity when its state is missing.
              await expect(card.locator('.ha-state')).toHaveText('—');
              await expect(card.locator('.can')).toHaveCount(0);
            } else if (mode === 'refused') {
              // Home Assistant's own token is set in Settings › General, the project keys in Settings › Projects
              const note = /^ha(-|$)/.test(type) ? 'Settings › General' : 'Settings › Projects';
              await expect(card).toContainText(note);
              if (type === 'ha') await expect(card.locator('.ha-tile')).toHaveCount(0);
              else await expect(card.locator('.project-body')).toBeEmpty();
            } else if (type === 'cd-week') {
              await expect(card.locator('.ag-d')).toHaveCount(7);
              await expect(card.getByText('Nothing planned', { exact: true })).toHaveCount(7);
            } else {
              await expect(card.locator('.project-empty')).toHaveText(/Nothing|No active cycle/);
            }
          }
          await expect(cards.locator('.amt')).toHaveCount(0);
        }
        const visible = page.locator('.page .project-widget');
        const fits = await visible.evaluateAll((nodes) => nodes.every((node) =>
          node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1));
        expect(fits).toBeTruthy();
        await expect(page.locator('.page').first()).not.toContainText(/\b(NaN|undefined|Infinity)\b/);
      });
    }
  }
}

test('server paths keep their own order in a right-to-left language', async ({ page }) => {
  await usePanel(page, [samplePage('home-server')], '', 'ar');
  const mount = page.locator('.w-hs-storage .n bdi').nth(2);
  await expect(mount).toHaveText('/srv/media');
  // the leading slash is drawn left of the path, where it belongs, not moved to the path's end
  const [slash, letter] = await mount.evaluate((node) => [0, 1].map((i) => {
    const range = document.createRange();
    range.setStart(node.firstChild, i);
    range.setEnd(node.firstChild, i + 1);
    return range.getBoundingClientRect().left;
  }));
  expect(slash).toBeLessThan(letter);
});

test.describe('touch portfolio chart', () => {
  test.use({ hasTouch: true });
  test('a tapped month stays readable after lifting the finger', async ({ page }) => {
    await usePanel(page, [samplePage('trackit-stocks')]);
    const stock = page.locator('.w-tk-today');
    await stock.getByRole('slider').tap({ position: { x: 2, y: 6 } });
    await expect(stock.locator('.tip')).toBeVisible();
    await expect(stock.locator('.tip')).toContainText('Jan 2026');
    await expect(stock.locator('.tip .a-v')).toBeHidden();
  });
});

test('inspect a portfolio month while amounts are masked or revealed', async ({ page }) => {
  await usePanel(page, [samplePage('trackit-stocks')]);
  const stock = page.locator('.w-tk-today');
  const chart = stock.getByRole('slider');
  await expect(chart).toBeVisible();
  await chart.hover({ position: { x: 2, y: 8 } });
  const readout = stock.locator('.tip');
  await expect(readout).toContainText('Jan 2026');
  await expect(readout.locator('.a-v')).toBeHidden();
  await stock.getByRole('button', { name: 'Show amounts for 10 minutes' }).click();
  await chart.focus();
  await chart.press('Home');
  await expect(readout.locator('.a-v')).toBeVisible();
  await expect(readout.locator('.a-v')).toHaveText('₹17.90 L');
  await chart.press('ArrowRight');
  await expect(readout).toContainText('Feb 2026');
  await stock.getByRole('button', { name: 'Hide amounts' }).click();
  await chart.click();
  await expect(readout).toBeVisible();
  await expect(readout.locator('.a-v')).toBeHidden();
});

test('money masks again after ten minutes and when the panel sleeps', async ({ page }) => {
  await page.clock.install();
  await usePanel(page, [samplePage('trackit-stocks')]);
  const main = page.locator('.w-tk-today');
  await expect(main.locator('.a-m').first()).toBeVisible();
  await expect(main.locator('.a-v').first()).toBeHidden();
  await expect(main).toContainText('0.92%');
  await main.getByRole('button', { name: 'Show amounts for 10 minutes' }).click();
  await expect(main.getByText('₹22.37 L')).toBeVisible();
  await page.clock.fastForward(10 * 60_000);
  await expect(main.locator('.a-v').first()).toBeHidden();
  await main.getByRole('button', { name: 'Show amounts for 10 minutes' }).click();
  await page.evaluate(() => { window.onAppPause(true); window.onAppPause(false); });
  await expect(main.locator('.a-v').first()).toBeHidden();
});

test('an agent disconnect keeps dimmed data and polling recovers in the panel', async ({ page }) => {
  await page.clock.install();
  await usePanel(page, [samplePage('trackit-stocks')]);
  await page.clock.runFor(2500);
  const stock = page.locator('.w-tk-today');
  await expect(stock).toContainText('0.92%');
  await page.evaluate(() => {
    const fetch = window.fetch;
    window.projectAgentOffline = true;
    window.fetch = (input, options) => window.projectAgentOffline && String(input).includes('/api/projects/')
      ? Promise.reject(new TypeError('offline')) : fetch(input, options);
  });
  await page.clock.fastForward(31000);
  await expect(stock.locator('.st-card')).toHaveClass(/st-stale/);
  await expect(stock).toContainText('0.92%');
  await page.evaluate(() => { window.projectAgentOffline = false; });
  await page.clock.fastForward(31000);
  await expect(stock.locator('.st-card')).not.toHaveClass(/st-stale/);
});

test('a project page off screen or disabled makes no snapshot requests', async ({ page }) => {
  await page.clock.install();
  await usePanel(page, [samplePage('home'), samplePage('trackit-stocks'), samplePage('export-invoice', false)]);
  await page.evaluate(() => {
    window.projectCalls = [];
    const fetch = window.fetch;
    window.fetch = (input, options) => {
      if (String(input).includes('/api/projects/')) window.projectCalls.push(String(input));
      return fetch(input, options);
    };
  });
  await page.clock.fastForward(31000);
  expect(await page.evaluate(() => window.projectCalls)).toEqual([]);
  await page.evaluate(async () => { (await import('/panel/main.js')).goPage(1, true); });
  await page.clock.fastForward(3000);
  expect(await page.evaluate(() => window.projectCalls)).toEqual(['/agent/api/projects/trackit-stocks']);
});
