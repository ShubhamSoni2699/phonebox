// The Studio theme (Settings › Display › Theme), its surface preset and the st-* components the project widgets use.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const STUDIO_CSS = path.join(__dirname, '..', '..', 'android', 'app', 'src', 'main', 'assets', 'www', 'studio.css');

async function usePanel(page, config) {
  await page.addInitScript((extra) => {
    const config = JSON.stringify({
      night: { enabled: false }, rules: [], shortcuts: [],
      pages: [{ id: 'studio-test', title: 'Studio', widgets: [
        { id: 'c', type: 'clock', x: 0, y: 0, w: 6, h: 3 },
        { id: 'g', type: 'github', x: 6, y: 0, w: 6, h: 6 },
        { id: 's', type: 'stat', x: 0, y: 3, w: 3, h: 3, options: { metric: 'cpu' } },
      ] }],
      ...extra,
    });
    localStorage.setItem('cfg', config);
    localStorage.setItem('pb-demo-config', config);
  }, config);
  await page.goto('/panel/');
  await expect(page.locator('[data-id="studio-test"] .w-github')).toBeVisible();
}

/** Adds markup inside the first clock widget (so the widget's font scale applies) and returns its root element's handle. */
async function mount(page, html) {
  return page.evaluateHandle((markup) => {
    const holder = document.createElement('div');
    holder.innerHTML = markup;
    const el = holder.firstElementChild;
    document.querySelector('.w-clock').append(el);
    return el;
  }, html);
}

test('Studio loads Instrument Sans and still draws the rupee sign', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio' } });
  // fonts.check() is also true when no such face is declared at all, so look for the loaded face itself
  const ok = await page.evaluate(async () => {
    await document.fonts.load('12px "Instrument Sans"');
    return [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Instrument Sans' && f.status === 'loaded');
  });
  expect(ok).toBe(true);
  const card = await mount(page, '<div class="st-card"><span class="st-hero">₹</span></div>');
  const w = await card.evaluate((c) => c.querySelector('.st-hero').getBoundingClientRect().width);
  expect(w).toBeGreaterThan(4); // a real glyph: Instrument Sans has no ₹, so the Roboto fallback draws it
});

test('Studio theme sets its ground, ink and sentence-case titles', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio' } });
  await expect(page.locator('body')).toHaveAttribute('data-theme', 'studio');
  const s = await page.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    label: getComputedStyle(document.querySelector('.w-github .s-label')).textTransform,
    font: getComputedStyle(document.body).fontFamily,
  }));
  expect(s.bg).toBe('rgb(16, 19, 23)');
  expect(s.label).toBe('none');
  expect(s.font).toContain('Instrument Sans');
});

test('leaving Studio restores the original look', async ({ page }) => {
  await usePanel(page, { display: { theme: 'default' } });
  const s = await page.evaluate(() => ({
    label: getComputedStyle(document.querySelector('.w-github .s-label')).textTransform,
    font: getComputedStyle(document.body).fontFamily,
  }));
  expect(s.label).toBe('uppercase');
  expect(s.font).not.toContain('Instrument Sans');
});

test('Font size scales Studio rules', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio', appearance: { fontScale: 150 } } });
  const card = await mount(page, '<div class="st-card"><div class="st-hd"><span class="st-t">Today</span></div></div>');
  const px = await card.evaluate((c) => parseFloat(getComputedStyle(c.querySelector('.st-hd')).fontSize));
  expect(px).toBeCloseTo(18, 0); // 12 px × 1.5
});

test('meter steps turn amber at 70% and red at 90%', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio' } });
  const card = await mount(page, '<div class="st-card"><b class="st-meter warn" style="--p:75"><i></i></b><b class="st-meter crit" style="--p:95"><i></i></b></div>');
  const steps = await card.evaluate((c) => [...c.querySelectorAll('.st-meter > i')].map((i) => getComputedStyle(i).backgroundImage));
  expect(steps[0]).toContain('rgb(251, 179, 21)');
  expect(steps[1]).toContain('rgb(220, 60, 61)');
});

test('masked amounts hide the value and keep percentages', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio' } });
  const card = await mount(page, '<div class="st-card masked"><span class="amt"><span class="a-v">₹22.37 L</span><span class="a-m">₹ ••••</span></span><span class="pct">+0.92%</span></div>');
  const r = await card.evaluate((c) => {
    const vis = (s) => getComputedStyle(c.querySelector(s)).display !== 'none';
    return { v: vis('.a-v'), m: vis('.a-m'), p: vis('.pct') };
  });
  expect(r).toEqual({ v: false, m: true, p: true });
  await card.evaluate((c) => c.classList.remove('masked'));
  const shown = await card.evaluate((c) => getComputedStyle(c.querySelector('.a-v')).display !== 'none' && getComputedStyle(c.querySelector('.a-m')).display === 'none');
  expect(shown).toBe(true);
});

