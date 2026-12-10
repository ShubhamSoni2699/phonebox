// The panel's moments (main.js moment() and haptic()): which events play a sound and vibrate, under the owner's
// Settings › Display › Sounds and vibration. The phone bridge is faked: each vibration pattern lands in window.__buzz,
// and audio-stub.js records each tone that starts.
const { test, expect } = require('@playwright/test');
const { stubAudio } = require('./audio-stub');

const NOON = new Date(2026, 0, 1, 12, 0, 0);
const G6 = 1568; // the approval sound's note (rounded)

async function load(page, { sounds, night = { enabled: false } } = {}) {
  await stubAudio(page);
  await page.addInitScript(({ s, n }) => {
    window.__buzz = [];
    window.Android = { battery: () => '{}', transport: () => 'usb', version: () => 'test', haptic() { window.__buzz.push('haptic'); },
      buzz: (key, p) => window.__buzz.push(p), setBrightness() {}, setVolumeKeys() {}, is24Hour: () => true };
    const config = JSON.stringify({ night: n, rules: [], shortcuts: [], display: { idleReturnSec: 0 }, ...(s ? { sounds: s } : {}),
      pages: [{ id: 'p', title: 'P', widgets: [] }] });
    localStorage.setItem('cfg', config);
    localStorage.setItem('pb-demo-config', config);
  }, { s: sounds || null, n: night });
  await page.goto('/panel/');
  await page.evaluate(() => import('/panel/main.js'));
}

// forget what the panel did while it started
const reset = (page) => page.evaluate(() => { window.__buzz = []; window.__tones = []; });
const buzzes = (page) => page.evaluate(() => window.__buzz);
const tones = (page) => page.evaluate(() => window.__tones);

// sessions that move through the given states together, as one work poll would report them
const sessions = (page, ids, ...states) => page.evaluate(async ({ ids, states }) => {
  const { notifyTransitions } = await import('/panel/main.js');
  for (const status of states) notifyTransitions(ids.map((id) => ({ id, name: id, status, waitingFor: status === 'waiting' ? 'permission prompt' : null })));
}, { ids, states });

const finishOne = (page) => sessions(page, ['claude:one'], 'busy', 'idle');
const tap = (page) => page.evaluate(async () => (await import('/panel/main.js')).haptic());
const ask = (page, highRisk = false) => page.evaluate((highRisk) => window.PhoneBoxDemo.ask({ tool: 'Run a command', detail: 'ls -la', description: '', project: 'p', highRisk }), highRisk);

test('a finished session plays done once with its vibration', async ({ page }) => {
  await load(page);
  await reset(page);
  await sessions(page, ['claude:a', 'claude:b', 'claude:c'], 'busy', 'idle');
  expect(await buzzes(page)).toEqual(['0,70,110,70']);
  expect(await tones(page)).toHaveLength(6); // the six notes of the done sound, once
});

test('an approval card and its waiting session give one sound', async ({ page }) => {
  await load(page);
  await sessions(page, ['claude:demo'], 'busy');
  await reset(page);
  await ask(page);
  await expect(page.locator('#approval')).toBeVisible();
  await page.clock.setFixedTime(new Date(Date.now() + 4000));
  await sessions(page, ['claude:demo'], 'waiting');
  expect(await buzzes(page)).toEqual(['0,90,90,90,90,160']);
  expect((await tones(page)).filter((x) => Math.round(x.freq) === G6)).toHaveLength(3); // three beeps, once
});

test('a distinct approval sounds even just after the previous card', async ({ page }) => {
  await load(page);
  await page.clock.setFixedTime(NOON);
  await ask(page);
  await expect(page.locator('#approval')).toBeVisible();
  await page.locator('#apDeny').click();
  await expect(page.locator('#approval')).toBeHidden();
  await reset(page);
  await ask(page);
  await expect(page.locator('#approval')).toBeVisible();
  expect(await buzzes(page)).toContain('0,90,90,90,90,160');
});

test('an explicit volume below the minimum clamps to ten', async ({ page }) => {
  await load(page, { sounds: { volume: 0 } });
  expect(await page.evaluate(async () => (await import('/panel/main.js')).soundSettings().volume)).toBe(10);
});

test('a moment that is off is silent and does not vibrate', async ({ page }) => {
  await load(page, { sounds: { moments: { done: false } } });
  await reset(page);
  await finishOne(page);
  expect(await buzzes(page)).toEqual([]);
  expect(await tones(page)).toEqual([]);
});

