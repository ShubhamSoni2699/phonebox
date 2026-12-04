// The owner's home pages in the Studio theme: a clock that fills a full-width card, shortcut grids that leave keys out,
// the intercom keys, the speaker card and the alerts list.
const { test, expect } = require('@playwright/test');
const templates = require('../../agent/PhoneBox.Agent/templates.json');

function configFor(pages, extra = {}) {
  return {
    night: { enabled: false }, rules: [], shortcuts: [],
    weather: { city: 'Tallinn', lat: 59.437, lon: 24.745, unit: 'celsius', model: '' },
    display: { theme: 'studio', orientation: 'auto', idleReturnSec: 0, pageBar: 'dots', appearance: { style: 'studio' } },
    pages,
    ...extra,
  };
}

async function open(page, config) {
  await page.addInitScript((c) => {
    localStorage.setItem('cfg', c);
    localStorage.setItem('pb-demo-config', c);
  }, JSON.stringify(config));
  await page.goto('/panel/');
  await expect(page.locator('.page .w').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const boxes = (...locators) => Promise.all(locators.map((l) => l.boundingBox()));
const fitsIn = (locator) => locator.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);

test('a full-width Studio clock fills its card with date and weather beside the time', async ({ page }) => {
  await open(page, configFor([{ id: 'home', title: 'Home', widgets: [{ id: 'c', type: 'clock', x: 0, y: 0, w: 12, h: 4 }] }]));
  const card = page.locator('.w-clock');
  await expect(card.locator('.wx-temp')).not.toBeEmpty();
  const [c, time, date, wx] = await boxes(card, card.locator('.clock'), card.locator('.date'), card.locator('.wx'));
  expect(time.height, 'the time fills at least half the card').toBeGreaterThanOrEqual(0.5 * c.height);
  expect(date.x, 'the date sits right of the time').toBeGreaterThanOrEqual(time.x + time.width);
  expect(wx.x, 'the weather sits right of the time').toBeGreaterThanOrEqual(time.x + time.width);
  expect(await fitsIn(card)).toBe(true);
});

test('an upright Studio clock keeps the date under the time', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page, configFor([{ id: 'home', title: 'Home', widgets: [
    { id: 'c', type: 'clock', x: 0, y: 0, w: 12, h: 4, upright: { x: 0, y: 0, w: 6, h: 4 } },
  ] }]));
  const card = page.locator('.w-clock');
  await expect(card.locator('.date')).not.toBeEmpty();
  const [time, date] = await boxes(card.locator('.clock'), card.locator('.date'));
  expect(date.y, 'the date sits under the time').toBeGreaterThanOrEqual(time.y + time.height - 1);
  expect(await fitsIn(card)).toBe(true);
});

const shortcutsFor = (labels) => labels.map((label) => ({ id: label.toLowerCase(), label, icon: '•', color: '#6b7280', cmd: 'echo' }));

test('a shortcut grid leaves out hidden keys and still shows new ones', async ({ page }) => {
  const deck = (labels) => configFor([{ id: 'deck', title: 'Shortcuts', widgets: [
    { id: 'g', type: 'shortcuts', x: 0, y: 0, w: 12, h: 6, options: { columns: 4, hide: ['c'] } },
  ] }], { shortcuts: shortcutsFor(labels) });
  await open(page, deck(['A', 'B', 'C', 'D']));
  await expect(page.locator('.w-shortcuts .k-label')).toHaveText(['A', 'B', 'D']);
  // the grid names what it leaves out, so a shortcut added later shows up without editing the grid
  await open(page, deck(['A', 'B', 'C', 'D', 'E']));
  await expect(page.locator('.w-shortcuts .k-label')).toHaveText(['A', 'B', 'D', 'E']);
});

// A page as Settings adds it from its template, with entities picked the way the owner's setup picks them.
function templatePage(id, edit = () => {}) {
  const page = JSON.parse(JSON.stringify(templates.find((t) => t.id === id)));
  page.enabled = true;
  page.widgets.forEach((w, i) => { w.id = `${id}-${i}`; w.options = { ...w.options }; edit(w); });
  return page;
}
const picks = (...ids) => ids.map((id) => ({ id, control: false }));