test('Studio components keep to old WebViews and stay still', () => {
  const css = fs.readFileSync(STUDIO_CSS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // every color-mix() has a plain value for the same property just before it (WebView 83 drops the whole declaration)
  for (const rule of css.match(/\{[^{}]*\}/g) || []) {
    const decls = rule.slice(1, -1).split(';').map((d) => d.trim()).filter(Boolean);
    decls.forEach((d, i) => {
      if (!d.includes('color-mix(')) return;
      const prop = d.split(':')[0].trim();
      const before = decls[i - 1];
      expect(before && before.split(':')[0].trim() === prop && !before.includes('color-mix('), `fallback before "${d}"`).toBe(true);
    });
  }
  expect(css).not.toMatch(/box-shadow:(?!\s*none\s*[;}])/);
  expect(css).not.toContain('backdrop-filter');
  expect(css).not.toMatch(/\binfinite\b/);
});

test('the Studio preset resolves to 14 px corners and 8 px gaps, and a page preset still wins', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio', appearance: { style: 'studio' } } });
  const r = await page.evaluate(() => ({
    g: PhoneBoxAppearance.resolve({ style: 'studio' }),
    p: PhoneBoxAppearance.resolve({ style: 'studio' }, { style: 'flat' }),
  }));
  expect(r.g).toMatchObject({ style: 'studio', radius: 14, gap: 8, padding: 10, border: true, shadow: false });
  expect(r.p).toMatchObject({ style: 'flat', radius: 12, border: false });
});

const POLISHED = [
  { id: 'c', type: 'clock', x: 0, y: 0, w: 6, h: 3 },
  { id: 'm', type: 'media', x: 6, y: 0, w: 6, h: 3 },
  { id: 's', type: 'stat', x: 0, y: 3, w: 3, h: 3, options: { metric: 'net' } },
  { id: 'g', type: 'github', x: 3, y: 3, w: 5, h: 3 },
  { id: 'q', type: 'sessions', x: 8, y: 3, w: 4, h: 3 },
];

test('Studio drops spaced capitals and text shadows from existing widgets', async ({ page }) => {
  await usePanel(page, { display: { theme: 'studio' }, pages: [{ id: 'studio-test', title: 'Studio', widgets: POLISHED }] });
  await expect(page.locator('.w-media .m-app')).toBeVisible();
  const r = await page.evaluate(() => {
    const css = (sel) => { const e = document.querySelector(sel); const s = getComputedStyle(e); return { t: s.textTransform, ls: s.letterSpacing, sh: s.textShadow }; };
    return { gh: css('.w-github .gh-sec'), app: css('.w-media .m-app'), label: css('.w-stat .t-label'), val: css('.w-stat .t-val') };
  });
  for (const k of ['gh', 'app']) expect(r[k].t, k).toBe('none');
  for (const k of ['gh', 'app', 'label']) expect(['normal', '0px']).toContain(r[k].ls);
  expect(r.val.sh).toBe('none');
});

for (const viewport of [{ width: 780, height: 360 }, { width: 360, height: 780 }]) {
  test(`Studio keeps the most-seen widgets inside their boxes at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const widgets = [...POLISHED,
      { id: 'w', type: 'weather', x: 0, y: 0, w: 3, h: 2 }, { id: 'a', type: 'quotas', x: 0, y: 0, w: 6, h: 6 },
      { id: 'k', type: 'calendar', x: 0, y: 0, w: 4, h: 4 }, { id: 'd', type: 'shortcuts', x: 0, y: 0, w: 6, h: 3 },
      { id: 'p', type: 'push', x: 0, y: 0, w: 3, h: 2, options: { key: 'demo' } }];
    // one widget per page, so each gets the size it has on a real page
    const pages = widgets.map((w) => ({ id: 'p-' + w.id, title: w.type, widgets: [{ ...w, x: 0, y: 0 }] }));
    await usePanel(page, { display: { theme: 'studio', orientation: 'auto', appearance: { style: 'studio' } }, pages: [{ id: 'studio-test', title: 'Studio', widgets: [{ id: 'g', type: 'github', x: 0, y: 0, w: 6, h: 6 }] }, ...pages] });
    const over = await page.evaluate(() => [...document.querySelectorAll('.w')].filter((b) => b.offsetParent && (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1)).map((b) => b.className));
    expect(over).toEqual([]);
  });
}
