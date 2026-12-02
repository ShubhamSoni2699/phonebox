import { h, tp, tpv } from '../main.js';
import { W } from '../registry.js';
import { amount, bars, chip, delta, lineList, projectWidget, row, shortDay } from './projects-kit.js';

const widget = (title, glyph, render) => projectWidget('invoice', 'invoice', title, glyph, render, { money: true });
const money = (value, v) => amount(value, { currency: v.currency });

W['ei-month'] = widget('Invoiced this month', 'chart-column', (v) => v.fyTotal || v.year.some((m) => m.gst || m.export)
  ? h('div', 'nw', h('div', 'st-hero', money(v.monthTotal, v)),
    h('div', 'nw-sub', v.monthChangePct == null ? null : delta(v.monthChangePct), h('span', 'st-sub', tp('vs last month'))),
    h('div', 'kv', h('span', '', tp('Financial year')), h('b', '', money(v.fyTotal, v)))) : null);

W['ei-receivables'] = widget('Receivables', 'coins', (v) => v.outstandingCount || v.outstanding ? h('div', 'project-column',
  row(tp('Outstanding'), h('b', 'st-num', money(v.outstanding, v)), chip(v.outstandingCount)),
  row(tp(v.overdueBasis === 'due' ? 'Overdue' : 'Over 30 days'), h('b', 'st-num', money(v.overdue, v)), chip(v.overdueCount))) : null);

const ageLabels = { CURRENT: 'Not due', '0-30': '0–30 days', '1-30': '1–30 days', '31-60': '31–60 days',
  '61-90': '61–90 days', '60+': '60+ days', '90+': '90+ days' };
const ageColors = ['var(--line2)', '#f6c08f', '#ec9859', '#df713f', '#d4561d'];
W['ei-ageing'] = widget('Ageing', 'chart-column', (v) => {
  if (!v.ageing.some((bucket) => bucket.count || bucket.amount)) return null;
  const parts = h('div', 'st-share al-bar', v.ageing.filter((bucket) => bucket.amount > 0).map((bucket) => {
    const part = h('i', '');
    part.style.flex = String(bucket.amount);
    part.style.setProperty('--c', ageColors[v.ageing.indexOf(bucket)]);
    return part;
  }));
  const legend = v.ageing.map((bucket, i) => {
    const mark = h('i', 'sw');
    mark.style.setProperty('--c', ageColors[i]);
    return h('div', 'st-leg', mark, h('span', '', tp(ageLabels[bucket.bucket] || bucket.bucket)),
      h('b', '', money(bucket.amount, v)), h('span', 's', bucket.count));
  });
  return h('div', 'al', parts, h('div', 'st-legs', legend));
});

W['ei-year'] = widget('This financial year', 'chart-column', (v) => v.year.some((m) => m.gst || m.export) ? h('div', 'rv project-flow-chart',
  bars(v.year.map((m) => ({ label: shortDay(m.period, true), values: [m.gst, m.export] })), ['var(--d1)', 'var(--d2)']),
  h('div', 'lg', h('span', '', 'GST'), h('span', '', tp('Export')))) : null);

const paid = { paid: 'Paid', part: 'Part paid', unpaid: 'Unpaid', unknown: 'Unknown' };
W['ei-recent'] = widget('Recent invoices', 'list', (v) => lineList(v.recent.map((i) => h('div', 'st-r2',
  h('span', 'a', h('span', 'st-id', i.number), ' ', i.customer),
  h('span', 'b', money(i.amount, v)), h('span', 'c', shortDay(i.date), ' · ', tp(paid[i.paid]))))));
