import { h, tp, tpv } from '../main.js';
import { W } from '../registry.js';
import { ago, chip, dot, lineList, meter, projectWidget, row } from './projects-kit.js';

const widget = (title, glyph, render) => projectWidget('aidev', 'aidev', title, glyph, render);
const modeLabels = { running: 'Running', paused: 'Paused', draining: 'Draining', off: 'Off' };
const modes = { running: 'var(--good)', paused: 'var(--dim)', draining: 'var(--warn)', off: 'var(--dim)' };

W['ad-autopilot'] = widget('Autopilot', 'bot', (v) => lineList(v.projects.map((p) => h('div', 'st-r2',
  h('span', 'a st-tk', p.project), h('span', 'b st-pill', dot(modes[p.mode]), tp(modeLabels[p.mode] || p.mode)),
  p.now ? h('span', 'c', p.now) : null))));

W['ad-waiting'] = widget('Waiting for you', 'message-square', (v) => lineList(v.waiting.map((item) => h('div', 'dq',
  h('p', '', item.title),
  h('div', 'dq-m', item.overdue ? dot('var(--crit)') : null,
    item.project, item.overdue ? tp('Overdue') : item.dueAt ? tp('Due') + ' ' + new Date(item.dueAt).toLocaleTimeString('en-IN', {
      hour: '2-digit', minute: '2-digit',
    }) : null)))));

W['ad-running'] = widget('Running now', 'zap', (v) => v.running.length ? h('div', 'project-column',
  h('span', 'st-sub', tpv('{running} of {slots} slots', { running: v.running.length, slots: v.slots })),
  lineList(v.running.map((j) => h('div', 'st-r2', h('span', 'a', j.task), chip(tp(j.role)),
    h('span', 'c', [j.project, j.account, j.startedAt != null ? ago(j.startedAt) : ''].filter(Boolean).join(' · ')))))) : null);

W['ad-queue'] = widget('Queue', 'list', (v) => {
  const q = v.queue;
  if (!(q.ready || q.blocked || q.doneToday)) return null;
  return h('div', 'project-column',
    h('div', 'q3', [[q.ready, 'Ready'], [q.blocked, 'Blocked'], [q.doneToday, 'Done today']]
      .map(([n, label]) => h('div', '', h('b', '', n), h('span', '', tp(label))))),
    lineList(q.next.map((title) => row(title))));
});

W['ad-shipped'] = widget('Shipped', 'circle-check', (v) => lineList(v.shipped.map((s) => h('div', 'st-r2',
  h('span', 'a', s.task), s.commit ? chip(s.commit) : null, h('span', 'c', s.project, ' · ', ago(s.at))))));

function usage(label, value, reset) {
  if (value == null) return null;
  const resetAt = reset == null ? '' : new Date(reset).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  return h('div', 'qm', h('span', '', tp(label)), meter(value), h('b', '', value + '%'), h('span', 's', resetAt));
}

W['ad-subs'] = widget('Subscriptions', 'gauge', (v) => lineList(v.accounts.map((a) => h('div', 'qrow',
  h('div', 'qh', h('span', 'st-t', a.label)),
  usage('5 h', a.fiveHourPct, a.fiveHourResetAt), usage('Week', a.weekPct, a.weekResetAt),
  a.fiveHourPct == null && a.weekPct == null ? h('span', 'st-sub', tpv('{n} runs in 24 h', { n: a.runs24h })) : null))));
