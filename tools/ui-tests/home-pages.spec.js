// The owner's home pages in the Studio theme: a clock that fills a full-width card, shortcut grids that leave keys out,
// the intercom keys, the speaker card and the alerts list.
const { test, expect } = require('@playwright/test');
const templates = require('../../agent/PhoneBox.Agent/templates.json');

function configFor(pages, extra = {}) {
  return {
    night: { enabled: false }, rules: [], shortcuts: [],
    weather: { city: 'Tallinn', lat: 59.437, lon: 24.745, unit: 'celsius', model: '' },
    display: { theme: 'studio', orientation: 'auto', idleReturnSec: 0, pageBar: 'dots', appearance: { style: 'studio' } },
    pages,
    ...extra,
  };
}

async function open(page, config) {
  await page.addInitScript((c) => {
    localStorage.setItem('cfg', c);
    localStorage.setItem('pb-demo-config', c);
  }, JSON.stringify(config));
  await page.goto('/panel/');
  await expect(page.locator('.page .w').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const boxes = (...locators) => Promise.all(locators.map((l) => l.boundingBox()));
const fitsIn = (locator) => locator.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);

test('a full-width Studio clock fills its card with date and weather beside the time', async ({ page }) => {
  await open(page, configFor([{ id: 'home', title: 'Home', widgets: [{ id: 'c', type: 'clock', x: 0, y: 0, w: 12, h: 4 }] }]));
  const card = page.locator('.w-clock');
  await expect(card.locator('.wx-temp')).not.toBeEmpty();
  const [c, time, date, wx] = await boxes(card, card.locator('.clock'), card.locator('.date'), card.locator('.wx'));
  expect(time.height, 'the time fills at least half the card').toBeGreaterThanOrEqual(0.5 * c.height);
  expect(date.x, 'the date sits right of the time').toBeGreaterThanOrEqual(time.x + time.width);
  expect(wx.x, 'the weather sits right of the time').toBeGreaterThanOrEqual(time.x + time.width);
  expect(await fitsIn(card)).toBe(true);
});

test('a full-width Studio clock keeps its seconds in view on a 610 × 320 panel', async ({ page }) => {
  // a 720 × 1480 phone at density 360 is 658 CSS px wide, less the 48 dp navigation bar beside the panel
  await page.setViewportSize({ width: 610, height: 320 });
  await open(page, configFor([{ id: 'home', title: 'Home', widgets: [
    { id: 'c', type: 'clock', x: 0, y: 0, w: 12, h: 4, options: { status: true, weather: true } },
    { id: 's', type: 'stat', x: 0, y: 4, w: 12, h: 2, options: { metric: 'cpu' } },
  ] }]));
  const card = page.locator('.w-clock');
  await expect(card.locator('.wx-temp')).not.toBeEmpty();
  await expect(card.locator('.clock .sec')).toHaveText(/^\d\d$/);
  const [time, sec, date] = await boxes(card.locator('.clock'), card.locator('.clock .sec'), card.locator('.date'));
  expect(sec.x + sec.width, 'the seconds end inside the time, which clips what passes it').toBeLessThanOrEqual(time.x + time.width + 1);
  expect(date.x, 'the date sits right of the seconds').toBeGreaterThanOrEqual(sec.x + sec.width);
  expect(await fitsIn(card)).toBe(true);
});

test('a small wide Studio clock (the Music page) still shows the time, seconds and date', async ({ page }) => {
  await page.setViewportSize({ width: 610, height: 320 });
  await open(page, configFor([{ id: 'music', title: 'Music', widgets: [
    { id: 'm', type: 'media', x: 0, y: 0, w: 8, h: 6 },
    { id: 'c', type: 'clock', x: 8, y: 0, w: 4, h: 2, options: { status: false, weather: false } },
    { id: 'f', type: 'forecast', x: 8, y: 2, w: 4, h: 4 },
  ] }]));
  const card = page.locator('.w-clock');
  await expect(card.locator('.clock .sec')).toHaveText(/^\d\d$/);
  const [c, mm, sec, date] = await boxes(card, card.locator('.clock .mm'), card.locator('.clock .sec'), card.locator('.date'));
  expect(mm.height, 'the minutes are at least a third of the card high').toBeGreaterThanOrEqual(c.height / 3);
  expect(sec.x + sec.width, 'the seconds end inside the card').toBeLessThanOrEqual(c.x + c.width);
  expect(date.y + date.height, 'the date ends inside the card').toBeLessThanOrEqual(c.y + c.height + 1);
  expect(await fitsIn(card)).toBe(true);
});

test('an upright Studio clock keeps the date under the time', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page, configFor([{ id: 'home', title: 'Home', widgets: [
    { id: 'c', type: 'clock', x: 0, y: 0, w: 12, h: 4, upright: { x: 0, y: 0, w: 6, h: 4 } },
  ] }]));
  const card = page.locator('.w-clock');
  await expect(card.locator('.date')).not.toBeEmpty();
  const [time, date] = await boxes(card.locator('.clock'), card.locator('.date'));
  expect(date.y, 'the date sits under the time').toBeGreaterThanOrEqual(time.y + time.height - 1);
  expect(await fitsIn(card)).toBe(true);
});

