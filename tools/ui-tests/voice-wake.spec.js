// The wake reply: after the wake word, the listen sound plays, the phone says a short reply ("Yes?") and the recognizer
// starts only when that reply has ended (window.onSpeechDone), so it does not hear it. The panel also sends the voice
// settings to the phone (bridge.setVoice) once per change. The fake bridge records each call and when it came.
const { test, expect } = require('@playwright/test');
const { stubAudio } = require('./audio-stub');

const config = (assistant = {}) => ({
  pages: ['home', 'work'].map((id) => ({ id, title: id, enabled: true, widgets: id === 'home'
    ? [{ id: 'pages', type: 'pagebuttons', x: 0, y: 0, w: 12, h: 6, options: { grouped: true, voiceControl: true } }] : [] })),
  night: { enabled: false }, display: { idleReturnSec: 0 },
  assistant: { enabled: true, wakeWord: true, phrase: 'dexter', sensitivity: 'normal', mode: 'review', ...assistant },
});

async function open(page, assistant) {
  await stubAudio(page);
  await page.addInitScript((cfg) => {
    localStorage.setItem('cfg', JSON.stringify(cfg));
    localStorage.setItem('pb-demo-config', JSON.stringify(cfg));
    window.listenAt = [];
    window.cues = [];
    window.voices = [];
    window.cueOk = true;
    window.Android = {
      micPrivacy: () => false, setMicPrivacy() {}, canListen: () => true, cancelListening() {}, stopListening() {},
      listen() { window.listenAt.push(performance.now()); return 7; },
      setWake() {}, wakeState: () => 'armed', releaseWake() {},
      speak: () => false, stopSpeaking() {},
      speakCue(key, text, id) { window.cues.push({ text, id, at: performance.now() }); return window.cueOk; },
      setVoice(key, json) { window.voices.push(JSON.parse(json)); },
    };
  }, config(assistant));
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
const cues = (page) => page.evaluate(() => window.cues);
const listenTones = (page) => page.evaluate(() => (window.__tones || []).filter((x) => Math.round(x.freq) === 988).length);
const wake = (page) => page.evaluate(() => { window.__tones = []; window.onWakeWord('dexter'); });
const done = (page, ok) => page.evaluate((ok) => window.onSpeechDone(window.cues.at(-1).id, ok), ok);

test('the wake word says a reply and listens only after it ends', async ({ page }) => {
  await open(page);
  await wake(page);
  await expect(sheet(page)).toBeVisible();
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  const [cue] = await cues(page);
  expect(cue.id).toMatch(/^wake-[0-9a-f-]{36}$/);
  // the reply comes after the listen sound (250 ms of notes after a 20 ms lead, and 50 ms of tail)
  const tone = await page.evaluate(() => window.__tones.find((x) => Math.round(x.freq) === 988).at);
  expect(cue.at - tone).toBeGreaterThanOrEqual(300);
  await page.waitForTimeout(400);
  expect(await listens(page)).toBe(0); // the recognizer must not hear the reply
  await expect(mic(page)).toHaveText('Stop');
  await done(page, true);
  await expect.poll(() => listens(page)).toBe(1);
  expect(await listenTones(page)).toBe(1); // no second listen sound
});

test('a failed reply still starts listening', async ({ page }) => {
  await open(page);
  await wake(page);
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  await done(page, false);
  await expect.poll(() => listens(page)).toBe(1);
});

test('a reply the phone cannot say starts listening at once', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.cueOk = false; });
  await wake(page);
  await expect.poll(() => listens(page)).toBe(1);
  expect((await cues(page)).length).toBe(1);
});

test('with the wake reply off it listens after the sound', async ({ page }) => {
  await open(page, { wakeReply: false });
  await wake(page);
  await expect.poll(() => listens(page)).toBe(1);
  expect(await cues(page)).toEqual([]);
  const delay = await page.evaluate(() => window.listenAt[0] - window.__tones.find((x) => Math.round(x.freq) === 988).at);
  expect(delay).toBeGreaterThanOrEqual(300);
});

