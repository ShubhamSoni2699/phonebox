// Settings › General › Voice assistant › Voice: which voice says the replies, the laptop voice's download (the demo's
// mock of /api/settings/voice steps 0 → 50 → 100), its voice and speed with a sample, the phone's engine and voice
// (the lists the phone reported), and the wake replies.
const { test, expect } = require('@playwright/test');

async function open(page, { assistant = {}, phone = null } = {}) {
  await page.goto('/panel/style.css');
  await page.evaluate(([assistant, phone]) => {
    localStorage.clear();
    localStorage.setItem('pb-demo-config', JSON.stringify({ display: { language: 'en', theme: 'default' }, pages: [],
      assistant: { enabled: true, ...assistant } }));
    if (phone) localStorage.setItem('pb-demo-voice-phone', JSON.stringify(phone));
  }, [assistant, phone]);
  await page.goto('/settings/#general');
  await expect(page.locator('section.on h2')).toHaveText('General');
}
const box = (page) => page.locator('#voiceBox');
const state = (page) => page.locator('#voiceModelState');
const values = (select) => select.locator('option').evaluateAll((o) => o.map((x) => x.value));
const labels = (select) => select.locator('option').evaluateAll((o) => o.map((x) => x.textContent));
const laptopVoice = (page) => page.locator('[data-bind="assistant.laptopVoice"]');
const engine = (page) => page.locator('[data-bind="assistant.phoneEngine"]');
const phoneVoice = (page) => page.locator('[data-bind="assistant.phoneVoice"]');

async function recordSaves(page) {
  await page.evaluate(() => {
    const original = window.fetch;
    window.__savedBodies = [];
    window.__fetched = [];
    window.fetch = (url, options) => {
      window.__fetched.push(String(url));
      if (String(url).includes('/api/settings') && options?.method === 'PUT') window.__savedBodies.push(options.body);
      return original(url, options);
    };
  });
}
async function save(page) {
  await page.locator('#save').click();
  await expect(page.locator('#toast')).toHaveText(/^Saved/);
  return JSON.parse((await page.evaluate(() => window.__savedBodies)).at(-1));
}

test('the voice block shows the laptop voices and the phone\'s engines', async ({ page }) => {
  await open(page);
  await expect(box(page).getByRole('heading', { name: 'Voice' })).toBeVisible();
  await expect(page.locator('[data-bind="assistant.voice"]')).toHaveValue('laptop');
  await expect.poll(() => values(laptopVoice(page))).toEqual(['af_heart', 'bf_emma', 'bm_george']);
  await expect(laptopVoice(page)).toHaveValue('af_heart');
  expect(await labels(laptopVoice(page))).toEqual(['Heart (US English, female)', 'Emma (UK English, female)', 'George (UK English, male)']);
  await expect.poll(() => values(engine(page))).toEqual(['', 'com.google.android.tts', 'com.samsung.SMT']);
  expect(await labels(engine(page))).toEqual(['Phone default', 'Speech Services by Google', 'Samsung text-to-speech']);
  await expect(page.locator('[data-bind="assistant.laptopSpeed"]')).toHaveValue('1');
  await expect(page.locator('[data-bind="assistant.phoneSpeed"]')).toHaveValue('1');
  await expect(page.locator('[data-bind="assistant.phonePitch"]')).toHaveValue('1');
  await expect(page.locator('[data-bind="assistant.wakeReply"]')).toBeChecked();
  await expect(page.locator('[data-bind="assistant.wakeReplies"]')).toHaveValue("Yes?\nMm-hmm?\nI'm listening.");
  await expect(state(page)).toHaveText('Not downloaded');
  await expect(box(page).getByRole('button', { name: 'Download (350 MB)' })).toBeVisible();
  await expect(box(page).getByRole('button', { name: 'Remove' })).toBeHidden();
  await expect(box(page).getByRole('button', { name: '▶ Sample' })).toBeDisabled();
  await expect(box(page).getByText('The phone has not sent its voices yet.')).toBeHidden();
});

test('Download shows progress and then Ready', async ({ page }) => {
  await open(page);
  await expect(state(page)).toHaveText('Not downloaded');
  await box(page).getByRole('button', { name: 'Download (350 MB)' }).click();
  await expect(state(page)).toHaveText(/^Downloading (0|50)%$/);
  await expect(state(page)).toHaveText('Downloading 50%', { timeout: 10000 });
  await expect(state(page)).toHaveText('Ready', { timeout: 10000 });
  await expect(box(page).getByRole('button', { name: 'Download (350 MB)' })).toBeHidden();
  await expect(box(page).getByRole('button', { name: '▶ Sample' })).toBeEnabled();
  await box(page).getByRole('button', { name: 'Remove' }).click();
  await expect(state(page)).toHaveText('Not downloaded');
});