const shortcutsFor = (labels) => labels.map((label) => ({ id: label.toLowerCase(), label, icon: '•', color: '#6b7280', cmd: 'echo' }));

test('a shortcut grid leaves out hidden keys and still shows new ones', async ({ page }) => {
  const deck = (labels) => configFor([{ id: 'deck', title: 'Shortcuts', widgets: [
    { id: 'g', type: 'shortcuts', x: 0, y: 0, w: 12, h: 6, options: { columns: 4, hide: ['c'] } },
  ] }], { shortcuts: shortcutsFor(labels) });
  await open(page, deck(['A', 'B', 'C', 'D']));
  await expect(page.locator('.w-shortcuts .k-label')).toHaveText(['A', 'B', 'D']);
  // the grid names what it leaves out, so a shortcut added later shows up without editing the grid
  await open(page, deck(['A', 'B', 'C', 'D', 'E']));
  await expect(page.locator('.w-shortcuts .k-label')).toHaveText(['A', 'B', 'D', 'E']);
});

// A page as Settings adds it from its template, with entities picked the way the owner's setup picks them.
function templatePage(id, edit = () => {}) {
  const page = JSON.parse(JSON.stringify(templates.find((t) => t.id === id)));
  page.enabled = true;
  page.widgets.forEach((w, i) => { w.id = `${id}-${i}`; w.options = { ...w.options }; edit(w); });
  return page;
}
const picks = (...ids) => ids.map((id) => ({ id, control: false }));

test('the intercom page shows only its announcement keys', async ({ page }) => {
  const intercom = templatePage('home-intercom', (w) => {
    if (w.type === 'shortcuts') w.options.ids = ['dinner', 'door'];
    if (w.type === 'ha-player') w.options.items = picks('media_player.living_room');
    if (w.type === 'ha-alerts') w.options.items = picks('automation.dinner_call');
  });
  await open(page, configFor([intercom], { shortcuts: shortcutsFor(['Dinner', 'Terminal', 'Door', 'Files']) }));
  await expect(page.locator('.w-shortcuts .k-label')).toHaveText(['Dinner', 'Door']);
  await expect(page.locator('.w-ha-alerts .st-t')).toHaveText('Recent announcements');
  await expect(page.locator('.w-ha-player')).toContainText('Night Drive');
});