test('the intercom page shows only its announcement keys', async ({ page }) => {
  const intercom = templatePage('home-intercom', (w) => {
    if (w.type === 'shortcuts') w.options.ids = ['dinner', 'door'];
    if (w.type === 'ha-player') w.options.items = picks('media_player.living_room');
    if (w.type === 'ha-alerts') w.options.items = picks('automation.dinner_call');
  });
  await open(page, configFor([intercom], { shortcuts: shortcutsFor(['Dinner', 'Terminal', 'Door', 'Files']) }));
  await expect(page.locator('.w-shortcuts .k-label')).toHaveText(['Dinner', 'Door']);
  await expect(page.locator('.w-ha-alerts .st-t')).toHaveText('Recent announcements');
  await expect(page.locator('.w-ha-player')).toContainText('Night Drive');
});

test('the speaker card plays and pauses only when its widget allows it', async ({ page }) => {
  const music = (control) => configFor([templatePage('home-music', (w) => {
    if (w.type === 'ha-player') w.options.items = [{ id: 'media_player.living_room', control }];
  })]);
  await open(page, music(false));
  const card = page.locator('.w-ha-player');
  await expect(card).toContainText('Night Drive');
  await expect(card.locator('.hp-vol')).toHaveText('28%');
  await expect(card.locator('.hp-vol')).toHaveAttribute('title', 'Volume 28%');
  await expect(card.locator('.hp-key')).toHaveCount(0);

  await open(page, music(true));
  await page.evaluate(() => {
    window.haPosts = [];
    const fetch = window.fetch;
    window.fetch = (input, options) => {
      if (options?.method === 'POST') window.haPosts.push(String(input));
      return fetch(input, options);
    };
  });
  await card.getByRole('button', { name: 'Pause' }).click();
  await expect.poll(() => page.evaluate(() => window.haPosts)).toEqual([expect.stringMatching(/\/ha\/toggle\/media_player\.living_room$/)]);
  // the card reads the speaker again a moment later and shows what it now does
  await expect(card.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(card.locator('.st-pill')).toHaveText('Paused');
});

// The owner's counts: six music keys, three podcast keys, three readings. A Studio tile used to need 70 px, more than a
// two-row card or a narrow phone gives, and the grid cut the last row off.
test('the Home music switch grids show every tile whole, landscape and upright', async ({ page }) => {
  const music = templatePage('home-music', (w) => {
    const ids = { Music: ['script.play_music', 'script.calm_music', 'script.music_for_an_hour', 'script.stop_music', 'light.desk', 'switch.coffee'],
      Podcasts: ['script.play_podcast', 'script.latest_episode', 'light.ceiling'],
      Now: ['input_select.music_mode', 'timer.music_hour', 'sensor.window_battery'] }[w.options.title];
    if (ids) w.options.items = picks(...ids);
  });
  for (const viewport of [{ width: 780, height: 360 }, { width: 360, height: 780 }, { width: 412, height: 860 }]) {
    await page.setViewportSize(viewport);
    await open(page, configFor([music]));
    await expect(page.locator('.w-ha .ha-tile')).toHaveCount(12);
    await expect(page.locator('.w-ha .ha-tile .ha-state').first()).not.toBeEmpty();
    const cut = await page.locator('.w-ha').evaluateAll((cards) => cards.flatMap((card) => {
      const grid = card.querySelector('.ha-grid').getBoundingClientRect();
      return [...card.querySelectorAll('.ha-tile')]
        .filter((tile) => tile.getBoundingClientRect().bottom > grid.bottom + 1 || tile.scrollHeight > tile.clientHeight + 1)
        .map((tile) => tile.querySelector('.ha-name').textContent);
    }));
    expect(cut, `tiles cut off at ${viewport.width}×${viewport.height}`).toEqual([]);
  }
});

test('alerts show the newest first and count the last day', async ({ page }) => {
  const alerts = templatePage('home-alerts', (w) => {
    if (w.type === 'ha-alerts') w.options.items = picks('automation.dinner_call', 'automation.disk_space_low', 'automation.backup_failed');
  });
  await open(page, configFor([alerts]));
  const card = page.locator('.w-ha-alerts');
  await expect(card.locator('.st-r .n')).toHaveText(['Backup failed', 'Disk space low', 'Dinner call']);
  await expect(card.locator('.st-r').last()).toContainText('Never');
  await expect(card.locator('.st-r.recent')).toHaveCount(1);
  await expect(card.locator('.project-meta')).toHaveText('1 in the last day');
});