test('sound off still vibrates; vibration off still sounds', async ({ page }) => {
  await load(page, { sounds: { on: false } });
  await reset(page);
  await finishOne(page);
  expect(await buzzes(page)).toEqual(['0,70,110,70']);
  expect(await tones(page)).toEqual([]);

  await load(page, { sounds: { vibration: 'off' } });
  await reset(page);
  await finishOne(page);
  expect(await buzzes(page)).toEqual([]);
  expect(await tones(page)).toHaveLength(6);
});

test('light vibration halves the pulses', async ({ page }) => {
  await load(page, { sounds: { vibration: 'light' } });
  await reset(page);
  await finishOne(page);
  expect(await buzzes(page)).toEqual(['0,35,110,35']);
});

test('the night screen is silent and still, and taps still vibrate', async ({ page }) => {
  await page.clock.install({ time: NOON });
  await load(page, { sounds: { moments: { tap: true } }, night: { enabled: true, start: '11:00', end: '13:00' } });
  await expect(page.locator('body')).toHaveClass(/night/);
  await reset(page);
  await finishOne(page);
  await page.evaluate(async () => (await import('/panel/main.js')).handleNotify({ text: 'build done', level: 'ok' }));
  expect(await buzzes(page)).toEqual([]);
  expect(await tones(page)).toEqual([]);
  await tap(page);
  expect(await buzzes(page)).toEqual(['0,40']);
  expect(await tones(page)).toEqual([]); // no tap sound at night, even with the tap moment on
});

test('a tap vibrates 40 ms (strong) and 14 ms (light), with no tap sound by default', async ({ page }) => {
  await load(page);
  await reset(page);
  await tap(page);
  expect(await buzzes(page)).toEqual(['0,40']);
  expect(await tones(page)).toEqual([]);

  await load(page, { sounds: { vibration: 'light', moments: { tap: true } } });
  await reset(page);
  await tap(page);
  expect(await buzzes(page)).toEqual(['0,14']);
  expect(await tones(page)).toHaveLength(1); // the click, now that the tap moment is on

  await load(page, { sounds: { vibration: 'off' } });
  await reset(page);
  await tap(page);
  expect(await buzzes(page)).toEqual([]);
});

test('Allow and Deny play their moments', async ({ page }) => {
  await load(page);
  await ask(page);
  await expect(page.locator('#approval')).toBeVisible();
  await reset(page);
  await page.locator('#apAllow').click();
  await expect(page.locator('#approval')).toBeHidden();
  expect(await buzzes(page)).toEqual(['0,45']);
  expect((await tones(page)).map((x) => x.freq)).toEqual([392]);

  await ask(page);
  await expect(page.locator('#approval')).toBeVisible();
  await reset(page);
  await page.locator('#apDeny').click();
  await expect(page.locator('#approval')).toBeHidden();
  expect(await buzzes(page)).toEqual(['0,110']);
  expect(await tones(page)).toEqual([expect.objectContaining({ type: 'triangle', freq: 147 })]);
});

test('notices play notify, errors play error, and vibrate: false only stays still', async ({ page }) => {
  await load(page);
  await reset(page);
  const notify = (d) => page.evaluate(async (d) => (await import('/panel/main.js')).handleNotify(d), d);
  await notify({ text: 'deployed', level: 'ok' });
  expect(await buzzes(page)).toEqual(['0,70,110,70']);
  expect((await tones(page)).map((x) => Math.round(x.freq))).toEqual([1047, 1568]);
  await reset(page);
  await notify({ text: 'build failed', level: 'error' });
  expect(await buzzes(page)).toEqual(['0,90,90,90,90,160']);
  expect((await tones(page)).map((x) => x.freq)).toEqual([196, 147]);
  await reset(page);
  await notify({ text: 'quiet', vibrate: false });
  expect(await buzzes(page)).toEqual([]);
  expect(await tones(page)).toHaveLength(2);
});

test('the laptop going away and coming back plays disconnect and connect once turned on', async ({ page }) => {
  await load(page, { sounds: { moments: { connect: true, disconnect: true } } });
  // the first state only sets where things start: no sound for it
  await expect.poll(() => page.evaluate(async () => (await import('/panel/main.js')).online)).toBe(true);
  expect((await tones(page)).length).toBe(0);
  await reset(page);
  const online = (on) => page.evaluate(async (on) => (await import('/panel/main.js')).setOnline(on), on);
  await online(false);
  await online(false); // no change, no sound
  await online(true);
  expect((await tones(page)).map((x) => Math.round(x.freq))).toEqual([1047, 784, 659, 523, 523, 659, 784, 1047]);
  expect(await buzzes(page)).toEqual([]); // these two never vibrate
});