test('the speaker card plays and pauses only when its widget allows it', async ({ page }) => {
  const music = (control) => configFor([templatePage('home-music', (w) => {
    if (w.type === 'ha-player') w.options.items = [{ id: 'media_player.living_room', control }];
  })]);
  await open(page, music(false));
  const card = page.locator('.w-ha-player');
  await expect(card).toContainText('Night Drive');
  await expect(card.locator('.hp-vol')).toHaveText('28%');
  await expect(card.locator('.hp-vol')).toHaveAttribute('title', 'Volume 28%');
  await expect(card.locator('.hp-key')).toHaveCount(0);
  await expect(card.getByRole('slider')).toHaveCount(0);

  await open(page, music(true));
  await page.evaluate(() => {
    window.haPosts = [];
    const fetch = window.fetch;
    window.fetch = (input, options) => {
      if (options?.method === 'POST') window.haPosts.push(String(input));
      return fetch(input, options);
    };
  });
  await card.getByRole('button', { name: 'Pause' }).click();
  await expect.poll(() => page.evaluate(() => window.haPosts)).toEqual([expect.stringMatching(/\/ha\/toggle\/media_player\.living_room$/)]);
  // the card reads the speaker again a moment later and shows what it now does
  await expect(card.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(card.locator('.st-pill')).toHaveText('Paused');
});

const speakerPage = () => configFor([templatePage('home-music', (w) => {
  if (w.type === 'ha-player') w.options.items = [{ id: 'media_player.living_room', control: true }];
})]);

// Where a value sits on the speaker's slider: the thumb (4 px wide in studio.css) runs from half a thumb in at either end.
async function sliderAt(slider, percent) {
  const box = await slider.boundingBox();
  return { x: box.x + 2 + (box.width - 4) * percent / 100, y: box.y + box.height / 2 };
}

// Records the panel's requests as "METHOD url"; with `answer`, the requests whose url holds `part` get that response
// instead.
function recordCalls(page, answer = null, part = '/ha/volume/') {
  return page.evaluate(({ answer, part }) => {
    window.calls = [];
    const fetch = window.fetch;
    window.fetch = (input, options) => {
      const call = `${options?.method || 'GET'} ${String(input)}`;
      window.calls.push(call);
      return answer && call.includes(part) ? Promise.resolve(new Response(answer.body, { status: answer.status })) : fetch(input, options);
    };
  }, { answer, part });
}
const calls = (page, part) => page.evaluate((part) => window.calls.filter((c) => c.includes(part)), part);

test('the speaker slider sends the volume once, when it is let go, and a reading meanwhile does not drop it', async ({ page }) => {
  await open(page, speakerPage());
  const card = page.locator('.w-ha-player');
  const slider = card.getByRole('slider', { name: 'Living room volume' });
  // Home Assistant reports 28%: the thumb sits on the nearest step and the number says what the speaker reports
  await expect(slider).toHaveValue('30');
  await expect(card.locator('.hp-n')).toHaveText('28%');
  await recordCalls(page);
  await slider.evaluate((el) => { el.dataset.held = 'yes'; });

  const from = await sliderAt(slider, 30);
  const to = await sliderAt(slider, 40);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, from.y, { steps: 2 });
  // while it is held, the play key pauses the speaker and the card reads it again a second later
  await card.getByRole('button', { name: 'Pause' }).dispatchEvent('click');
  await expect.poll(() => calls(page, '/ha/states'), { timeout: 5000 }).toHaveLength(1);
  await page.waitForTimeout(300);
  await expect(card.locator('[data-held=yes]'), 'the held slider is still the one dragged').toHaveCount(1);
  await expect(card.locator('.st-pill')).toHaveText('Playing');
  await page.mouse.move(to.x, to.y, { steps: 2 });
  await page.mouse.up();

  await expect.poll(() => calls(page, '/ha/volume/')).toEqual([expect.stringMatching(/^POST .*\/ha\/volume\/media_player\.living_room\?value=0\.4$/)]);
  // let go, the card draws what it read meanwhile (paused) at once, with the new volume rather than the reading from
  // before the change; the read a second later would put 40% back anyway, so this looks before it comes
  await expect(card.locator('.st-pill')).toHaveText('Paused', { timeout: 900 });
  expect(await card.evaluate((c) => [c.querySelector('.hp-slider').value, c.querySelector('.hp-n').textContent])).toEqual(['40', '40%']);
  // a second later the card reads the speaker again, which now reports 40%; still one request for the whole drag
  await expect.poll(() => calls(page, '/ha/states'), { timeout: 5000 }).toHaveLength(2);
  await expect(card.locator('.hp-n')).toHaveText('40%');
  expect(await calls(page, '/ha/volume/')).toHaveLength(1);
});

test('a refused volume says so and the slider goes back to what the speaker reports', async ({ page }) => {
  await open(page, speakerPage());
  const card = page.locator('.w-ha-player');
  const slider = card.getByRole('slider', { name: 'Living room volume' });
  await expect(slider).toHaveValue('30');
  // the agent's gate answers a refused key with no body: the card has its own words for it
  await recordCalls(page, { status: 403, body: '' });
  const from = await sliderAt(slider, 30);
  const to = await sliderAt(slider, 60);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('#toast.on')).toContainText('Could not change the volume');
  expect(await calls(page, '/ha/volume/')).toEqual([expect.stringMatching(/\?value=0\.6$/)]);
  await expect.poll(() => calls(page, '/ha/states'), { timeout: 5000 }).toHaveLength(1);
  await expect(card.locator('.hp-n')).toHaveText('28%');
  await expect(card.getByRole('slider')).toHaveValue('30');
});

