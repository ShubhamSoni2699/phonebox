// Studio's Home and AI quotas (the "rows and bars" section of studio.css): each AI limit is a row with a bar filled to
// its percent and a tick where the time has got to, pace shows only when it needs you, and no text is under 12 px.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const STUDIO_CSS = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'www', 'studio.css');
const TEMPLATES = JSON.parse(fs.readFileSync(path.join(ROOT, 'agent', 'PhoneBox.Agent', 'templates.json'), 'utf8'));

const H = 3600_000, DAY = 86400_000;
/** Two services: Claude over its pace and at the limit, Codex with session details and credits. Times are offsets from
 *  now, turned into real times in the page so the pace is the same whenever the test runs. */
const QUOTAS = [
  { id: 'claude', name: 'Claude', plan: 'Max 5x', extra: 'Limit reached · resets Sun 20:47', limits: [
    { label: '5-hour session', percent: 86, windowSec: 5 * 3600, resetsIn: 2.6 * H },  // over: full before the reset
    { label: 'Weekly', percent: 30, windowSec: 7 * 86400, resetsIn: 3.5 * DAY },     // plenty left
    { label: 'Weekly · Fable', percent: 9, windowSec: 7 * 86400, resetsIn: 4 * DAY }, // plenty left
  ] },
  { id: 'codex', name: 'Codex', plan: 'Pro', extra: 'Credits: 1,250',
    codex: { model: 'Demo model', effort: 'high', totalTokens: 187000, totalInput: 150000, totalOutput: 37000, totalCached: 90000, totalReasoning: 12000, lastInput: 42000, contextWindow: 256000 },
    limits: [
      { label: '5-hour session', percent: 12, windowSec: 5 * 3600, resetsIn: 4.1 * H }, // on pace
      { label: 'Weekly', percent: 27, windowSec: 7 * 86400, resetsIn: 5.5 * DAY },     // over
    ] },
];
/** A service with four limits, which the widget lays out as a grid (Antigravity reports a 5-hour and a weekly limit for
 *  each model group). */
const FOUR_LIMITS = { id: 'antigravity', name: 'Antigravity', plan: 'Pro', extra: '', limits: [
  { label: '5-hour (Gemini)', percent: 20, windowSec: 5 * 3600, resetsIn: 3 * H },
  { label: 'Weekly (Gemini)', percent: 45, windowSec: 7 * 86400, resetsIn: 4 * DAY },
  { label: '5-hour (Claude)', percent: 62, windowSec: 5 * 3600, resetsIn: 1 * H },
  { label: 'Weekly (Claude)', percent: 71, windowSec: 7 * 86400, resetsIn: 2 * DAY },
] };

function configFor(theme, widgets) {
  return {
    night: { enabled: false }, rules: [], shortcuts: [],
    display: { theme, orientation: 'auto', idleReturnSec: 0, appearance: { style: theme === 'studio' ? 'studio' : 'default' } },
    pages: [{ id: 'p', title: 'Page', widgets: widgets.map((w, i) => ({ id: 'w' + i, ...w })) }],
  };
}

