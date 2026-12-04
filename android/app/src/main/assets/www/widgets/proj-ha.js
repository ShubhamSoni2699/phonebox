import { API, PANEL_HEADERS, curPage, h, haptic, icon, idle, nightOn, pages, t, toast, tp, tpv } from '../main.js';
import { W } from '../registry.js';
import { every } from './helpers.js';
import { haState, haWidgetItems, readHaStates } from './pc.js';
import { ago, chip, dot, empty, lineList, meter, projectCard, projectWidget, row, spark } from './projects-kit.js';

// A card of Home Assistant states, read every `period` ms while its page is on screen. `render` gets the entities, the
// climate history (with `history`) and { items, meta, reload }: the widget's picks with their switching flags, a setter
// for the card's meta line (ignored while the card shows an older reading) and a way to read again after a tap.
function stateWidget(title, glyph, render, { history = false, period = 60_000 } = {}) {
  return {
    needs: history ? ['tick', 'proj:ha'] : ['tick'],
    create(box, ctx) {
      const card = projectCard(box, { proj: 'ha', source: 'ha', title, customTitle: ctx.o.title, glyph });
      const items = haWidgetItems(ctx.o);
      const ids = items.map((i) => i.id);
      const names = new Map(items.filter((i) => i.name).map((i) => [i.id, i.name]));
      let snapshot = null;
      let lastStates, lastHistory;
      const updateCard = () => {
        const climate = history ? card.snapshot() : null;
        if (snapshot === lastStates && climate === lastHistory) return;
        lastStates = snapshot;
        lastHistory = climate;
        card.meta('');
        card.body.replaceChildren();
        if (!ids.length) {
          card.state({ state: 'ok' });
          card.body.append(empty('Choose entities in Settings › Pages'));
          return;
        }
        const state = climate && climate.state !== 'ok' && climate.state !== 'loading' && snapshot?.data
          ? { ...climate, data: snapshot.data, at: climate.at ?? snapshot.at } : snapshot;
        if (!card.state(state)) return;
        const entities = snapshot.data.map((e) => names.has(e.id) ? { ...e, name: names.get(e.id) } : e);
        const meta = (text) => { if (state.state === 'ok') card.meta(text); };
        card.body.append(render(entities, climate?.data?.climate || [], { items, meta, reload }) || empty());
      };
      const load = async () => {
        let ok = false;
        try {
          const result = await readHaStates(ids);
          if (!result.configured) snapshot = { state: 'off', note: 'Set up Home Assistant in Settings › General' };
          else if (result.refused) snapshot = { ...snapshot, state: 'refused', note: null };
          else if (result.error) snapshot = { ...snapshot, state: 'unreachable', note: 'Home Assistant is not answering' };
          else {
            snapshot = { state: 'ok', at: Date.now(), data: result.entities };
            ok = true;
          }
        } catch (_) { snapshot = { ...snapshot, state: 'unreachable', note: 'PhoneBox is not answering' }; }
        updateCard();
        return ok;
      };
      const refresh = every(period, load, 10_000);
      let reloadTimer;
      function reload(delay) { clearTimeout(reloadTimer); reloadTimer = setTimeout(load, delay); }
      updateCard();
      return { update() {
        if (ids.length && !idle() && !nightOn && pages[curPage]?.id === ctx.page.id) refresh();
        updateCard();
      } };
    },
  };
}

W['ha-people'] = stateWidget('People', 'user', (entities) => lineList(entities.map((e) =>
  h('div', 'st-r2', h('span', 'a', e.name), h('span', 'st-pill',
    dot(e.state === 'home' ? 'var(--good)' : 'var(--dim)'), e.state === 'not_home' ? tp('Away') : haState(e)),
  e.changed ? h('span', 'c', ago(e.changed)) : null))));

W['ha-climate'] = stateWidget('Climate', 'thermometer', (entities, history) => lineList(entities.map((e) => {
  const values = history.find((s) => s.entity === e.id)?.hourly || [];
  return h('div', 'gl-r', h('div', 'gl-h', h('span', 'n', e.name), h('b', '', haState(e))),
    spark(values, 'Readings over 24 hours'));
})), { history: true });

W['ha-media'] = stateWidget('Media', 'music', (entities) => lineList(entities.map((e) => h('div', 'st-r2',
  h('span', 'a', e.name), h('span', 's', haState(e)),
  h('span', 'c', [e.media?.title, e.media?.artist, Number.isFinite(e.media?.volume)
    ? tpv('Volume {n}%', { n: Math.round(100 * e.media.volume) }) : null].filter(Boolean).join(' · '))))));