test('the speaker card skips tracks only when its widget allows it', async ({ page }) => {
  await open(page, configFor([templatePage('home-music', (w) => {
    if (w.type === 'ha-player') w.options.items = [{ id: 'media_player.living_room', control: false }];
  })]));
  const card = page.locator('.w-ha-player');
  await expect(card).toContainText('Night Drive');
  await expect(card.getByRole('button', { name: /track$/ })).toHaveCount(0);

  await open(page, speakerPage());
  // the keys sit in playing order: back, play or pause, on
  await expect(card.locator('.hp-foot button')).toHaveCount(3);
  expect(await card.locator('.hp-foot button').evaluateAll((keys) => keys.map((k) => k.getAttribute('aria-label'))))
    .toEqual(['Previous track', 'Pause', 'Next track']);
  await recordCalls(page);
  await card.getByRole('button', { name: 'Next track' }).click();
  await expect.poll(() => calls(page, '/ha/skip/')).toEqual([expect.stringMatching(/^POST .*\/ha\/skip\/media_player\.living_room\?to=next$/)]);
  // the card reads the speaker again a moment later and names the new track
  await expect(card.locator('.hp-title')).toHaveText('Low Tide');
  await card.getByRole('button', { name: 'Previous track' }).click();
  await expect(card.locator('.hp-title')).toHaveText('Night Drive');
  expect(await calls(page, '/ha/skip/')).toEqual([expect.stringMatching(/\?to=next$/), expect.stringMatching(/\?to=previous$/)]);
});

