// Grouped Home microphone privacy controls and wake-word review.
const {test, expect} = require('@playwright/test');

const ids = ['home', 'work', 'ai'];
const cfg = {
  pages: ids.map(id => ({id, title: id, enabled: true, widgets: id === 'home'
    ? [{id: 'pages', type: 'pagebuttons', x: 0, y: 0, w: 12, h: 6, options: {grouped: true, voiceControl: true}}] : []})),
  night: {enabled: false}, display: {idleReturnSec: 0}
};

// Each window.Android method gets the bridge key as its first argument (see grouped-home.spec.js).
async function open(page, withBridge = true, config = cfg, requiredKey = null) {
  await page.addInitScript(({cfg, withBridge, requiredKey}) => {
    localStorage.setItem('cfg', JSON.stringify(cfg));
    localStorage.setItem('pb-demo-config', JSON.stringify(cfg));
    window.priv = false;
    window.calls = [];
    if (withBridge) window.Android = {
      micPrivacy() { return window.priv; },
      setMicPrivacy(_key, on, src, req) { window.calls.push([on, src, req]); },
      canListen() { return true; }, listen() { return 7; }, cancelListening() {}, stopListening() {}
    };
    if (cfg.assistant && withBridge) {
      window.wakeConfigs = [];
      window.deniedWake = 0;
      window.listens = 0;
      window.releases = 0;
      Object.assign(window.Android, {
        setWake(key, json) {
          if (requiredKey && key !== requiredKey) { window.deniedWake++; return; }
          window.wakeConfigs.push(JSON.parse(json));
        },
        wakeState(key) { return requiredKey && key !== requiredKey ? '' : 'armed'; },
        releaseWake() { window.releases++; },
        listen() { window.listens++; return 7; }
      });
    }
  }, {cfg: config, withBridge, requiredKey});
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

const assistant = {enabled: true, wakeWord: true, phrase: 'dexter', sensitivity: 'normal', mode: 'review'};
async function openWake(page, {voiceControl = true, phrase = 'dexter', requiredKey = null} = {}) {
  const config = JSON.parse(JSON.stringify(cfg));
  config.pages[0].widgets[0].options.voiceControl = voiceControl;
  config.assistant = {...assistant, phrase};
  await open(page, true, config, requiredKey);
  await page.evaluate(async () => {
    const main = await import('/panel/main.js');
    // The demo also handles requests inside the tab. Observe fetch before they reach its handler.
    window.posts = [];
    const fetch = window.fetch;
    window.fetch = (url, options) => {
      const path = new URL(url, location.href).pathname;
      if (options?.method === 'POST') window.posts.push(path);
      if (path.endsWith('/panel-home/voice')) return Promise.resolve(Response.json({
        clients: ['codex'], workspaces: [{id: 'project', name: 'phonebox'}]
      }));
      return fetch.call(window, url, options);
    };
    main.setOnline(true);
    await main.loadConfig();
  });
}

async function detect(page) {
  await page.evaluate(() => window.onWakeWord('dexter'));
  const sheet = page.getByRole('dialog', {name: 'Voice command'});
  await expect(sheet).toBeVisible();
  expect(await page.evaluate(() => window.listens)).toBe(1);
  return sheet;
}

const counters = page => page.evaluate(() => ({posts: window.posts, releases: window.releases}));
const speech = (page, kind, text) => page.evaluate(([kind, text]) => window.onAndroidSpeech(kind, text, 7), [kind, text]);
const lastConfig = page => page.evaluate(() => window.wakeConfigs[window.wakeConfigs.length - 1]);

for (const viewport of [{width: 780, height: 360}, {width: 610, height: 320}]) {
  test.describe('Wake word at ' + viewport.width + ' x ' + viewport.height, () => {
    test.use({viewport});

    test('wake word opens Voice command and listens', async ({page}) => {
      await openWake(page);
      const sheet = await detect(page);
      await speech(page, 'final', 'next track');
      await expect(sheet.getByLabel('Your command')).toHaveValue('next track');
      await expect(sheet.getByRole('button', {name: 'Run action'})).toBeEnabled();
      expect(await counters(page)).toEqual({posts: [], releases: 0});
      await sheet.getByRole('button', {name: 'Close'}).click();
      expect(await counters(page)).toEqual({posts: [], releases: 1});
    });

    test('an explicitly confirmed command runs and releases once', async ({page}) => {
      await openWake(page);
      const sheet = await detect(page);
      await speech(page, 'final', 'next track');
      await sheet.getByRole('button', {name: 'Run action'}).click();
      await expect(sheet.getByRole('status')).toContainText('Sent to the laptop');
      expect(await counters(page)).toEqual({posts: [expect.stringMatching(/\/media\/next$/)], releases: 1});
      await sheet.getByRole('button', {name: 'Close'}).click();
      expect(await page.evaluate(() => window.releases)).toBe(1);
    });

    for (const [name, toggle] of [['privacy during a wake turn sends nothing', false],
      ['privacy that turns on while listening shows the privacy message', true]]) {
      test(name, async ({page}) => {
        await openWake(page);
        const sheet = await detect(page);
        await speech(page, 'partial', 'next track');
        await expect(sheet.getByLabel('Your command')).toHaveValue('next track');
        if (toggle) await page.evaluate(() => { window.priv = true; window.onMicPrivacy(true); });
        await speech(page, 'error', 'privacy');
        await speech(page, 'final', 'late transcript');
        await expect(sheet.getByLabel('Your command')).toHaveValue('');
        await expect(sheet.getByRole('button', {name: 'Run action'})).toBeDisabled();
        await expect(sheet.getByText('The microphone is off (privacy). Turn privacy off to use it.', {exact: true})).toBeVisible();
        expect(await counters(page)).toEqual({posts: [], releases: 1});
        await sheet.getByRole('button', {name: 'Close'}).click();
        expect(await counters(page)).toEqual({posts: [], releases: 1});
      });
    }

    test('wake word restores the last command mode', async ({page}) => {
      await openWake(page);
      const sheet = page.getByRole('dialog', {name: 'Voice command'});
      await page.locator('#homeNav .home-voice').click();
      await sheet.getByRole('button', {name: 'New AI task'}).click();
      await sheet.getByRole('button', {name: 'Close'}).click();
      await detect(page);
      await expect(sheet.getByRole('button', {name: 'New AI task'})).toHaveAttribute('aria-pressed', 'true');
      await speech(page, 'final', '');
      expect(await counters(page)).toEqual({posts: [], releases: 1});
    });

    test('indicator follows the wake state', async ({page}) => {
      await openWake(page);
      const button = page.locator('#homeNav .home-voice');
      await expect(button).toHaveClass(/\barmed\b/);
      await expect(button).toHaveAccessibleName(/Listening for “Dexter”/);
      for (const [state, label] of [['privacy', 'Microphone privacy is on'], ['offline', 'Laptop offline'],
        ['busy', 'Busy'], ['mic-busy', 'Microphone busy'], ['no-permission', 'Tap the microphone to allow it'],
        ['unsupported', 'Wake word not supported on this phone'], ['off', 'Wake word off']]) {
        await page.evaluate(state => window.onWakeState(state), state);
        await expect(button).not.toHaveClass(/\barmed\b/);
        await expect(button).toHaveAccessibleName(new RegExp(label));
      }
    });

    test('indicator names the chosen phrase and tracks settings updates', async ({page}) => {
      await openWake(page, {phrase: 'hey-jarvis'});
      const button = page.locator('#homeNav .home-voice');
      await expect(button).toHaveAccessibleName(/Listening for “Hey Jarvis”/);
      await page.evaluate(async () => {
        const config = JSON.parse(localStorage.getItem('pb-demo-config'));
        Object.assign(config.assistant, {phrase: 'hey-dexter', sensitivity: 'high'});
        localStorage.setItem('pb-demo-config', JSON.stringify(config));
        await (await import('/panel/main.js')).loadConfig();
      });
      await expect.poll(() => lastConfig(page)).toEqual({enabled: true, phrase: 'hey-dexter', sensitivity: 'high', online: true});
      await expect(button).toHaveAccessibleName(/Listening for “Hey Dexter”/);
    });

    test('setWake gets the settings and the link state', async ({page}) => {
      await openWake(page);
      const initial = {enabled: true, phrase: 'dexter', sensitivity: 'normal', online: true};
      await expect.poll(() => lastConfig(page)).toEqual(initial);
      const next = await page.evaluate(async () => {
        (await import('/panel/main.js')).setOnline(false);
        return window.wakeConfigs[window.wakeConfigs.length - 1];
      });
      expect(next).toEqual({...initial, online: false});
    });

    test('late native bridge key applies the current settings and wake state', async ({page}) => {
      await openWake(page, {requiredKey: 'test-panel-key'});
      await expect.poll(() => page.evaluate(() => window.deniedWake)).toBeGreaterThan(0);
      expect(await page.evaluate(() => window.wakeConfigs)).toEqual([]);
      await page.evaluate(() => {
        window.__phoneboxKey = 'test-panel-key';
        window.dispatchEvent(new Event('phonebox-bridge-ready'));
      });
      await expect.poll(() => lastConfig(page)).toEqual({enabled: true, phrase: 'dexter', sensitivity: 'normal', online: true});
      await expect(page.locator('#homeNav .home-voice')).toHaveAccessibleName(/Listening for “Dexter”/);
    });

    test('wake word is off without voiceControl', async ({page}) => {
      await openWake(page, {voiceControl: false});
      await expect(page.locator('#homeNav .home-voice')).toHaveCount(0);
      await expect.poll(() => lastConfig(page)).toEqual({enabled: false, phrase: 'dexter', sensitivity: 'normal', online: true});
    });
  });
}
