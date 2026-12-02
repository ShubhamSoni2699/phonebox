import { curPage, h, idle, nightOn, pages, tp, tpv } from '../main.js';
import { W } from '../registry.js';
import { every } from './helpers.js';
import { haState, haWidgetItems, readHaStates } from './pc.js';
import { ago, chip, dot, empty, lineList, projectCard, projectWidget, row, spark } from './projects-kit.js';

function stateWidget(title, glyph, render, history = false) {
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
        card.body.append(render(entities, climate?.data?.climate || []) || empty());
      };
      const refresh = every(60_000, async () => {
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
      }, 10_000);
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
})), true);

W['ha-media'] = stateWidget('Media', 'music', (entities) => lineList(entities.map((e) => h('div', 'st-r2',
  h('span', 'a', e.name), h('span', 's', haState(e)),
  h('span', 'c', [e.media?.title, e.media?.artist, Number.isFinite(e.media?.volume)
    ? tpv('Volume {n}%', { n: Math.round(100 * e.media.volume) }) : null].filter(Boolean).join(' · '))))));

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