test('a refused track key says so, and a speaker that stops taking them loses the keys', async ({ page }) => {
  await open(page, speakerPage());
  const card = page.locator('.w-ha-player');
  await expect(card.getByRole('button', { name: 'Next track' })).toBeVisible();
  // the agent's gate answers a refused key with no body: the card has its own words for it
  await recordCalls(page, { status: 403, body: '' }, '/ha/skip/');
  await card.getByRole('button', { name: 'Next track' }).click();
  await expect(page.locator('#toast.on')).toContainText('Could not change the track');
  await expect(card.locator('.hp-title')).toHaveText('Night Drive');

  // Home Assistant now reports the speaker without PREVIOUS_TRACK and NEXT_TRACK (a radio stream, say)
  await page.evaluate(() => {
    const fetch = window.fetch;
    window.fetch = async (input, options) => {
      const res = await fetch(input, options);
      if (!String(input).includes('/ha/states')) return res;
      const body = await res.json();
      for (const e of body.entities) if (e.media) Object.assign(e.media, { previousTrack: false, nextTrack: false });
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    };
  });
  await card.getByRole('button', { name: 'Pause' }).click();
  await expect(card.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(card.getByRole('button', { name: /track$/ })).toHaveCount(0);
});

// The owner's counts: six music keys, three podcast keys, three readings. A Studio tile used to need 70 px, more than a
// two-row card or a narrow phone gives, and the grid cut the last row off.
test('the Home music switch grids show every tile whole, landscape and upright', async ({ page }) => {
  const music = templatePage('home-music', (w) => {
    const ids = { Music: ['script.play_music', 'script.calm_music', 'script.music_for_an_hour', 'script.stop_music', 'light.desk', 'switch.coffee'],
      Podcasts: ['script.play_podcast', 'script.latest_episode', 'light.ceiling'],
      Now: ['input_select.music_mode', 'timer.music_hour', 'sensor.window_battery'] }[w.options.title];
    if (ids) w.options.items = picks(...ids);
  });
  // 610 × 320 is the owner's phone in landscape: 658 CSS px less its navigation bar
  for (const viewport of [{ width: 780, height: 360 }, { width: 610, height: 320 }, { width: 360, height: 780 }, { width: 412, height: 860 }]) {
    await page.setViewportSize(viewport);
    await open(page, configFor([music]));
    await expect(page.locator('.w-ha .ha-tile')).toHaveCount(12);
    await expect(page.locator('.w-ha .ha-tile .ha-state').first()).not.toBeEmpty();
    const cut = await page.locator('.w-ha').evaluateAll((cards) => cards.flatMap((card) => {
      const grid = card.querySelector('.ha-grid').getBoundingClientRect();
      return [...card.querySelectorAll('.ha-tile')]
        .filter((tile) => tile.getBoundingClientRect().bottom > grid.bottom + 1 || tile.scrollHeight > tile.clientHeight + 1)
        .map((tile) => tile.querySelector('.ha-name').textContent);
    }));
    expect(cut, `tiles cut off at ${viewport.width}×${viewport.height}`).toEqual([]);
  }
});

// On the grouped Home the bottom page bar takes about 30 px from each page, so on a 610 × 320 phone the Music card has
// room for two of its three rows and the Podcasts card for one of its two. The grid scrolls to the rest, and a fade at
// its foot shows while tiles are below.
test('the Home music cards scroll to the tiles they have no room for on the grouped Home', async ({ page }) => {
  await page.setViewportSize({ width: 610, height: 320 });
  const home = { id: 'home', title: 'Home', widgets: [{ id: 'keys', type: 'pagebuttons', x: 0, y: 0, w: 12, h: 6, options: { grouped: true } }] };
  const music = templatePage('home-music', (w) => {
    const ids = { Music: ['script.play_music', 'script.calm_music', 'script.music_for_an_hour', 'script.stop_music', 'light.desk', 'switch.coffee'],
      Podcasts: ['script.play_podcast', 'script.latest_episode', 'light.ceiling'],
      Now: ['input_select.music_mode', 'timer.music_hour', 'sensor.window_battery'] }[w.options.title];
    if (ids) w.options.items = picks(...ids);
  });
  await open(page, configFor([home, music, templatePage('home-alerts')]));
  await page.locator('.grouped-pages').getByRole('button', { name: /Home Assistant/ }).click();
  await expect(page.locator('#homeSlides')).toBeVisible();
  await expect(page.locator('.w-ha .ha-tile')).toHaveCount(12);
  await expect(page.locator('.w-ha .ha-tile .ha-state').first()).not.toBeEmpty();
  for (const title of ['Music', 'Podcasts']) {
    const grid = page.locator('.w-ha').filter({ has: page.locator('.w-title', { hasText: new RegExp(`^${title}$`) }) }).locator('.ha-grid');
    expect(await grid.evaluate((g) => g.scrollHeight > g.clientHeight + 1), `${title} has more tiles than room`).toBe(true);
    expect(await grid.evaluate((g) => getComputedStyle(g).overflowY), `a finger scrolls ${title}`).toBe('auto');
    await expect(grid, `${title} fades at its foot`).toHaveClass(/\bmore\b/);
    await grid.evaluate((g) => { g.scrollTop = g.scrollHeight; });
    await expect(grid, `${title} shows no fade at its end`).not.toHaveClass(/\bmore\b/);
    const last = await grid.evaluate((g) => {
      const box = g.getBoundingClientRect(), tile = [...g.querySelectorAll('.ha-tile')].pop().getBoundingClientRect();
      return { top: tile.top >= box.top - 1, bottom: tile.bottom <= box.bottom + 1 };
    });
    expect(last, `${title} scrolls its last tile into view`).toEqual({ top: true, bottom: true });
  }
});

test('a one-row switch card on a phone shows each reading whole', async ({ page }) => {
  await page.setViewportSize({ width: 610, height: 320 });
  await open(page, configFor([templatePage('home-music', (w) => {
    if (w.options.title === 'Now') w.options.items = picks('input_select.music_mode', 'timer.music_hour', 'sensor.window_battery');
  })]));
  const now = page.locator('.w-ha').filter({ hasText: 'Now' });
  await expect(now.locator('.ha-tile')).toHaveCount(3);
  await expect(now.locator('.ha-state').first()).not.toBeEmpty();
  const cut = await now.locator('.ha-state').evaluateAll((states) => states.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  expect(cut, 'readings cut short').toEqual([]);
});

test('the speaker card keeps its title, artist and controls whole on a 610 × 320 panel', async ({ page }) => {
  await page.setViewportSize({ width: 610, height: 320 });
  await open(page, configFor([templatePage('home-music', (w) => {
    if (w.type === 'ha-player') w.options = { ...w.options, items: [{ id: 'media_player.living_room', control: true }] };
  })]));
  const card = page.locator('.w-ha-player');
  await expect(card.locator('.hp-artist')).toHaveText('Sam Rivera');
  await expect(card.locator('.hp-skip')).toHaveCount(2);
  const cut = await card.evaluate((c) => {
    const list = c.querySelector('.hp-list').getBoundingClientRect(); // it clips what passes its foot
    return [...c.querySelectorAll('.hp-title, .hp-artist, .hp-foot, .hp-key, .hp-skip')].filter((e) => {
      const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
      const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
      return r.height < Math.min(line, e.scrollHeight) - 1 || r.bottom > list.bottom + 1;
    }).map((e) => e.className);
  });
  expect(cut, 'parts squeezed under one line or cut off at the foot').toEqual([]);
});

test('alerts show the newest first and count the last day', async ({ page }) => {
  const alerts = templatePage('home-alerts', (w) => {
    if (w.type === 'ha-alerts') w.options.items = picks('automation.dinner_call', 'automation.disk_space_low', 'automation.backup_failed');
  });
  await open(page, configFor([alerts]));
  const card = page.locator('.w-ha-alerts');
  await expect(card.locator('.st-r .n')).toHaveText(['Backup failed', 'Disk space low', 'Dinner call']);
  await expect(card.locator('.st-r').last()).toContainText('Never');
  await expect(card.locator('.st-r.recent')).toHaveCount(1);
  await expect(card.locator('.project-meta')).toHaveText('1 in the last day');
});
