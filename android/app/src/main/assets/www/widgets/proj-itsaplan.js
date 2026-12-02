import { h, tp, tpv } from '../main.js';
import { W } from '../registry.js';
import { ago, chip, dot, lineList, meter, projectWidget, ring, row, shortDay } from './projects-kit.js';

const widget = (title, glyph, render, emptyText) => projectWidget('itsaplan', 'itsaplan', title, glyph, render, { emptyText });

W['ip-counts'] = widget('Your issues', 'list', (v) => {
  const c = v.counts;
  if (!Object.values(c).some(Boolean)) return null;
  const counts = [[c.late, 'Late', 'var(--crit)'], [c.today, 'Due today', 'var(--warn)'], [c.urgent, 'Urgent', 'var(--serious)'],
    [c.inProgress, 'In progress'], [c.next7, 'Next 7 days']];
  return h('div', 'kpi', counts.map(([n, label, color]) => h('div', '', h('b', '', n),
    h('span', '', n > 0 && color ? dot(color) : null, tp(label)))));
});

function priority(value) {
  const label = ['', 'Low', 'Medium', 'High', 'Urgent'][value];
  if (!label) return null;
  if (value === 4) return h('span', 'st-chip project-urgent', tp(label));
  const mark = h('span', 'project-pr', ...[1, 2, 3].map((n) => h('i', n <= value ? 'on' : '')));
  mark.title = tp(label);
  mark.setAttribute('aria-label', tp(label));
  return mark;
}

W['ip-today'] = widget("Today's work", 'calendar-days', (v) => lineList(
  [['late', 'Late'], ['today', 'Due today'], ['doing', 'In progress']].flatMap(([bucket, label]) => {
    const items = v.today.filter((i) => i.bucket === bucket);
    if (!items.length) return [];
    return [h('div', 'st-g', tp(label), h('span', '', items.length)), ...items.map((i) =>
      h('div', 'st-r', priority(i.priority), h('span', 'st-id', i.key), h('span', 'n', i.title),
        i.due ? h('span', 'due' + (bucket === 'late' ? ' late' : ''), shortDay(i.due)) : null))];
  })));

W['ip-cycle'] = widget('Cycle', 'timer', (v) => v.cycle ? h('div', 'project-progress',
  ring(v.cycle.completed, v.cycle.total),
  h('div', 'project-column', h('b', '', v.cycle.name), h('span', 'st-sub', tpv('{n} days left', { n: v.cycle.daysLeft })))) : null,
'No active cycle');

W['ip-inbox'] = widget('Inbox', 'mailbox', (v) => v.unread || v.inbox.length ? h('div', 'project-column',
  h('span', 'st-sub', tpv('{n} unread', { n: v.unread })), lineList(v.inbox.map((n) => h('div', 'st-r2',
    h('span', 'a', n.text), n.unread ? dot('var(--acc)') : null, h('span', 'c', ago(n.at)))))) : null);

W['ip-projects'] = widget('Projects', 'folders', (v) => lineList(v.projects.map((p) => row(p.key,
  h('span', 's', tpv('{n} open', { n: p.open })), p.late ? chip(tpv('{n} late', { n: p.late })) : null))));

const health = { 'on-track': 'On track', 'at-risk': 'At risk', 'off-track': 'Off track' };
W['ip-initiatives'] = widget('Initiatives due soon', 'flag', (v) => lineList(v.initiatives.map((i) => h('div', 'gl-r',
  h('div', 'gl-h', h('span', 'n', i.name), h('span', 's', shortDay(i.due)),
    i.health ? chip(tp(health[i.health])) : null),
  i.progress == null ? null : meter(i.progress, { warn: Infinity, crit: Infinity })))));
