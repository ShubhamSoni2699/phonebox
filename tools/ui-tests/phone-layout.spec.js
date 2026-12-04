// The owner's pages on their phone: 610 × 320 CSS px in landscape. The tests elsewhere use 780 × 360, where these pages
// fit; on the phone, text was cut off without an ellipsis, lists ended on a line cut in half and icons covered names.
// Each page here, as its template makes it and with sample data, must show none of that in the Studio theme.
const { test, expect } = require('@playwright/test');
const { ownerPage, openOnPhone, layoutFaults } = require('./phone-size.js');

const PAGES = ['home', 'ai', 'work', 'system', 'procs', 'deck', 'music', 'trackit-stocks', 'trackit-cash', 'aidev', 'cadence', 'itsaplan',
  'home-music', 'home-intercom', 'home-alerts', 'home-server', 'home-server-health'];

for (const id of PAGES) {
  test(`${id} fits the owner's 610 × 320 phone`, async ({ page }) => {
    await openOnPhone(page, [ownerPage(id)]);
    const dots = page.locator('.stack-dot');
    const count = await dots.count();
    for (let i = 0; i < Math.max(1, count); i++) {
      if (count) {
        await dots.nth(i).click();
        await expect(dots.nth(i)).toHaveClass(/active/);
        await expect(page.locator('.stack-item.active')).not.toContainText('Loading');
      }
      await expect.poll(() => page.evaluate(layoutFaults)).toEqual([]);
    }
    if (id === 'deck' || id === 'home-intercom') await expect(page.locator('.deck-grid .key')).toHaveCount(id === 'deck' ? 9 : 6);
  });
}

test('server vitals share a row and a long status leaves space for uptime', async ({ page }) => {
  await openOnPhone(page, [ownerPage('home-server')]);
  const readings = page.locator('.hs-vitals .hs-v');
  await expect(readings).toHaveCount(4);
  const tops = await readings.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
  const head = page.locator('.hs-head');
  await head.locator('b').evaluate(el => { el.textContent = 'Partly unknown'; });
  const uptime = head.locator('.st-sub');
  await expect(uptime).toBeVisible();
  expect(await uptime.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('both cash charts give their visible axis labels separate space', async ({ page }) => {
  await openOnPhone(page, [ownerPage('trackit-cash')]);
  const balanceTitle = page.locator('.w-tk-balance .st-t');
  await expect(balanceTitle).toHaveText('Balance');
  expect(await balanceTitle.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  for (const selector of ['.wk-c span', '.project-flow-chart .bc span']) {
    const labels = page.locator(selector);
    const separated = await labels.evaluateAll(nodes => {
      const labels = nodes.filter(node => getComputedStyle(node).visibility === 'visible');
      const ranges = labels.map(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect();
      });
      return ranges.length >= 2 && ranges.slice(1).every((rect, i) => rect.left >= ranges[i].right + 1);
    });
    expect(separated).toBe(true);
  }
});

test('long app names and status labels fit on the same tile and the list reaches the last app', async ({ page }) => {
  await openOnPhone(page, [ownerPage('home-server-health')]);
  const list = page.locator('.w-hs-apps .project-body');
  await expect(list.locator('.tile')).toHaveCount(6);
  await list.locator('.tile b bdi').first().evaluate(el => { el.textContent = 'AI Development Platform'; });
  await list.locator('.tile b bdi').nth(3).evaluate(el => { el.textContent = 'AI Development Platform'; });
  const fits = await list.evaluate(el => {
    const tiles = [...el.querySelectorAll('.tile')];
    const within = tiles.every(tile => {
      const t = tile.getBoundingClientRect(), b = tile.querySelector('b').getBoundingClientRect();
      const status = tile.querySelector('.hs-as').getBoundingClientRect();
      return b.top >= t.top && b.bottom <= status.top + 1 && status.bottom <= t.bottom;
    });
    const bottom = el.getBoundingClientRect().bottom + 1;
    const firstTwoRowsFit = tiles[3].getBoundingClientRect().bottom <= bottom;
    el.scrollTop = el.scrollHeight;
    return within && firstTwoRowsFit && tiles[tiles.length - 1].getBoundingClientRect().bottom <= bottom;
  });
  expect(fits).toBe(true);
});

test('quota carousel controls leave the provider message readable', async ({ page }) => {
  await openOnPhone(page, [ownerPage('ai')]);
  const card = page.locator('.q-card').last();
  const dots = card.locator('.q-dots');
  await expect(dots.getByRole('button').first()).toBeVisible();
  const result = await card.evaluate(card => {
    const foot = card.querySelector('.q-foot');
    foot.replaceChildren(Object.assign(document.createElement('span'), { className: 'q-err', textContent: 'Not signed in to this provider' }));
    const bounds = foot.getBoundingClientRect(), dots = card.querySelector('.q-dots').getBoundingClientRect();
    return foot.scrollHeight <= foot.clientHeight + 1 && bounds.right <= dots.left && dots.bottom <= card.getBoundingClientRect().bottom;
  });
  expect(result).toBe(true);
  await dots.getByRole('button').last().click();
  await expect(page.locator('.q-dot').last()).toHaveAttribute('aria-pressed', 'true');
});
