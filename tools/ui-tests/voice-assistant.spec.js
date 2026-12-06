// The microphone privacy button on the grouped Home's top bar.
const {test, expect} = require('@playwright/test');

const ids = ['home', 'work', 'ai'];
const cfg = {
  pages: ids.map(id => ({id, title: id, enabled: true, widgets: id === 'home'
    ? [{id: 'pages', type: 'pagebuttons', x: 0, y: 0, w: 12, h: 6, options: {grouped: true, voiceControl: true}}] : []})),
  night: {enabled: false}, display: {idleReturnSec: 0}
};

// Each window.Android method gets the bridge key as its first argument (see grouped-home.spec.js).
async function open(page, withBridge = true) {
  await page.addInitScript(({cfg, withBridge}) => {
    localStorage.setItem('cfg', JSON.stringify(cfg));
    localStorage.setItem('pb-demo-config', JSON.stringify(cfg));
    window.priv = false;
    window.calls = [];
    if (withBridge) window.Android = {
      micPrivacy() { return window.priv; },
      setMicPrivacy(_key, on, src, req) { window.calls.push([on, src, req]); },
      canListen() { return true; }, listen() { return 7; }, cancelListening() {}, stopListening() {}
    };
  }, {cfg, withBridge});
  await page.goto('/panel/');
  await expect(page.locator('#homeNav')).toBeVisible();
}

test('privacy button toggles and shows the state', async ({page}) => {
  await open(page);
  const btn = page.getByRole('button', {name: 'Microphone privacy'});
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await btn.click();
  expect(await page.evaluate(() => window.calls)).toEqual([[true, 'panel', '']]);
  await page.evaluate(() => window.onMicPrivacy(true));
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
  await btn.click();
  expect(await page.evaluate(() => window.calls)).toEqual([[true, 'panel', ''], [false, 'panel', '']]);
  await page.evaluate(() => window.onMicPrivacy(false));
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
});

test('no privacy button without the bridge method', async ({page}) => {
  await open(page, false);
  await expect(page.getByRole('button', {name: 'Microphone privacy'})).toHaveCount(0);
});

test('privacy button fits at 610 x 320', async ({page}) => {
  await page.setViewportSize({width: 610, height: 320});
  await open(page);
  const btn = page.getByRole('button', {name: 'Microphone privacy'});
  await expect(btn).toBeVisible();
  const box = sel => page.locator(sel).first().boundingBox();
  const brand = await box('#homeNav .home-brand'), crumb = await box('#homeNav .home-crumb');
  const mic = await btn.boundingBox(), voice = await page.getByRole('button', {name: 'Voice command'}).boundingBox();
  const right = b => b.x + b.width;
  expect(right(brand)).toBeLessThanOrEqual(mic.x);
  expect(right(crumb)).toBeLessThanOrEqual(mic.x);
  expect(right(mic)).toBeLessThanOrEqual(voice.x);
  expect(right(voice)).toBeLessThanOrEqual(610);
});

test('the panel forwards the request id', async ({page}) => {
  await open(page);
  const send = (value, request) => page.evaluate(([value, request]) => window.onAgentStream('event',
    JSON.stringify({seq: 5, kind: 'mic-privacy', data: {value, request}, at: Date.now()})), [value, request]);
  await send('on', 'r1');
  await expect.poll(() => page.evaluate(() => window.calls)).toEqual([[true, 'laptop', 'r1']]);
  await send('off', 'r2'); // the computer never turns privacy off
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.calls)).toEqual([[true, 'laptop', 'r1']]);
});