async function open(page, theme, widgets) {
  await page.addInitScript((c) => {
    localStorage.setItem('cfg', c);
    localStorage.setItem('pb-demo-config', c);
  }, JSON.stringify(configFor(theme, widgets)));
  await page.goto('/panel/');
  await expect(page.locator('.page .w').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function openQuotas(page, theme, quotas = QUOTAS) {
  await open(page, theme, [{ type: 'quotas', x: 0, y: 0, w: 12, h: 6, options: { providers: quotas.map((p) => p.id) } }]);
  await page.evaluate(async (providers) => {
    const { D, emit } = await import('/panel/main.js');
    const now = Date.now();
    D.quotas = { providers: providers.map((p) => ({ ...p, updatedAt: now - 120_000,
      limits: p.limits.map(({ resetsIn, ...l }) => ({ ...l, resetsAt: now + resetsIn })) })) };
    emit('quotas');
  }, quotas);
  await expect(page.locator('.w-quotas .q-card').first()).toBeVisible();
}

test('Studio draws each AI limit as a bar filled to its percent, with a tick where the time has got to', async ({ page }) => {
  await openQuotas(page, 'studio');
  await expect(page.locator('.w-quotas .q-ring')).toHaveCount(5);
  const rows = await page.locator('.w-quotas .q-ring').evaluateAll((rings) => rings.map((ring) => {
    // Codex's limits are meters (.q-meter) in the default theme, the others dials; Studio draws both the same way
    const dial = ring.querySelector('.q-dial, .q-meter');
    const bar = getComputedStyle(dial, '::before');
    const tick = getComputedStyle(dial, '::after');
    return {
      kind: dial.className.split(' ')[0],
      pct: dial.style.getPropertyValue('--pct').trim(),
      elapsed: parseFloat(dial.style.getPropertyValue('--elapsed')),
      own: [...dial.querySelectorAll('svg, .q-meter-track')].map((e) => getComputedStyle(e).display),
      bar: bar.backgroundImage, barHeight: parseFloat(bar.height),
      tick: tick.display, tickLeft: parseFloat(tick.marginLeft),
      width: ring.getBoundingClientRect().width,
      ring: getComputedStyle(ring).backgroundColor,
      weight: getComputedStyle(ring.querySelector('.q-pct')).fontWeight,
    };
  }));
  expect(rows.map((r) => r.kind)).toEqual(['q-dial', 'q-dial', 'q-dial', 'q-meter', 'q-meter']);
  expect(rows.map((r) => r.pct)).toEqual(['86', '30', '9', '12', '27']);
  for (const r of rows) {
    expect(r.own).toEqual(['none']); // the ring's svg or the meter's own track
    expect(r.barHeight).toBe(6);
    expect(r.bar).toContain(r.pct + '%');
    expect(r.tick).toBe('block');
    expect(Math.abs(r.tickLeft - (r.elapsed * r.width - 1))).toBeLessThanOrEqual(2);
    expect(r.ring).toBe('rgba(0, 0, 0, 0)'); // one level of cards: no card behind a row
    expect(r.weight).toBe(rows[0].weight);
  }
  expect(rows[0].bar).toContain('rgb(245, 158, 11)'); // 86%: the amber the widget sets from 80%
  expect(rows[3].bar).toContain('rgb(229, 231, 235)'); // Codex's own colour below 80%
});

test('Studio puts the page dots at the bottom right of the last card, level with its footer', async ({ page }) => {
  const cursor = { id: 'cursor', name: 'Cursor', plan: 'Pro', extra: '', limits: [
    { label: 'Monthly', percent: 40, windowSec: 30 * 86400, resetsIn: 12 * DAY },
  ] };
  await openQuotas(page, 'studio', [...QUOTAS, cursor]); // three services on pages of two
  await expect(page.locator('.w-quotas .q-dot')).toHaveCount(3);
  const r = await page.evaluate(() => {
    const box = (e) => e.getBoundingClientRect();
    const cards = [...document.querySelectorAll('.w-quotas .q-card')];
    const card = box(cards[cards.length - 1]), foot = box(cards[cards.length - 1].querySelector('.q-foot'));
    const dots = box(document.querySelector('.w-quotas .q-dots'));
    return { card: { left: card.left, right: card.right, bottom: card.bottom }, foot: (foot.top + foot.bottom) / 2,
      dots: { left: dots.left, right: dots.right, mid: (dots.top + dots.bottom) / 2, bottom: dots.bottom } };
  });
  expect(r.dots.left).toBeGreaterThan((r.card.left + r.card.right) / 2);
  expect(r.dots.right).toBeLessThanOrEqual(r.card.right);
  expect(r.dots.bottom).toBeLessThanOrEqual(r.card.bottom);
  expect(Math.abs(r.dots.mid - r.foot)).toBeLessThanOrEqual(4);
});

test('Studio shows pace only when it needs you and drops the repeats, keeping everything inside its card', async ({ page }) => {
  await openQuotas(page, 'studio');
  const r = await page.locator('.w-quotas .q-card').evaluateAll((cards) => cards.map((card) => {
    const shown = (e) => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0;
    const c = card.getBoundingClientRect();
    const inside = [...card.querySelectorAll('.q-head, .q-label, .q-reset, .q-pct, .q-pace, .q-foot')].filter(shown)
      .every((e) => { const b = e.getBoundingClientRect(); return b.top >= c.top - 1 && b.bottom <= c.bottom + 1 && b.left >= c.left - 1 && b.right <= c.right + 1; });
    return {
      pace: [...card.querySelectorAll('.q-pace')].filter(shown).map((e) => e.className),
      left: [...card.querySelectorAll('.q-left')].filter(shown).length,
      details: [...card.querySelectorAll('.q-details')].filter(shown).length,
      foot: card.querySelector('.q-foot').textContent.trim(),
      alert: !!card.querySelector('.q-alert') && shown(card.querySelector('.q-alert')),
      inside,
    };
  }));
  expect(r[0].pace).toEqual(['q-pace over']);
  expect(r[1].pace).toEqual(['q-pace over']);
  expect(r[1].left).toBe(0);
  expect(r[1].details).toBe(0);
  expect(r[1].foot).toBe('Credits: 1,250');
  expect(r[0].alert).toBe(true);
  expect(r.every((c) => c.inside)).toBe(true);
});

test('Studio draws a service with four or more limits as bars too, two to a line', async ({ page }) => {
  await openQuotas(page, 'studio', [QUOTAS[0], FOUR_LIMITS]);
  const rows = await page.locator('.w-quotas .q-card').nth(1).evaluate((card) => {
    const c = card.getBoundingClientRect();
    return [...card.querySelectorAll('.q-ring')].map((ring) => {
      const dial = ring.querySelector('.q-dial');
      const bar = getComputedStyle(dial, '::before');
      const b = ring.getBoundingClientRect();
      return {
        pct: dial.style.getPropertyValue('--pct').trim(),
        svg: getComputedStyle(dial.querySelector('svg')).display,
        bar: bar.backgroundImage, barHeight: parseFloat(bar.height),
        tick: getComputedStyle(dial, '::after').display,
        top: b.top, bottom: b.bottom, left: b.left,
        inside: b.top >= c.top - 1 && b.bottom <= c.bottom + 1 && b.left >= c.left - 1 && b.right <= c.right + 1,
      };
    });
  });
  expect(rows.map((r) => r.pct)).toEqual(['20', '45', '62', '71']);
  for (const r of rows) {
    expect(r.svg).toBe('none'); // no dial
    expect(r.barHeight).toBe(6);
    expect(r.bar).toContain(r.pct + '%');
    expect(r.tick).toBe('block');
    expect(r.inside).toBe(true);
  }
  expect(Math.abs(rows[0].top - rows[1].top)).toBeLessThanOrEqual(1); // the first two share a line
  expect(rows[1].left).toBeGreaterThan(rows[0].left);
  expect(rows[2].top).toBeGreaterThanOrEqual(rows[0].bottom); // the next two are under them
  expect(Math.abs(rows[2].top - rows[3].top)).toBeLessThanOrEqual(1);
});

test('Studio keeps the text of a four-limit service at 12 px or more', async ({ page }) => {
  await openQuotas(page, 'studio', [QUOTAS[0], FOUR_LIMITS]);
  const sizes = await page.locator('.w-quotas .q-card').nth(1).evaluate((card) =>
    [...card.querySelectorAll('.q-label, .q-reset, .q-pct')].filter((e) => getComputedStyle(e).display !== 'none')
      .map((e) => parseFloat(getComputedStyle(e).fontSize)));
  expect(sizes).toHaveLength(12); // a label, a reset line and a percent for each of the four limits
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
});

test('the default theme keeps its rings', async ({ page }) => {
  await openQuotas(page, 'default');
  await expect(page.locator('.w-quotas .q-dial')).toHaveCount(3); // Claude's three; Codex's two are meters
  const r = await page.locator('.w-quotas .q-dial').first().evaluate((d) => ({
    svg: getComputedStyle(d.querySelector('svg')).display,
    bar: getComputedStyle(d, '::before').content,
  }));
  expect(r.svg).not.toBe('none');
  expect(r.bar).toBe('none');
});

for (const viewport of [{ width: 780, height: 360 }, { width: 360, height: 780 }]) {
  for (const id of ['home', 'ai']) {
    test(`Studio keeps the ${id} page's text at 12 px or more at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await open(page, 'studio', TEMPLATES.find((t) => t.id === id).widgets);
      if (id === 'ai') await expect(page.locator('.w-quotas .q-card').first()).toBeVisible();
      const small = await page.evaluate(() => {
        const out = [];
        for (const w of document.querySelectorAll('.page .w')) {
          if (!w.offsetParent) continue;
          for (const el of w.querySelectorAll('*')) {
            const text = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
            if (!text || !el.getClientRects().length || el.closest('.scrub-tip')) continue;
            let hidden = false;
            for (let p = el; p && p !== w; p = p.parentElement) {
              const s = getComputedStyle(p);
              if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0) { hidden = true; break; }
            }
            const size = parseFloat(getComputedStyle(el).fontSize);
            if (!hidden && size < 11.95) out.push(`${text.slice(0, 24)} @ ${size}px`);
          }
        }
        return out;
      });
      expect(small).toEqual([]);
    });
  }
}

test('Studio\'s rows-and-bars rules keep to what WebView 83 runs', () => {
  const css = fs.readFileSync(STUDIO_CSS, 'utf8');
  const start = css.indexOf('Home and AI quotas: rows and bars');
  const end = css.indexOf('components (from the reviewed mock-up)');
  expect(start).toBeGreaterThan(0);
  const section = css.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
  expect(section).not.toMatch(/:(is|where|has)\(/);
  expect(section).not.toMatch(/[^-]inset\s*:/);
  expect(section).not.toMatch(/(margin|padding)-inline/);
  // flex gaps came in Chrome 84; the only gap here zeroes the quota grid's own
  expect(section.match(/(^|[\s;{])gap\s*:[^;}]*/g).map((g) => g.trim().replace(/^[;{]\s*/, ''))).toEqual(['gap: 0']);
});