test('▶ Sample plays the chosen voice at the chosen speed', async ({ page }) => {
  await open(page);
  await box(page).getByRole('button', { name: 'Download (350 MB)' }).click();
  await expect(state(page)).toHaveText('Ready', { timeout: 15000 });
  await page.evaluate(() => {
    window.__played = 0;
    HTMLMediaElement.prototype.play = function () { window.__played++; return Promise.resolve(); };
  });
  await recordSaves(page);
  await laptopVoice(page).selectOption('bm_george');
  await page.locator('[data-bind="assistant.laptopSpeed"]').fill('1.2');
  await box(page).getByRole('button', { name: '▶ Sample' }).click();
  await expect.poll(() => page.evaluate(() => window.__played)).toBe(1);
  expect((await page.evaluate(() => window.__fetched)).filter((u) => u.includes('/api/settings/voice/sample')))
    .toEqual(['/api/settings/voice/sample?voice=bm_george&speed=1.2']);
});

test('the phone voice list follows the chosen engine', async ({ page }) => {
  await open(page);
  await expect.poll(() => values(engine(page))).toHaveLength(3);
  // the phone default: every voice the phone sent
  expect(await values(phoneVoice(page))).toEqual(['', 'en-gb-x-rjs-local', 'en-us-x-iol-local', 'en-US-SMTf00']);
  await engine(page).selectOption('com.google.android.tts');
  expect(await values(phoneVoice(page))).toEqual(['', 'en-gb-x-rjs-local', 'en-us-x-iol-local']);
  expect(await labels(phoneVoice(page))).toEqual(['Phone default', 'en-gb-x-rjs-local (en-GB)', 'en-us-x-iol-local (en-US, needs the internet)']);
  await phoneVoice(page).selectOption('en-gb-x-rjs-local');
  await recordSaves(page);
  // another engine: its voices only, and the voice of the old engine is dropped
  await engine(page).selectOption('com.samsung.SMT');
  expect(await values(phoneVoice(page))).toEqual(['', 'en-US-SMTf00']);
  await expect(phoneVoice(page)).toHaveValue('');
  const saved = await save(page);
  expect(saved.assistant.phoneEngine).toBe('com.samsung.SMT');
  expect(saved.assistant.phoneVoice).toBe('');
});

test('wake replies save as a list', async ({ page }) => {
  await open(page);
  await recordSaves(page);
  await page.locator('[data-bind="assistant.wakeReplies"]').fill('Go ahead.\n\n   Yes, boss?  \n');
  await page.locator('label.switch', { has: page.locator('[data-bind="assistant.wakeReply"]') }).click();
  await page.locator('[data-bind="assistant.voice"]').selectOption('phone');
  const saved = await save(page);
  expect(saved.assistant.wakeReplies).toEqual(['Go ahead.', 'Yes, boss?']);
  expect(saved.assistant.wakeReply).toBe(false);
  expect(saved.assistant.voice).toBe('phone');
  await page.reload();
  await expect(page.locator('[data-bind="assistant.wakeReplies"]')).toHaveValue('Go ahead.\nYes, boss?');
  await expect(page.locator('[data-bind="assistant.wakeReply"]')).not.toBeChecked();
});

test('a saved config shows its own choices', async ({ page }) => {
  await open(page, { assistant: { voice: 'phone', laptopVoice: 'bm_george', laptopSpeed: 1.2, phoneEngine: 'com.samsung.SMT',
    phoneVoice: 'en-US-SMTf00', phoneSpeed: 1.5, phonePitch: 0.8 } });
  await expect(page.locator('[data-bind="assistant.voice"]')).toHaveValue('phone');
  await expect(laptopVoice(page)).toHaveValue('bm_george');
  await expect(page.locator('[data-bind="assistant.laptopSpeed"]')).toHaveValue('1.2');
  await expect(engine(page)).toHaveValue('com.samsung.SMT');
  await expect(phoneVoice(page)).toHaveValue('en-US-SMTf00');
  await expect(page.locator('[data-bind="assistant.phoneSpeed"]')).toHaveValue('1.5');
  await expect(page.locator('[data-bind="assistant.phonePitch"]')).toHaveValue('0.8');
});

test('without a phone report the hint shows', async ({ page }) => {
  await open(page, { phone: { engines: [], voices: [], reportedAt: 0 } });
  await expect(box(page).getByText('The phone has not sent its voices yet.')).toBeVisible();
  await expect.poll(() => values(laptopVoice(page))).toHaveLength(3);
  expect(await values(engine(page))).toEqual(['']);
  expect(await values(phoneVoice(page))).toEqual(['']);
});

test('an engine the phone no longer reports stays chosen', async ({ page }) => {
  await open(page, { assistant: { phoneEngine: 'com.example.tts', phoneVoice: 'old-voice' } });
  await expect.poll(() => values(engine(page))).toEqual(['', 'com.google.android.tts', 'com.samsung.SMT', 'com.example.tts']);
  await expect(engine(page)).toHaveValue('com.example.tts');
  await expect(phoneVoice(page)).toHaveValue('old-voice');
});
