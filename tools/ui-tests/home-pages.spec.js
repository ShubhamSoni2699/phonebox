// The owner's home pages in the Studio theme: a clock that fills a full-width card, shortcut grids that leave keys out,
// the intercom keys, the speaker card and the alerts list.
const { test, expect } = require('@playwright/test');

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
