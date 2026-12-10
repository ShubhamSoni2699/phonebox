// Voice command and the wake word with the listen, heard and error moments: the recognizer must not hear the listen
// sound, so it starts only once the sound has ended. audio-stub.js records each tone and when it was made; the fake
// bridge records when the recognizer was asked to start.
const { test, expect } = require('@playwright/test');
const { stubAudio } = require('./audio-stub');

const config = {
  pages: ['home', 'work'].map((id) => ({ id, title: id, enabled: true, widgets: id === 'home'
    ? [{ id: 'pages', type: 'pagebuttons', x: 0, y: 0, w: 12, h: 6, options: { grouped: true, voiceControl: true } }] : [] })),
  night: { enabled: false }, display: { idleReturnSec: 0 },
  assistant: { enabled: true, wakeWord: true, phrase: 'dexter', sensitivity: 'normal', mode: 'review' },
};
const LISTEN = [988, 1319]; // B5 then E6, rounded
const HEARD = [1319, 988];
const ERROR = [196, 147];

async function open(page) {
  await stubAudio(page);
  await page.addInitScript((cfg) => {
    localStorage.setItem('cfg', JSON.stringify(cfg));
    localStorage.setItem('pb-demo-config', JSON.stringify(cfg));
    window.listenAt = [];
    window.releases = 0;
    window.Android = {
      micPrivacy: () => false, setMicPrivacy() {}, canListen: () => true, cancelListening() {}, stopListening() {},
      listen() { window.listenAt.push(performance.now()); return 7; },
      setWake() {}, wakeState: () => 'armed', releaseWake() { window.releases++; },
      speak: () => false, stopSpeaking() {},
    };
  }, config);
  await page.goto('/panel/');
  await expect(page.locator('#homeNav')).toBeVisible();
  await page.evaluate(async () => {
    const main = await import('/panel/main.js');
    const fetch = window.fetch;
    window.fetch = (url, options) => new URL(url, location.href).pathname.endsWith('/panel-home/voice')
      ? Promise.resolve(Response.json({ clients: [], workspaces: [] })) : fetch.call(window, url, options);
    main.setOnline(true);
    await main.loadConfig();
  });
}

const sheet = (page) => page.getByRole('dialog', { name: 'Voice command' });
const mic = (page) => sheet(page).getByRole('button', { name: /^(Record|Stop)$/ });
const listens = (page) => page.evaluate(() => window.listenAt.length);
const freqs = async (page) => (await page.evaluate(() => window.__tones)).map((x) => Math.round(x.freq));
const speech = (page, kind, text) => page.evaluate(([kind, text]) => window.onAndroidSpeech(kind, text, 7), [kind, text]);

/** How long after the first listen tone the recognizer was asked to start, in ms. */
const startDelay = (page) => page.evaluate(() => {
  const tone = window.__tones.find((x) => Math.round(x.freq) === 988);
  return tone && window.listenAt.length ? window.listenAt[0] - tone.at : null;
});

test('the recognizer starts only after the listen sound ends', async ({ page }) => {
  await open(page);
  await page.locator('#homeNav .home-voice').click();
  await page.evaluate(() => { window.__tones = []; });
  await mic(page).click();
  await expect.poll(() => listens(page)).toBe(1);
  expect((await freqs(page)).slice(0, 2)).toEqual(LISTEN);
  // the listen sound is 250 ms of notes after a 20 ms lead, and 50 ms of tail
  expect(await startDelay(page)).toBeGreaterThanOrEqual(300);
});

test('the wake word plays the listen sound, then listens', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.__tones = []; window.onWakeWord('dexter'); });
  await expect(sheet(page)).toBeVisible();
  await expect.poll(() => listens(page)).toBe(1);
  expect((await freqs(page)).slice(0, 2)).toEqual(LISTEN);
  expect(await startDelay(page)).toBeGreaterThanOrEqual(300);
});

test('final words play heard, and no words play error', async ({ page }) => {
  await open(page);
  await page.locator('#homeNav .home-voice').click();
  await mic(page).click();
  await expect.poll(() => listens(page)).toBe(1);
  await page.evaluate(() => { window.__tones = []; });
  await speech(page, 'final', 'is the server ok');
  await expect(sheet(page).getByLabel('Your command')).toHaveValue('is the server ok');
  expect(await freqs(page)).toEqual(HEARD);

  await mic(page).click();
  await expect.poll(() => listens(page)).toBe(2);
  await page.evaluate(() => { window.__tones = []; });
  await speech(page, 'final', '');
  await expect(sheet(page).getByText('I did not hear a request.', { exact: true })).toBeVisible();
  expect(await freqs(page)).toEqual(ERROR);

  await mic(page).click();
  await expect.poll(() => listens(page)).toBe(3);
  await page.evaluate(() => { window.__tones = []; });
  await speech(page, 'error', 'no-match');
  expect(await freqs(page)).toEqual(ERROR);
});

test('a second tap during the listen sound does not start two recognizers', async ({ page }) => {
  await open(page);
  await page.locator('#homeNav .home-voice').click();
  await mic(page).click();
  await expect(mic(page)).toHaveText('Stop'); // the tap shows Stop at once, while the sound plays
  await mic(page).click(); // a tap on Stop before the recognizer started: nothing starts
  await page.waitForTimeout(600);
  expect(await listens(page)).toBe(0);
  await expect(mic(page)).toHaveText('Record');
  await mic(page).click();
  await expect.poll(() => listens(page)).toBe(1);
  await page.waitForTimeout(400);
  expect(await listens(page)).toBe(1);
});