// A media player's state in words.
function playerState(e) {
  switch (e.state) {
    case 'playing': return tp('Playing');
    case 'paused': return tp('Paused');
    case 'idle': return tp('Idle');
    case 'standby': return tp('Standby');
    case 'buffering': return tp('Buffering');
    case 'on': return tp('On');
    case 'off': return tp('Off');
    default: return haState(e);
  }
}

// The phone names the speaker only; the agent checks that a speaker card lists it with switching allowed.
async function playPause(id, key, reload) {
  if (key.disabled) return;
  key.disabled = true;
  haptic();
  try {
    const r = await fetch(`${API}/ha/toggle/${encodeURIComponent(id)}`, { method: 'POST', cache: 'no-store', headers: PANEL_HEADERS });
    if (!r.ok) toast((await r.json().catch(() => ({}))).error || tp('Could not switch it'), 'err');
  } catch (_) { toast(t('panel.pcNoAnswer'), 'err'); }
  reload(1000);
}

W['ha-player'] = stateWidget('Speaker', 'volume-2', (entities, _, { items, reload }) => {
  const control = new Map(items.map((i) => [i.id, i.control]));
  const players = entities.map((e) => {
    const playing = e.state === 'playing';
    const media = e.media || {};
    const volume = Number.isFinite(media.volume) ? Math.round(100 * media.volume) : null;
    let key = null;
    if (control.get(e.id) && e.id.startsWith('media_player.') && e.state !== 'unavailable' && e.state !== 'unknown') {
      const label = playing ? tp('Pause') : tp('Play');
      key = h('button', 'hp-key', icon(playing ? 'pause' : 'play'));
      key.type = 'button';
      key.title = label;
      key.setAttribute('aria-label', label);
      key.addEventListener('click', () => playPause(e.id, key, reload));
    }
    let level = null;
    if (volume != null) {
      level = h('div', 'hp-vol', icon('volume-2'), meter(volume, { warn: 101, crit: 101 }), h('span', 'hp-n', volume + '%'));
      level.title = tpv('Volume {n}%', { n: volume });
    }
    return h('div', 'hp' + (playing ? ' on' : ''),
      h('div', 'hp-top', h('span', 'n', e.name), h('span', 'st-pill', dot(playing ? 'var(--pa)' : 'var(--dim)'), playerState(e))),
      media.title ? h('div', 'hp-title', media.title) : null,
      media.artist ? h('div', 'hp-artist', media.artist) : null,
      key || level ? h('div', 'hp-foot', key, level) : null);
  });
  return players.length ? h('div', 'hp-list', ...players) : null;
}, { period: 10_000 });

// Automations newest first, by when each last ran; a dot in the card's accent for the ones that ran in the last day.
W['ha-alerts'] = stateWidget('Alerts', 'bell', (entities, _, { meta }) => {
  const now = Date.now();
  const ran = (e) => (Number.isFinite(e.fired) ? e.fired : -1);
  const lately = (e) => ran(e) >= 0 && now - e.fired < 86_400_000;
  const sorted = entities.slice().sort((a, b) => ran(b) - ran(a));
  const recent = sorted.filter(lately).length;
  if (recent) meta(tpv('{n} in the last day', { n: recent }));
  return lineList(sorted.map((e) => h('div', 'st-r' + (lately(e) ? ' recent' : ''),
    dot(lately(e) ? 'var(--pa)' : 'var(--dim)'), h('span', 'n', e.name),
    e.state === 'off' ? chip(tp('Off')) : null,
    h('span', 's', ran(e) >= 0 ? ago(e.fired) : tp('Never')))));
});

W['ha-attention'] = projectWidget('ha', 'ha', 'Needs attention', 'warn', (v) => {
  const a = v.attention;
  return lineList([
    ...a.updates.map((name) => row(name, chip(tp('Update')))),
    ...a.lowBattery.map((battery) => row(battery.name, dot('var(--warn)'), chip(battery.pct + '%'))),
    a.unavailable ? row(tpv('{n} unavailable', { n: a.unavailable })) : null,
    ...a.unavailableNames.map((name) => row(name)),
    a.lastBackupAt != null ? row(tp('Last backup'), h('span', 's', ago(a.lastBackupAt))) : null,
  ].filter(Boolean));
}, { emptyText: 'Nothing needs attention' });
