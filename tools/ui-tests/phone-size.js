// The Galaxy J6 panel uses about 658 × 320 CSS px in fullscreen landscape. Keep the narrower
// 610 × 320 fixture to cover compact panels and windows with a visible navigation bar.
const { expect } = require('@playwright/test');
const templates = require('../../agent/PhoneBox.Agent/templates.json');
// the owner's picks, in the owner's counts: six music keys, three podcast keys, two readings
const PICKS = {
  'ha-player': ['media_player.living_room'],
  'ha-alerts': ['automation.backup_failed', 'automation.disk_space_low', 'automation.dinner_call'],
  Music: ['script.play_music', 'script.calm_music', 'script.music_for_an_hour', 'script.stop_music', 'light.desk', 'switch.coffee'],
  Podcasts: ['script.play_podcast', 'script.latest_episode', 'light.ceiling'],
  Now: ['input_select.music_mode', 'timer.music_hour'],
};

function ownerPage(id) {
  const page = JSON.parse(JSON.stringify(templates.find((t) => t.id === id)));
  page.enabled = true;
  if (id === 'home') {
    page.widgets = page.widgets.filter(w => w.type !== 'media');
    page.widgets[0].w = 12;
  }
  page.widgets.forEach((w, i) => {
    w.id = `${id}-${i}`;
    w.options = { ...w.options };
    const ids = PICKS[w.type] || (w.type === 'ha' && PICKS[w.options.title]);
    if (ids) w.options.items = ids.map((pick) => ({ id: pick, control: w.type === 'ha-player' }));
    if (id === 'home-intercom' && w.type === 'shortcuts') w.options.ids = Array.from({ length: 6 }, (_, n) => 'key-' + n);
    if (w.type === 'stack') w.options.interval = 0;
    if (w.type === 'quotas') Object.assign(w.options, { rotate: true, pageSize: 2 });
  });
  return page;
}

async function openOnPhone(page, pages) {
  await page.setViewportSize({ width: 610, height: 320 });
  await page.addInitScript((pages) => {
    const config = { pages, display: { theme: 'studio', appearance: { style: 'studio' }, pageBar: 'hidden' },
      night: { enabled: false }, rules: [], shortcuts: ['Dinner ready', 'Come downstairs', 'Bedtime', 'Wake up', 'At the door',
        'Check phone', 'Files', 'Calendar', 'Mail'].map((label, i) => ({ id: 'key-' + i, label })) };
    localStorage.setItem('cfg', JSON.stringify(config));
    localStorage.setItem('pb-demo-config', JSON.stringify(config));
  }, pages);
  await page.goto('/panel/?sample=sample');
  await expect(page.locator('.page .w').first()).toBeVisible();
  await expect(page.locator('.stack-item.active .project-status, .page > .project-widget .project-status').filter({ hasText: /Loading/i })).toHaveCount(0);
  await expect(page.locator('.page')).not.toContainText('Loading');
  await page.evaluate(() => document.fonts.ready);
}

// Runs in the page. Text cut at the side counts only without an ellipsis; a line cut at the foot counts only where
// the lines cannot be scrolled into view. The time's figures clip their own taller text box on purpose, and
// a ring's label sits over its ring on purpose.
const layoutFaults = () => {
  const out = new Set();
  const on = (v) => !!v && v !== 'none';
  const cards = [...document.querySelectorAll('.page .w:not(.w-stack)')].filter(w =>
    !w.closest('.stack-item:not(.active)') && w.getBoundingClientRect().width > 0);
  for (const card of cards) {
    const name = [...card.classList].find((c) => c.startsWith('w-')) || card.className;
    const texts = [];
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const s = t.textContent.trim();
      const el = t.parentElement, cs = getComputedStyle(el);
      if (!s || el.closest('[hidden], .clock') || cs.visibility === 'hidden' || !el.getClientRects().length) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
      texts.push({ el, rects });
      let scrolls = false; // rows below the fold of a native vertical scrolling list are reachable
      let ellipsis = false; // a box nearer the text already ends the line on an ellipsis
      for (let a = el; a; a = a.parentElement) {
        const acs = getComputedStyle(a);
        if (['auto', 'scroll'].includes(acs.overflowY) && a.scrollHeight > a.clientHeight + 1) scrolls = true;
        ellipsis = ellipsis || (acs.overflowX !== 'visible' && acs.textOverflow === 'ellipsis');
        if (acs.overflowX !== 'visible' || acs.overflowY !== 'visible') {
          const box = a.getBoundingClientRect();
          const clamped = on(acs.webkitLineClamp) || on(cs.webkitLineClamp);
          for (const r of rects) {
            if (r.left >= box.right || r.top >= box.bottom) continue; // wholly out of view: a list that goes on
            if (acs.overflowX !== 'visible' && r.right > box.right + 1.5 && !ellipsis) out.add(`${name}: cut at the side: ${s.slice(0, 40)}`);
            if (acs.overflowY !== 'visible' && r.bottom > box.bottom + 1.5 && !clamped && !scrolls) out.add(`${name}: cut at the foot: ${s.slice(0, 40)}`);
          }
        }
        if (a === card) break;
      }
    }
    for (const svg of card.querySelectorAll('svg')) {
      const r = svg.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      for (const { el, rects } of texts) {
        if (svg.parentElement.contains(el) || el.contains(svg)) continue;
        if (rects.some((q) => Math.min(r.right, q.right) - Math.max(r.left, q.left) > 3 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 3)) {
          out.add(`${name}: icon over text: ${el.textContent.trim().slice(0, 40)}`);
        }
      }
    }
  }
  return [...out];
};

module.exports = { ownerPage, openOnPhone, layoutFaults };
