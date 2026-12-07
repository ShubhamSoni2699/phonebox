const { test, expect } = require('@playwright/test');

// The owner's phone shows the panel at 610 x 320 CSS px, with Sessions and GitHub side by side under the Home bar (a
// shorter card stands in for that bar here). The GitHub card showed only the pull requests that fit and dropped the
// rest. Now its lists scroll, so each one can be reached.
test.use({ viewport: { width: 610, height: 320 } });
const PAGES = [{ id: 'ai', title: 'AI', icon: '', enabled: true, widgets: [
  { id: 's', type: 'sessions', x: 0, y: 0, w: 7, h: 6 }, { id: 'g', type: 'github', x: 7, y: 0, w: 5, h: 4 }] }];

async function open(page) {
  await page.goto('/panel/');
  await page.evaluate((pages) => {
    const cfg = JSON.parse(localStorage.getItem('pb-demo-config') || 'null') || {};
    localStorage.setItem('pb-demo-config', JSON.stringify({ ...cfg, pages, rules: [], shortcuts: cfg.shortcuts || [] }));
  }, PAGES);
  await page.reload();
  await expect(page.locator('.w-github .gh-pr .rp').first()).toBeVisible();
}

test('the GitHub card lists every review request and pull request of the demo', async ({ page }) => {
  await open(page);
  const card = page.locator('.w-github');
  // the demo has three review requests and four pull requests of the owner
  for (const name of ['api#412', 'web#1288', 'infra#77', 'api#409', 'web#1281', 'cli#53', 'docs#210'])
    await expect(card.locator('.gh-pr', { hasText: name })).toHaveCount(1);
});

test('a swipe up on the GitHub card brings its last pull request into view', async ({ page }) => {
  await open(page);
  const card = page.locator('.w-github');
  await card.locator('.gh-sec').first().hover();
  await page.mouse.wheel(0, 2000);
  await expect(card.locator('.gh-pr', { hasText: 'docs#210' })).toBeInViewport({ ratio: 1 });
  // the header stays in place
  await expect(card.locator('.w-head')).toBeInViewport({ ratio: 1 });
});
