const { test, expect } = require('@playwright/test');
const { stubAudio } = require('./audio-stub');

const tones = (page) => page.evaluate(() => window.__tones);

// A session that finishes shows a "finished" toast unless Settings › Display turns it off (#275). The "needs input" toast
// always shows: it asks the user to do something.
async function load(page, display, night = { enabled: false }, sounds = null) {
  await stubAudio(page);
  await page.addInitScript(({ d, n, s }) => {
    const config = JSON.stringify({ night: n, rules: [], shortcuts: [], display: d, ...(s ? { sounds: s } : {}), pages: [{ id: 'p', title: 'P', widgets: [] }] });
    localStorage.setItem('cfg', config);
    localStorage.setItem('pb-demo-config', config);
  }, { d: display, n: night, s: sounds });
  await page.goto('/panel/');
  await page.evaluate(() => import('/panel/main.js'));
}
// moves one made-up session through the given states, as the work poll would
const run = (page, ...states) => page.evaluate(async (list) => {
  const { notifyTransitions } = await import('/panel/main.js');
  document.getElementById('toast').className = 'toast';
  for (const status of list) notifyTransitions([{ id: 'claude:toast-test', name: 'Build', status, waitingFor: status === 'waiting' ? 'permission prompt' : null }]);
  const t = document.getElementById('toast');
  return { on: t.classList.contains('on'), text: t.textContent };
}, states);

test('a finished session shows a toast by default', async ({ page }) => {
  await load(page, { vibrate: true });
  const r = await run(page, 'busy', 'idle');
  expect(r.on).toBe(true);
  expect(r.text).toContain('Build finished');
});

test('the finished toast can be turned off, and the needs-input toast still shows', async ({ page }) => {
  await load(page, { vibrate: true, finishToast: false });
  expect((await run(page, 'busy', 'idle')).on, 'EXPECTED: no toast when a session finishes').toBe(false);
  const r = await run(page, 'waiting');
  expect(r.on).toBe(true);
  expect(r.text).toContain('permission prompt');
});

// The finish and permission sounds are the Task finished and Permission request moments now (Settings › Display ›
// Sounds and vibration), on by default: the old finishSound and approvalSound switches are no longer read.
const DONE = [659, 784, 1319, 1047, 1175, 1568]; // the done sound's six notes, rounded
const freqs = async (page) => (await tones(page)).map((x) => Math.round(x.freq));

test('a finish plays the done sound once, and multiple finishes in one update play it only once', async ({ page }) => {
  await load(page, { finishSound: false });
  await run(page, 'busy', 'idle');
  expect(await freqs(page)).toEqual(DONE);

  // multiple sessions finishing in the same update play the sound only once
  await page.evaluate(() => { window.__tones = []; });
  await page.evaluate(async () => {
    const { notifyTransitions } = await import('/panel/main.js');
    notifyTransitions([
      { id: 's1', name: 'One', status: 'busy' },
      { id: 's2', name: 'Two', status: 'busy' }
    ]);
    notifyTransitions([
      { id: 's1', name: 'One', status: 'idle' },
      { id: 's2', name: 'Two', status: 'idle' }
    ]);
  });
  expect(await freqs(page)).toEqual(DONE);
});

test('with the done moment off a finished session stays silent', async ({ page }) => {
  await load(page, { finishSound: true }, { enabled: false }, { moments: { done: false } });
  await run(page, 'busy', 'idle');
  expect(await tones(page)).toEqual([]);
});

test('the night screen keeps the done sound silent', async ({ page }) => {
  const NOON = new Date(2026, 0, 1, 12, 0, 0).getTime();
  await page.clock.install({ time: NOON });
  await load(page, { finishSound: true }, { enabled: true, start: '11:00', end: '13:00' });
  await expect(page.locator('body')).toHaveClass(/night/);
  await run(page, 'busy', 'idle');
  expect(await tones(page)).toEqual([]);
});

// A permission prompt plays its own sound (#497): three high beeps, so it sounds different from the finish tune, once per prompt.
const ask = (page) => page.evaluate(() => window.PhoneBoxDemo.ask());

test('a permission prompt plays the approval sound once', async ({ page }) => {
  await load(page, { approvalSound: false }, { enabled: false }, { volume: 50 });
  await ask(page);
  await expect(page.locator('#approval')).toBeVisible();
  expect(await freqs(page)).toEqual([1568, 1568, 1568]);
  expect(await page.evaluate(() => window.__master)).toBeCloseTo(0.5 * 1.4 * 1.3, 5);
  // the same prompt drawn again (as the next poll does) doesn't sound again
  await page.evaluate(async () => (await import('/panel/main.js')).renderApproval());
  expect(await tones(page)).toHaveLength(3);
});

test('with the approval moment off a permission prompt stays silent', async ({ page }) => {
  await load(page, { approvalSound: true }, { enabled: false }, { moments: { approval: false } });
  await ask(page);
  await expect(page.locator('#approval')).toBeVisible();
  expect(await tones(page)).toEqual([]);
});

test('a permission prompt that wakes the night screen stays silent', async ({ page }) => {
  const NOON = new Date(2026, 0, 1, 12, 0, 0).getTime();
  await page.clock.install({ time: NOON });
  await load(page, { approvalSound: true }, { enabled: true, start: '11:00', end: '13:00' });
  await expect(page.locator('body')).toHaveClass(/night/);
  await ask(page);
  await expect(page.locator('#approval')).toBeVisible();
  await expect(page.locator('body')).not.toHaveClass(/night/); // the prompt still wakes the screen
  expect(await tones(page)).toEqual([]);
});

// WorkBuddy turns end as completed, stopped or failed (#701): a failure reads as one (an error toast, shown even with the
// finish toast off), and a feed that went quiet (unknown) is not a finish, so it says nothing.
const runWorkBuddy = (page, ...states) => page.evaluate(async (list) => {
  const { notifyTransitions } = await import('/panel/main.js');
  document.getElementById('toast').className = 'toast';
  for (const status of list) notifyTransitions([{ id: 'workbuddy:toast-test', tool: 'workbuddy', name: 'Night build', status, recent: status !== 'unknown' }]);
  const t = document.getElementById('toast');
  return { on: t.classList.contains('on'), err: t.classList.contains('err'), ok: t.classList.contains('ok'), text: t.textContent };
}, states);

test('a WorkBuddy turn that completes shows the finished toast and plays the done sound', async ({ page }) => {
  await load(page, {});
  const r = await runWorkBuddy(page, 'busy', 'completed');
  expect(r.on && r.ok).toBe(true);
  expect(r.text).toContain('Night build finished');
  expect(await freqs(page)).toEqual(DONE);
});

test('a failed WorkBuddy turn reads as a failure, not as finished', async ({ page }) => {
  await load(page, { finishSound: true, finishToast: false });
  const r = await runWorkBuddy(page, 'busy', 'failed');
  expect(r.on && r.err).toBe(true);
  expect(r.text).toContain('Night build');
  expect(r.text).toContain('Failed');
  expect(r.text).not.toContain('finished');
  expect(await freqs(page)).toEqual([196, 147]); // the error sound, not the done sound
});

test('a WorkBuddy feed that goes quiet stays quiet', async ({ page }) => {
  await load(page, {});
  expect((await runWorkBuddy(page, 'busy', 'unknown')).on).toBe(false);
  expect(await tones(page)).toEqual([]);
});