test('a tap on Record says no reply', async ({ page }) => {
  await open(page);
  await page.locator('#homeNav .home-voice').click();
  await mic(page).click();
  await expect.poll(() => listens(page)).toBe(1);
  expect(await cues(page)).toEqual([]);
});

test('Stop during the reply ends it and nothing listens', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.stops = 0; window.Android.stopSpeaking = () => { window.stops++; }; });
  await wake(page);
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  await mic(page).click();
  expect(await page.evaluate(() => window.stops)).toBe(1);
  await done(page, false);
  await page.waitForTimeout(300);
  expect(await listens(page)).toBe(0);
  await expect(mic(page)).toHaveText('Record');
});

test('the reply is one of the set phrases', async ({ page }) => {
  await open(page, { wakeReplies: ['Go ahead.', 'Yes, boss?'] });
  for (let i = 0; i < 4; i++) {
    await wake(page);
    await expect.poll(async () => (await cues(page)).length).toBe(i + 1);
    await done(page, true);
    await expect.poll(() => listens(page)).toBe(i + 1);
    await page.evaluate(async () => (await import('/panel/panel-home.js')).closeHomeDialog());
  }
  for (const cue of await cues(page)) expect(['Go ahead.', 'Yes, boss?']).toContain(cue.text);
});

test('without set phrases the reply is one of the defaults', async ({ page }) => {
  await open(page, { wakeReplies: [] });
  await wake(page);
  await expect.poll(async () => (await cues(page)).length).toBe(1);
  expect(['Yes?', 'Mm-hmm?', "I'm listening."]).toContain((await cues(page))[0].text);
});

test('voice settings reach the phone once per change', async ({ page }) => {
  await open(page, { voice: 'phone', laptopVoice: 'bm_george', laptopSpeed: 1.2, phoneEngine: 'com.google.android.tts',
    phoneVoice: 'en-gb-x-rjs-local', phoneSpeed: 1.5, phonePitch: 0.8, wakeReplies: ['Go ahead.'] });
  await expect.poll(async () => (await page.evaluate(() => window.voices)).length).toBeGreaterThan(0);
  const voices = await page.evaluate(() => window.voices);
  expect(voices.at(-1)).toEqual({ voice: 'phone', laptopVoice: 'bm_george', laptopSpeed: 1.2, phoneEngine: 'com.google.android.tts',
    phoneVoice: 'en-gb-x-rjs-local', phoneSpeed: 1.5, phonePitch: 0.8, wakeReplies: ['Go ahead.'] });
  const before = voices.length;
  // the same settings again: nothing new reaches the phone
  await page.evaluate(async () => (await import('/panel/main.js')).loadConfig());
  expect((await page.evaluate(() => window.voices)).length).toBe(before);
  // a change does
  await page.evaluate(async () => {
    const c = JSON.parse(localStorage.getItem('pb-demo-config'));
    c.assistant.voice = 'laptop';
    localStorage.setItem('pb-demo-config', JSON.stringify(c));
    await (await import('/panel/main.js')).loadConfig();
  });
  await expect.poll(async () => (await page.evaluate(() => window.voices)).length).toBe(before + 1);
  expect((await page.evaluate(() => window.voices)).at(-1).voice).toBe('laptop');
});

test('a config without voice settings sends the defaults', async ({ page }) => {
  await open(page);
  await expect.poll(async () => (await page.evaluate(() => window.voices)).length).toBeGreaterThan(0);
  expect((await page.evaluate(() => window.voices)).at(-1)).toEqual({ voice: 'laptop', laptopVoice: 'af_heart', laptopSpeed: 1,
    phoneEngine: '', phoneVoice: '', phoneSpeed: 1, phonePitch: 1, wakeReplies: ['Yes?', 'Mm-hmm?', "I'm listening."] });
});
