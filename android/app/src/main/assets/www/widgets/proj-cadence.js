import { h, tp, tpv } from '../main.js';
import { W } from '../registry.js';
import { bars, chip, dot, lineList, meter, pct, projectWidget, ring, row, shortDay } from './projects-kit.js';

const widget = (title, glyph, render) => projectWidget('cadence', 'cadence', title, glyph, render);

W['cd-top3'] = widget('Top 3 today', 'target', (v) => lineList(v.top3.map((i) => h('div', 'st-r2',
  h('span', 'a', h('span', 'cb' + (i.done ? ' done' : ''), i.done ? '✓' : ''), i.title),
  i.source ? chip(tp(i.source)) : null))));

W['cd-today'] = widget('Today', 'sun', (v) => {
  const today = v.today;
  if (!today.total && !today.streak && !today.checkinDone) return null;
  return h('div', 'project-progress', ring(today.done, today.total),
    h('div', 'project-column', h('b', '', tp('Plan complete')),
      h('span', 'st-sub', tp(today.checkinDone ? 'Checked in' : 'Check-in to log')),
      today.streak ? chip(tpv('{n}-day streak', { n: today.streak })) : null));
});

W['cd-week'] = widget('Next 7 days', 'calendar-days', (v) => lineList(v.week.map((day) => {
  const label = new Date(day.date + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
  const items = day.todos.map((title) => h('div', 'ag-x', h('span', 'n', title)))
    .concat(day.due.map((title) => h('div', 'ag-x', h('span', 'n', title), h('span', 's', tp('Plan')))));
  return h('div', 'ag-d', h('div', 'ag-k', h('span', '', label), h('b', '', shortDay(day.date).split(' ')[0])),
    h('div', 'ag-i', items.length ? items : h('div', 'ag-x free', tp('Nothing planned'))));
})));

const buckets = { must: 'Must do', doing: 'In progress', leftover: 'From earlier days' };
W['cd-plate'] = widget('On your plate', 'list', (v) => lineList(Object.entries(buckets).flatMap(([bucket, label]) => {
  const items = v.plate.filter((item) => item.bucket === bucket);
  if (!items.length) return [];
  return [h('div', 'st-g', tp(label), h('span', '', items.length)), ...items.map((item) =>
    row(item.title, item.moved > 0 ? h('span', 's', tpv('Moved {n} times', { n: item.moved })) : null))];
})));

W['cd-goals'] = widget('Goals', 'target', (v) => lineList(v.goals.map((g) => {
  const behind = g.pace === 'behind';
  return h('div', 'gl-r', h('div', 'gl-h', h('span', 'n', g.title), chip(tp(g.horizon))),
    g.progress != null ? meter(g.progress * 100, { warn: behind ? 0 : Infinity, crit: Infinity,
      pace: g.paceTarget == null ? null : g.paceTarget * 100 }) : null,
    h('span', 'gl-w', dot(behind ? 'var(--warn)' : 'var(--good)'),
      tp(behind ? 'Behind pace' : g.pace === 'ahead' ? 'Ahead of pace' : 'On pace'),
      g.progress == null ? null : ' · ' + pct(g.progress * 100, { sign: false })));
})));

W['cd-scorecard'] = widget('Scorecard', 'chart-column', (v) => {
  const scored = v.scorecard.filter((week) => week.average != null);
  if (!scored.length) return null;
  const average = scored.reduce((sum, week) => sum + week.average, 0) / scored.length;
  return h('div', 'sc', h('div', 'kv', h('span', '', tp('Weekly check-in average')), h('b', '', average.toFixed(1))),
    bars(v.scorecard.map((week) => ({ label: week.week.split(' ')[0], values: [week.average] })), ['var(--acc)']));
});
