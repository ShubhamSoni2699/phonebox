const { test, expect } = require('@playwright/test');

// The owner's phone shows the panel at 610 x 320 CSS px. There a Claude Code or Codex permission card squeezed a long
// command into one line: the rest could not be read before Allow. The card keeps room for the command, scrolls to its
// last line, and keeps Allow and Deny on screen while it scrolls.
test.use({ viewport: { width: 610, height: 320 } });

const COMMAND = [
  'cd /home/me/work/phonebox && JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 ./gradlew :app:assembleDebug',
  '  && adb -s 5200943cb8e1557b install -r app/build/outputs/apk/debug/app-debug.apk',
  '  && adb shell am start -W -n net.oxog.phonebox.deskpanel/.MainActivity',
  '  && rg -n "TODO|FIXME" --glob "!node_modules" .',
  '  && rm -rf build/tmp',
].join('\n');
const CLAUDE = { tool: 'Run a command', source: 'Claude Code', detail: COMMAND, project: 'phonebox',
  description: 'Build the APK, install it on the phone and run the UI tests afterwards so we can see the results',
  cwd: '/home/me/Programming/ProjectX/phonebox/.claude/worktrees/voice-assistant' };
// a high-risk card adds its warning line, and opens with the whole command
const CODEX_RISK = { ...CLAUDE, source: 'Codex', description: 'Codex wants to run the build', highRisk: true };
const EDIT = { tool: 'Edit a file', source: 'Codex', project: 'docs-site',
  detail: 'src/routes/billing.ts\n\n' + Array.from({ length: 30 }, (_, i) => `export const limit${i + 1} = ${i + 1};`).join('\n') };

async function show(page, ...cards) {
  await page.goto('/panel/');
  await expect(page.locator('.w').first()).toBeVisible();
  for (const c of cards) await page.evaluate((card) => window.PhoneBoxDemo.ask(card), c);
  await expect(page.locator('#approval')).toBeVisible();
}

// a swipe up over the card: the wheel scrolls whatever part of the card scrolls
async function scrollToEnd(page) {
  await page.locator('#apTool').hover();
  await page.mouse.wheel(0, 3000);
  await page.waitForTimeout(300);
}

// How much of the command box is on screen above the buttons, and whether its own box hides text.
const commandView = (page) => page.locator('#apDetail').evaluate((el) => {
  const r = el.getBoundingClientRect();
  const buttons = document.getElementById('apAllow').getBoundingClientRect().top;
  let top = Math.max(r.top, 0), bottom = Math.min(r.bottom, buttons, innerHeight);
  for (let p = el.parentElement; p; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowY === 'visible') continue;
    const pr = p.getBoundingClientRect();
    top = Math.max(top, pr.top);
    bottom = Math.min(bottom, pr.bottom);
  }
  return { visible: Math.max(0, bottom - top), hidesText: el.scrollHeight > el.clientHeight + 1, endShown: bottom >= r.bottom - 1 };
});

for (const [name, card] of [['Claude Code', CLAUDE], ['a high-risk Codex', CODEX_RISK]]) {
  test(`${name} card keeps at least three lines of a long command on screen when it opens`, async ({ page }) => {
    await show(page, card);
    const lineHeight = await page.locator('#apDetail').evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect((await commandView(page)).visible).toBeGreaterThanOrEqual(3 * lineHeight);
    await expect(page.getByRole('button', { name: 'Allow' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Deny' })).toBeInViewport({ ratio: 1 });
  });
}

test('the card scrolls to the last line of a long command, with Allow and Deny still on screen', async ({ page }) => {
  await show(page, CLAUDE);
  await scrollToEnd(page);
  const view = await commandView(page);
  expect(view.hidesText).toBe(false);
  expect(view.endShown).toBe(true);
  await expect(page.getByRole('button', { name: 'Allow' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Deny' })).toBeInViewport({ ratio: 1 });
});

test('the next card opens at its top, not where the answered card was scrolled to', async ({ page }) => {
  await show(page, EDIT, CLAUDE);
  await expect(page.locator('#apTool')).toHaveText('Edit a file');
  await page.getByRole('button', { name: 'Show more' }).click();
  await scrollToEnd(page);
  await page.getByRole('button', { name: 'Deny' }).click();
  await expect(page.locator('#apTool')).toHaveText('Run a command');
  await expect(page.locator('#apTool')).toBeInViewport({ ratio: 1 });
});

test('a card that comes after the card closed opens at its top too', async ({ page }) => {
  await show(page, EDIT);
  await page.getByRole('button', { name: 'Show more' }).click();
  await scrollToEnd(page);
  await page.getByRole('button', { name: 'Deny' }).click();
  await expect(page.locator('#approval')).toBeHidden();
  await page.evaluate((card) => window.PhoneBoxDemo.ask(card), CLAUDE);
  await expect(page.locator('#apTool')).toHaveText('Run a command');
  await expect(page.locator('#apTool')).toBeInViewport({ ratio: 1 });
});

test('Show more opens the whole of a long edit, and the card scrolls to its end', async ({ page }) => {
  await show(page, EDIT);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.locator('#apDetail')).toContainText('export const limit30 = 30;');
  await scrollToEnd(page);
  const view = await commandView(page);
  expect(view.hidesText).toBe(false);
  expect(view.endShown).toBe(true);
  await expect(page.getByRole('button', { name: 'Deny' })).toBeInViewport({ ratio: 1 });
});
