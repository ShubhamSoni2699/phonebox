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
        listen() { window.listens++; return window.listenId || 7; },
        speak(key, text, id) { window.spoken.push([text, id]); return window.speakOk; },
        stopSpeaking() { window.stops++; }
      });
      window.spoken = [];
      window.speakOk = true;
      window.stops = 0;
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
async function openWake(page, {voiceControl = true, phrase = 'dexter', requiredKey = null, settings = {}} = {}) {
  const config = JSON.parse(JSON.stringify(cfg));
  config.pages[0].widgets[0].options.voiceControl = voiceControl;
  config.assistant = {...assistant, phrase, ...settings};
  await open(page, true, config, requiredKey);
  await page.evaluate(async () => {
    const main = await import('/panel/main.js');
    // The demo also handles requests inside the tab. Observe fetch before they reach its handler.
    window.posts = [];
    window.requests = [];
    window.down = false;
    const fetch = window.fetch;
    window.fetch = (url, options) => {
      const u = new URL(url, location.href), path = u.pathname;
      if (window.down && path.endsWith('/state')) return Promise.reject(new TypeError('Failed to fetch'));
      if (options?.method === 'POST') {
        window.posts.push(path);
        window.requests.push({path, query: Object.fromEntries(u.searchParams), body: options.body ? JSON.parse(options.body) : null});
      }
      if (path.endsWith('/panel-home/voice')) return Promise.resolve(Response.json({
        clients: ['codex'], workspaces: [{id: 'project', name: 'phonebox'}]
      }));
      if (path.endsWith('/panel-home/assistant') && options?.method === 'POST')
        return Promise.resolve(Response.json({turn: u.searchParams.get('id')}, {status: 202}));
      if (path.endsWith('/panel-home/assistant-cancel')) return Promise.resolve(Response.json({ok: true}));
      if (path.endsWith('/panel-home/assistant-confirm')) return Promise.resolve(Response.json({ok: true}));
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
  // the recognizer starts once the listen sound has ended
  await expect.poll(() => page.evaluate(() => window.listens)).toBe(1);
  return sheet;
}

const counters = page => page.evaluate(() => ({posts: window.posts, releases: window.releases}));
let seq = 900000;
const reply = (page, data) => page.evaluate(([data, seq]) => window.onAgentStream('event',
  JSON.stringify({seq, kind: 'assistant', data, at: Date.now()})), [data, ++seq]);
const asks = page => page.evaluate(() => window.requests.filter(r => r.path.endsWith('/panel-home/assistant')));
async function askedTurn(page, count = 1) {
  await expect.poll(async () => (await asks(page)).length).toBe(count);
  return (await asks(page))[count - 1].query.id;
}
const confirms = page => page.evaluate(() => window.requests
  .filter(r => r.path.endsWith('/panel-home/assistant-confirm')).map(r => r.query));
/** Direct mode: the wake word opens the sheet, the words go out at once; returns the sheet and the turn id. */
async function direct(page, words = 'turn off the desk lamp') {
  await openWake(page, {settings: {mode: 'direct'}});
  const sheet = await detect(page);
  await speech(page, 'final', words);
  return {sheet, turn: await askedTurn(page)};
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Opens Voice command with a tap (no wake hold), records "text" and taps Ask; returns the sheet and the turn id. */
async function ask(page, text, count = 1) {
  const sheet = page.getByRole('dialog', {name: 'Voice command'});
  if (!await sheet.isVisible()) await page.locator('#homeNav .home-voice').click();
  await sheet.getByRole('button', {name: 'Record'}).click();
  await speech(page, 'final', text);
  await sheet.getByRole('button', {name: 'Ask', exact: true}).click();
  return {sheet, turn: await askedTurn(page, count)};
}
// The recognizer starts after the listen sound: wait for it before the words come (late = words after it ended, which
// nothing waits for)
const speech = async (page, kind, text, late = false) => {
  if (!late) await expect.poll(() => page.evaluate(async () => (await import('/panel/widgets/dictate.js')).speechHandlers.has(7))).toBe(true);
  await page.evaluate(([kind, text]) => window.onAndroidSpeech(kind, text, 7), [kind, text]);
};
const lastConfig = page => page.evaluate(() => window.wakeConfigs[window.wakeConfigs.length - 1]);

for (const viewport of [{width: 780, height: 360}, {width: 610, height: 320}]) {
  test.describe('Wake word at ' + viewport.width + ' x ' + viewport.height, () => {
    test.use({viewport});

    test('wake word opens Voice command and listens', async ({page}) => {
      await openWake(page);
      const sheet = await detect(page);
      await expect(sheet.getByRole('button', {name: 'Ask PhoneBox'})).toHaveAttribute('aria-pressed', 'true');
      await speech(page, 'final', 'next track');
      await expect(sheet.getByLabel('Your command')).toHaveValue('next track');
      await expect(sheet.getByRole('button', {name: 'Ask', exact: true})).toBeEnabled();
      expect(await counters(page)).toEqual({posts: [], releases: 0});
      await sheet.getByRole('button', {name: 'Close'}).click();
      expect(await counters(page)).toEqual({posts: [], releases: 1});
    });

    test('a reviewed request is asked and releases once after the reply', async ({page}) => {
      await openWake(page);
      const sheet = await detect(page);
      await speech(page, 'final', 'next track');
      await sheet.getByRole('button', {name: 'Ask', exact: true}).click();
      const turn = await askedTurn(page);
      expect(await counters(page)).toEqual({posts: [expect.stringMatching(/\/panel-home\/assistant$/)], releases: 0});
      await reply(page, {turn, type: 'say', text: 'Skipped to the next track.', final: true});
      await expect(sheet.getByRole('status')).toContainText('Skipped to the next track.');
      expect(await page.evaluate(() => window.releases)).toBe(0);
      await page.evaluate(turn => window.onSpeechDone(turn, true), turn);
      expect(await page.evaluate(() => window.releases)).toBe(1);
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
        await speech(page, 'error', 'privacy', toggle); // privacy on already cancelled the recognizer
        await speech(page, 'final', 'late transcript', true);
        await expect(sheet.getByLabel('Your command')).toHaveValue('');
        await expect(sheet.getByRole('button', {name: 'Ask', exact: true})).toBeDisabled();
        await expect(sheet.getByText('The microphone is off (privacy). Turn privacy off to use it.', {exact: true})).toBeVisible();
        expect(await counters(page)).toEqual({posts: [], releases: 1});
        await sheet.getByRole('button', {name: 'Close'}).click();
        expect(await counters(page)).toEqual({posts: [], releases: 1});
      });
    }

    test('wake word opens Ask PhoneBox after another mode', async ({page}) => {
      await openWake(page);
      const sheet = page.getByRole('dialog', {name: 'Voice command'});
      await page.locator('#homeNav .home-voice').click();
      await sheet.getByRole('button', {name: 'New AI task'}).click();
      await sheet.getByRole('button', {name: 'Close'}).click();
      await detect(page);
      await expect(sheet.getByRole('button', {name: 'Ask PhoneBox'})).toHaveAttribute('aria-pressed', 'true');
      await speech(page, 'final', '');
      await expect(sheet.getByText('I did not hear a request.', {exact: true})).toBeVisible();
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

    test('ask mode sends the reviewed text', async ({page}) => {
      await openWake(page);
      await page.locator('#homeNav .home-voice').click();
      const sheet = page.getByRole('dialog', {name: 'Voice command'});
      await expect(sheet.getByRole('button', {name: 'Ask PhoneBox'})).toHaveAttribute('aria-pressed', 'true');
      await sheet.getByRole('button', {name: 'Record'}).click();
      await speech(page, 'final', 'is the server ok');
      await expect(sheet.getByLabel('Your command')).toHaveValue('is the server ok');
      expect(await asks(page)).toEqual([]);
      await sheet.getByRole('button', {name: 'Ask', exact: true}).click();
      await askedTurn(page);
      const [request] = await asks(page);
      expect(request.query.mode).toBe('review');
      expect(request.query.id).toMatch(UUID);
      expect(request.query.conv).toMatch(UUID);
      expect(request.body).toEqual({text: 'is the server ok', lang: expect.any(String)});
    });

    test('reply is shown and spoken', async ({page}) => {
      await openWake(page);
      const {sheet, turn} = await ask(page, 'is the server ok');
      await expect(sheet.getByRole('button', {name: 'Cancel'})).toBeVisible();
      await reply(page, {turn, type: 'say', text: 'All', final: false});
      await expect(sheet.getByRole('status')).toContainText('All');
      await reply(page, {turn, type: 'action', tool: 'service_status', text: 'Check the home-server services', ok: true});
      await reply(page, {turn, type: 'say', text: 'All services are up.', final: true});
      await reply(page, {turn, type: 'done'});
      await expect(sheet.getByRole('status')).toContainText('All services are up.');
      await expect(sheet.getByRole('status')).toContainText('✓ Check the home-server services');
      await expect(sheet.getByRole('button', {name: 'Cancel'})).toBeHidden();
      expect(await page.evaluate(() => window.spoken)).toEqual([['All services are up.', turn]]);
    });

    test('events of an old turn are ignored', async ({page}) => {
      await openWake(page);
      const {sheet, turn} = await ask(page, 'is the server ok');
      await reply(page, {turn: '00000000-0000-4000-8000-000000000000', type: 'say', text: 'From another turn.', final: true});
      await reply(page, {turn, type: 'say', text: 'This turn.', final: false});
      await expect(sheet.getByRole('status')).toContainText('This turn.');
      await expect(sheet.getByRole('status')).not.toContainText('From another turn.');
      expect(await page.evaluate(() => window.spoken)).toEqual([]);
    });

    test('empty transcript sends nothing', async ({page}) => {
      await openWake(page);
      await page.locator('#homeNav .home-voice').click();
      const sheet = page.getByRole('dialog', {name: 'Voice command'});
      await sheet.getByRole('button', {name: 'Record'}).click();
      await speech(page, 'final', '');
      await expect(sheet.getByText('I did not hear a request.', {exact: true})).toBeVisible();
      await expect(sheet.getByRole('button', {name: 'Ask', exact: true})).toBeDisabled();
      expect(await asks(page)).toEqual([]);
    });

    test('stop word cancels the turn', async ({page}) => {
      await openWake(page);
      const {sheet, turn} = await ask(page, 'tell me a long story');
      await sheet.getByRole('button', {name: 'Record'}).click();
      await speech(page, 'final', 'Stop.');
      await expect(sheet).toBeHidden();
      const cancels = await page.evaluate(() => window.requests.filter(r => r.path.endsWith('/panel-home/assistant-cancel')));
      expect(cancels.map(r => r.query.id)).toEqual([turn]);
      expect(await asks(page)).toHaveLength(1);
    });

    test('not-ready error is shown and spoken', async ({page}) => {
      await openWake(page);
      const {sheet, turn} = await ask(page, 'what is the weather');
      const text = 'Claude Code is not ready on the laptop: Claude Code is not installed on this laptop.';
      await reply(page, {turn, type: 'error', code: 'not-ready', text});
      await expect(sheet.getByRole('status')).toContainText(text);
      await expect(sheet.getByRole('button', {name: 'Cancel'})).toBeHidden();
      expect(await page.evaluate(() => window.spoken)).toEqual([[text, turn]]);
    });

    for (const [name, settings, speakOk] of [['speakReplies off', {speakReplies: false}, true], ['speak() refused', {}, false]]) {
      test('hold is released when nothing is spoken: ' + name, async ({page}) => {
        await openWake(page, {settings});
        await page.evaluate(ok => { window.speakOk = ok; }, speakOk);
        const sheet = await detect(page);
        await speech(page, 'final', 'is the server ok');
        await sheet.getByRole('button', {name: 'Ask', exact: true}).click();
        const turn = await askedTurn(page);
        expect(await page.evaluate(() => window.releases)).toBe(0);
        await reply(page, {turn, type: 'say', text: 'All services are up.', final: true});
        await expect(sheet.getByRole('status')).toContainText('All services are up.');
        expect(await page.evaluate(() => window.releases)).toBe(1);
        await reply(page, {turn, type: 'done'});
        await sheet.getByRole('button', {name: 'Close'}).click();
        expect(await page.evaluate(() => window.releases)).toBe(1);
      });
    }

    test('sheet fits with a three-line reply', async ({page}) => {
      await openWake(page);
      const {sheet, turn} = await ask(page, 'is the server ok');
      await reply(page, {turn, type: 'say', final: false,
        text: 'The home server is up. Home Assistant answers, the intercom answers and AI Dev answers. Cadence and It\'s a Plan need a sign-in.'});
      await expect(sheet.getByRole('status')).toContainText('need a sign-in');
      for (const name of ['Cancel', 'Ask']) {
        const button = sheet.getByRole('button', {name, exact: true});
        await button.scrollIntoViewIfNeeded();
        await expect(button).toBeVisible();
        await expect(button).toBeInViewport();
      }
      const overflow = await sheet.evaluate(el => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test('direct mode sends without a tap', async ({page}) => {
      const {sheet} = await direct(page);
      const [request] = await asks(page);
      expect(request.query.mode).toBe('direct');
      expect(request.body.text).toBe('turn off the desk lamp');
      await expect(sheet.getByRole('status')).toContainText('Sent');
      await expect(sheet.getByRole('button', {name: 'Cancel'})).toBeVisible();
    });

    test('spoken confirmation flow', async ({page}) => {
      const {sheet, turn} = await direct(page);
      const before = await page.evaluate(() => { window.listenId = 9; return window.listens; });
      await reply(page, {turn, type: 'confirm', id: 'c1', text: 'Turn off Desk lamp?', timeoutMs: 20000});
      await expect(sheet.getByText('Turn off Desk lamp?', {exact: true})).toBeVisible();
      await expect(sheet.getByRole('button', {name: 'Yes', exact: true})).toBeVisible();
      expect(await page.evaluate(() => window.spoken)).toEqual([['Turn off Desk lamp?', 'c1']]);
      expect(await page.evaluate(() => window.listens)).toBe(before); // not while the question is said
      await page.evaluate(() => window.onSpeechDone('c1', true));
      await expect.poll(() => page.evaluate(() => window.listens)).toBe(before + 1);
      await page.evaluate(() => window.onAndroidSpeech('final', 'Yes.', 9));
      await expect.poll(() => confirms(page)).toEqual([{id: 'c1', value: 'yes'}]);
      await expect(sheet.getByRole('button', {name: 'Yes', exact: true})).toBeHidden();
    });

    test('tapping No posts no', async ({page}) => {
      const {sheet, turn} = await direct(page);
      await reply(page, {turn, type: 'confirm', id: 'c2', text: 'Run the shortcut Terminal?', timeoutMs: 20000});
      await sheet.getByRole('button', {name: 'No', exact: true}).click();
      await expect.poll(() => confirms(page)).toEqual([{id: 'c2', value: 'no'}]);
      await expect(sheet.getByText('Run the shortcut Terminal?', {exact: true})).toBeHidden();
    });

    test('an unanswered question ends after its time and posts nothing', async ({page}) => {
      const {sheet, turn} = await direct(page);
      await reply(page, {turn, type: 'confirm', id: 'c3', text: 'Run the shortcut Terminal?', timeoutMs: 1000});
      await page.evaluate(() => window.onSpeechDone('c3', true));
      await expect(sheet.getByRole('button', {name: 'Yes', exact: true})).toBeVisible();
      await expect(sheet.getByRole('button', {name: 'Yes', exact: true})).toBeHidden({timeout: 4000});
      expect(await confirms(page)).toEqual([]);
    });

    test('approval event is shown and spoken', async ({page}) => {
      const {sheet, turn} = await direct(page, 'open the front door');
      const text = 'Tap Allow on the phone to open the front door.';
      await reply(page, {turn, type: 'approval', id: 'a1', text});
      await expect(sheet.getByRole('status')).toContainText(text);
      expect(await page.evaluate(() => window.spoken)).toEqual([[text, 'a1']]);
      await page.evaluate(() => window.onSpeechDone('a1', true));
      expect(await page.evaluate(() => window.releases)).toBe(0); // the hold lasts until the reply
    });

    test('notice is shown and spoken outside a turn', async ({page}) => {
      await openWake(page);
      const text = 'phonebox: All tests passed.';
      await page.evaluate((text) => window.onAgentStream('event',
        JSON.stringify({seq: 9, kind: 'assistant', data: {type: 'notice', text}, at: Date.now()})), text);
      await expect(page.locator('#toast')).toContainText(text);
      await expect(page.locator('#toast')).toBeInViewport();
      expect(await page.evaluate(() => window.spoken)).toEqual([[text, expect.stringMatching(/^notice-/)]]);
    });

    test('notice is shown, not spoken, with spoken replies off', async ({page}) => {
      await openWake(page, {settings: {speakReplies: false}});
      await reply(page, {type: 'notice', text: 'phonebox: All tests passed.'});
      await expect(page.locator('#toast')).toContainText('phonebox: All tests passed.');
      expect(await page.evaluate(() => window.spoken)).toEqual([]);
    });

    test('a notice leaves the running turn alone', async ({page}) => {
      await openWake(page);
      const {sheet, turn} = await ask(page, 'is the server ok');
      await reply(page, {type: 'notice', text: 'phonebox: All tests passed.'});
      await expect(page.locator('#toast')).toContainText('phonebox: All tests passed.');
      await expect(sheet.getByRole('status')).toContainText('Waiting for the reply');
      await reply(page, {turn, type: 'say', text: 'All services are up.', final: true});
      await expect(sheet.getByRole('status')).toContainText('All services are up.');
    });

    test('wake word is off without voiceControl', async ({page}) => {
      await openWake(page, {voiceControl: false});
      await expect(page.locator('#homeNav .home-voice')).toHaveCount(0);
      await expect.poll(() => lastConfig(page)).toEqual({enabled: false, phrase: 'dexter', sensitivity: 'normal', online: true});
    });
  });
}

test.describe('Ask PhoneBox over time', () => {
  test('stream lost during a turn', async ({page}) => {
    await page.clock.install();
    await openWake(page);
    const {sheet} = await ask(page, 'is the server ok');
    await page.evaluate(() => { window.down = true; window.onAgentStream('close', '{}'); });
    await page.clock.fastForward(10000);
    await expect(sheet.getByRole('status')).toContainText('Lost the laptop connection.');
    await expect(sheet.getByRole('button', {name: 'Cancel'})).toBeHidden();
  });

  test('a working poll keeps the turn when the stream closes', async ({page}) => {
    await page.clock.install();
    await openWake(page);
    const {sheet, turn} = await ask(page, 'is the server ok');
    await page.evaluate(() => window.onAgentStream('close', '{}'));
    const stateAt = () => page.evaluate(async () => (await import('/panel/main.js')).lastStateAt);
    // 15 s in steps of 1 s: the state poll answers between the steps, as it does every second on the phone
    for (let i = 0; i < 15; i++) {
      const before = await stateAt();
      await page.clock.fastForward(1000);
      await expect.poll(stateAt).toBeGreaterThan(before);
    }
    await expect(sheet.getByRole('button', {name: 'Cancel'})).toBeVisible();
    await reply(page, {turn, type: 'say', text: 'All services are up.', final: true});
    await expect(sheet.getByRole('status')).toContainText('All services are up.');
    await expect(sheet.getByRole('status')).not.toContainText('Lost the laptop connection.');
  });

  test('follow-up keeps the conversation', async ({page}) => {
    await page.clock.install();
    await openWake(page);
    const first = await ask(page, 'turn on the desk lamp');
    await reply(page, {turn: first.turn, type: 'say', text: 'Done.', final: true});
    await reply(page, {turn: first.turn, type: 'done'});
    await page.clock.fastForward(30000);
    const second = await ask(page, 'turn it off again', 2);
    await reply(page, {turn: second.turn, type: 'say', text: 'Done.', final: true});
    await reply(page, {turn: second.turn, type: 'done'});
    await page.clock.fastForward(121000);
    await ask(page, 'what time is it', 3);
    const convs = (await asks(page)).map(r => r.query.conv);
    expect(convs[1]).toBe(convs[0]);
    expect(convs[2]).not.toBe(convs[1]);
  });
});

test.describe('Voice assistant settings', () => {
  test('the tier list shows each tool with its tier and saves a change', async ({page}) => {
    await page.goto('/settings/#general');
    await expect(page.locator('#assistantBrainState')).toHaveText('Claude Code is ready on this laptop.');
    const tiers = page.locator('#assistantTiers select');
    await expect(tiers).toHaveCount(19);
    await expect(page.locator('#assistantTiers label').first()).toHaveText('Laptop status');
    await expect(page.locator('#assistantTier-run_shortcut')).toHaveValue('confirm');
    await expect(page.getByLabel('Start and stop containers')).toHaveValue('tap');
    await expect(page.locator('#assistantTiers label').last()).toHaveText('Type on the laptop');
    await expect(page.getByLabel('Laptop volume')).toHaveValue('auto');
    await page.getByLabel('Laptop volume').selectOption('tap');
    expect(await page.evaluate(() => cfg.assistant.tiers.set_volume)).toBe('tap');
    await expect(page.locator('#save')).toBeEnabled();
  });
});

test.describe('Owner MCP servers in the settings', () => {
  test('a chosen server gets a tier, Tap first; a cleared one loses it', async ({page}) => {
    await page.goto('/settings/#general');
    const github = page.getByRole('checkbox', {name: 'github'});
    await expect(github).not.toBeChecked();
    await expect(page.getByLabel('Tier')).toHaveCount(0);
    await github.check();
    expect(await page.evaluate(() => cfg.assistant.mcpServers)).toEqual(['github']);
    await expect(page.getByLabel('Tier')).toHaveValue('tap');
    await page.getByLabel('Tier').selectOption('auto');
    expect(await page.evaluate(() => cfg.assistant.tiers['mcp:github'])).toBe('auto');
    await expect(page.locator('#save')).toBeEnabled();
    await github.uncheck();
    expect(await page.evaluate(() => [cfg.assistant.mcpServers, cfg.assistant.tiers['mcp:github']])).toEqual([[], undefined]);
    await expect(page.getByLabel('Tier')).toHaveCount(0);
  });
});

test('confirmAnswer accepts only a clear yes', async ({page}) => {
  await page.goto('/panel/');
  const r = await page.evaluate(async () => {
    const {confirmAnswer} = await import('./assistant.js'); // resolved against the panel page URL
    return ['yes', 'Yes.', 'yes please', 'okay', 'yes no', 'yeah maybe', 'not yet', '', 'turn off the lights'].map(confirmAnswer);
  });
  expect(r).toEqual(['yes', 'yes', 'yes', 'yes', 'no', 'no', 'no', 'no', 'no']);
});
