// Settings › General › Display › Sounds and vibration: the sound effects switch, the volume, the vibration strength and
// one switch per moment, each with a ▶ button that plays its sound in the browser.
const { test, expect } = require('@playwright/test');
const { stubAudio } = require('./audio-stub');

const MOMENTS = {
  listen: 'Listening starts', heard: 'Listening ends', done: 'Task finished', approval: 'Permission request',
  error: 'Something failed', allow: 'Allowed', deny: 'Denied', notify: 'Notice', timer: 'Timer done',
  toggleOn: 'Switch on', toggleOff: 'Switch off', connect: 'Laptop connected', disconnect: 'Laptop lost',
  swipe: 'Page turn', tap: 'Button tap',
};
const OFF_BY_DEFAULT = ['connect', 'disconnect', 'swipe', 'tap'];

async function open(page, extra = {}) {
  await page.goto('/panel/style.css');
  await page.evaluate((extra) => {
    localStorage.clear();
    localStorage.setItem('pb-demo-config', JSON.stringify({ display: { language: 'en', theme: 'default' }, pages: [], ...extra }));
  }, extra);
  await page.goto('/settings/#general');
  await expect(page.locator('section.on h2')).toHaveText('General');
}
const box = (page) => page.locator('#soundsBox');

test('the section shows every moment with its default', async ({ page }) => {
  await open(page);
  await expect(box(page).getByRole('heading', { name: 'Sounds and vibration' })).toBeVisible();
  await expect(page.locator('[data-bind="sounds.on"]')).toBeChecked();
  await expect(page.locator('[data-bind="sounds.volume"]')).toHaveValue('70');
  await expect(page.locator('[data-bind="sounds.vibration"]')).toHaveValue('strong');
  for (const [id, name] of Object.entries(MOMENTS)) {
    const input = page.locator(`[data-bind="sounds.moments.${id}"]`);
    await expect(box(page).getByText(name, { exact: true })).toBeVisible();
    if (OFF_BY_DEFAULT.includes(id)) await expect(input, id).not.toBeChecked();
    else await expect(input, id).toBeChecked();
    await expect(box(page).getByRole('button', { name: `Play ${name}` })).toBeVisible();
  }
});

test('a saved config shows its own choices', async ({ page }) => {
  await open(page, { sounds: { on: false, volume: 35, vibration: 'light', moments: { done: false, tap: true } } });
  await expect(page.locator('[data-bind="sounds.on"]')).not.toBeChecked();
  await expect(page.locator('[data-bind="sounds.volume"]')).toHaveValue('35');
  await expect(page.locator('[data-bind="sounds.vibration"]')).toHaveValue('light');
  await expect(page.locator('[data-bind="sounds.moments.done"]')).not.toBeChecked();
  await expect(page.locator('[data-bind="sounds.moments.tap"]')).toBeChecked();
  await expect(page.locator('[data-bind="sounds.moments.listen"]')).toBeChecked(); // a moment the config leaves out keeps its default
});

test('a change saves sounds.* and not display.finishSound', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const original = window.fetch;
    window.__savedBodies = [];
    window.fetch = (url, options) => {
      if (String(url).includes('/api/settings') && options?.method === 'PUT') window.__savedBodies.push(options.body);
      return original(url, options);
    };
  });
  await page.locator('[data-bind="sounds.moments.swipe"]').check();
  await page.locator('[data-bind="sounds.vibration"]').selectOption('light');
  await page.locator('[data-bind="sounds.volume"]').fill('40');
  await page.locator('#save').click();
  await expect(page.locator('#toast')).toHaveText(/^Saved/);
  const saved = JSON.parse((await page.evaluate(() => window.__savedBodies))[0]);
  expect(saved.sounds.moments.swipe).toBe(true);
  expect(saved.sounds.moments.tap).toBe(false);
  expect(saved.sounds.vibration).toBe('light');
  expect(saved.sounds.volume).toBe(40);
  expect(saved.display.finishSound).toBeUndefined();
  expect(saved.display.approvalSound).toBeUndefined();

  await page.reload();
  await expect(page.locator('[data-bind="sounds.moments.swipe"]')).toBeChecked();
  await expect(page.locator('[data-bind="sounds.vibration"]')).toHaveValue('light');
});

test('▶ plays the moment in the browser', async ({ page }) => {
  await stubAudio(page);
  await open(page);
  await page.evaluate(() => { window.__tones = []; });
  await box(page).getByRole('button', { name: 'Play Task finished' }).click();
  await expect.poll(() => page.evaluate(() => window.__tones.length)).toBe(6);
  await box(page).getByRole('button', { name: 'Play Denied' }).click();
  await expect.poll(() => page.evaluate(() => window.__tones.at(-1)?.type)).toBe('triangle');
});

test('the old sound switches are gone', async ({ page }) => {
  await open(page);
  for (const key of ['display.vibrate', 'display.finishSound', 'display.approvalSound', 'display.finishSoundVolume'])
    await expect(page.locator(`[data-bind="${key}"]`), key).toHaveCount(0);
  await expect(page.locator('[data-bind="display.finishToast"]')).toHaveCount(1); // the finish message stays
});
