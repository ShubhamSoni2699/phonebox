import { h, LOCALE, tp } from '../main.js';
import { W } from '../registry.js';
import { amount, delta, lineList, pct, projectWidget, row, shortDay, spark } from './projects-kit.js';

const stocks = (title, glyph, render) => projectWidget('trackit', 'trackit-stocks', title, glyph, render, { money: true });
const cash = (title, glyph, render) => projectWidget('trackit', 'trackit-cash', title, glyph, render, { money: true });
const activeStocks = (v) => v.invested !== 0 || v.value !== 0 || v.months.some((m) => m.pnl !== 0);

function portfolioChart(points) {
  const label = 'Portfolio value over 12 months';
  const chart = spark(points.map(p => p.value), label, { filled: true });
  if (!chart) return null;

  const months = points.map(p => new Date(p.period + '-01T00:00:00Z')
    .toLocaleDateString(LOCALE, { month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const slider = h('input', 'portfolio-slider');
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(points.length - 1);
  slider.value = slider.max;
  slider.setAttribute('aria-label', tp(label));
  slider.setAttribute('aria-valuetext', months[points.length - 1]);
  const guide = h('span', 'portfolio-guide');
  const tip = h('span', 'tip');
  tip.setAttribute('role', 'status');
  tip.hidden = guide.hidden = true;
  function inspect() {
    const i = slider.valueAsNumber;
    const fraction = i / (points.length - 1);
    tip.replaceChildren(months[i], ' · ', amount(points[i].value));
    tip.hidden = guide.hidden = false;
    guide.style.left = fraction * 100 + '%';
    const half = tip.offsetWidth / 2;
    tip.style.left = Math.max(half, Math.min(chart.clientWidth - half, fraction * chart.clientWidth)) + 'px';
    slider.setAttribute('aria-valuetext', months[i]);
  }
  slider.oninput = slider.onfocus = inspect;
  slider.onpointerdown = event => {
    if (event.pointerType === 'touch') slider.focus({ preventScroll: true });
  };
  slider.onpointermove = event => {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const bounds = chart.getBoundingClientRect();
    slider.value = String(Math.round((event.clientX - bounds.left) / bounds.width * (points.length - 1)));
    inspect();
  };
  function hide() { tip.hidden = guide.hidden = true; }
  slider.onblur = hide;
  slider.onpointerleave = () => { if (document.activeElement !== slider) hide(); };
  chart.append(guide, tip, slider);
  return chart;
}

W['tk-today'] = stocks('Stocks today', 'trending-up', (v) => activeStocks(v) ? h('div', 'nw',
  h('div', 'st-hero', amount(v.value)),
  h('div', 'nw-sub', delta(v.todayPct), amount(v.todayPnl, { compact: false }),
    h('span', 'st-sub', v.marketOpen ? tp('Market open') : shortDay(v.asOfDate) + ' · ' + tp('Market closed'))),
  portfolioChart(v.line),
  v.line.length ? h('div', 'nw-ft', h('span', '', shortDay(v.line[0].period, true)), h('span', '', tp('Today'))) : null) : null);

function returnRow(label, value, change) {
  return h('div', 'rt-c', h('span', 's', label), h('b', 'st-num', value), change);
}

W['tk-returns'] = stocks('Returns', 'chart-column', (v) => activeStocks(v) ? h('div', 'rt',
  returnRow('XIRR', pct(v.xirrPct, { sign: false })),
  returnRow(tp('Total return'), amount(v.totalPnl), delta(v.totalPct)),
  returnRow(v.lastMonth ? shortDay(v.lastMonth.period, true) : tp('Last month'), amount(v.lastMonth?.pnl),
    v.lastMonth?.pct != null ? delta(v.lastMonth.pct) : null)) : null);

W['tk-movers'] = stocks("Today's movers", 'trending-up', (v) => lineList(v.movers.map((m) =>
  h('div', 'st-r2', h('span', 'a st-tk', m.ticker), h('span', 'b', delta(m.dayPct)), h('span', 'c', amount(m.dayPnl, { compact: false }))))));

W['tk-monthly'] = stocks('Monthly returns', 'chart-column', (v) => {
  if (!v.months.some((m) => m.pct != null)) return null;
  const max = Math.max(1, ...v.months.map((m) => Math.abs(m.pct ?? 0)));
  const cols = v.months.map((m) => {
    const bar = h('i', '');
    bar.style.height = (100 * Math.abs(m.pct ?? 0) / max) + '%';
    const label = shortDay(m.period, true);
    const col = h('div', 'mr-c' + (m.partial ? ' cur-m' : ''), h('div', 'mr-u', m.pct > 0 ? bar : null),
      h('div', 'mr-d', m.pct < 0 ? bar : null), h('span', '', label.slice(0, 1)));
    col.title = label + ' · ' + pct(m.pct) + (m.partial ? ' · ' + tp('Month so far') : '');
    return col;
  });
  const latest = v.months.slice().reverse().find((m) => m.pct != null);
  return h('div', 'rv project-returns-chart', h('div', 'mr', cols),
    h('div', 'lg', h('span', 'gain-key', h('i', ''), tp('Gain')), h('span', 'loss-key', h('i', ''), tp('Loss')),
      h('b', '', shortDay(latest.period, true), ' ', delta(latest.pct))));
});

W['tk-holdings'] = stocks('Biggest holdings', 'chart-column', (v) => lineList(v.biggest.map((p) =>
  row(h('span', 'st-tk', p.ticker), delta(p.totalPct)))));

function cashBar(value, max) {
  const bar = h('i', '');
  bar.style.height = (max > 0 ? Math.max(0, value) / max * 100 : 0) + '%';
  return bar;
}

W['tk-spend'] = cash('Spending', 'chart-column', (v) => {
  if (!v.days.length || v.month === 0) return null;
  const max = Math.max(...v.days.map((d) => d.spent));
  const days = v.days.map((day, i) => {
    const today = i === v.days.length - 1;
    const label = today ? tp('Today') : new Date(day.date + 'T00:00:00Z')
      .toLocaleDateString(LOCALE, { weekday: 'short', timeZone: 'UTC' });
    return h('div', 'wk-c' + (today ? ' cur-m' : ''), h('div', 'wk-b', cashBar(day.spent, max)), h('span', '', label));
  });
  return h('div', 'sp', h('div', 'sp-top',
    h('div', '', h('div', 'st-hero', amount(v.today)), h('span', 'st-sub', tp('Today'))),
    h('div', 'sp-kv',
      h('div', 'kv', h('span', '', tp('7 days')), h('b', '', amount(v.week))),
      h('div', 'kv', h('span', '', tp('30 days')), h('b', '', amount(v.month))))),
  h('div', 'wk', days));
});

W['tk-categories'] = cash('By category', 'chart-column', (v, { o }) => {
  const items = o.window === 'month' ? v.categoriesThisMonth || [] : v.categories;
  if (!items.length) return null;
  const max = Math.max(1, ...items.map((c) => c.total));
  return lineList(items.map((c) => {
    const fill = h('i', '');
    fill.style.width = (Math.max(0, c.total) * 100 / max) + '%';
    return h('div', 'ct', h('div', 'ct-h', h('span', 'n', c.name), h('b', '', pct(c.pct, { sign: false })),
      h('span', 's', amount(c.total))), h('span', 'cbar', fill));
  }));
});

W['tk-recent'] = cash('Recent', 'clock', (v) => lineList(v.recent.map((item) => h('div', 'st-r2',
  h('span', 'a', item.category), h('span', 'b', amount(item.kind === 'expense' ? -Math.abs(item.amount) : item.amount, { compact: false })),
  h('span', 'c', shortDay(item.date), item.account ? ' · ' + item.account : '')))));

W['tk-balance'] = cash('Balance', 'coins', (v) => v.accounts.length ? h('div', 'cash',
  h('b', 'st-num', amount(v.balance)), lineList(v.accounts.map((account) => {
    const name = tp(account.name);
    const label = account.last4 ? h('span', 'st-id', '••' + account.last4) : name;
    const accountRow = row(label, h('span', 's', amount(account.balance)));
    if (account.last4) accountRow.title = name + ' ••' + account.last4;
    return accountRow;
  }))) : null);

W['tk-months'] = cash('Months', 'chart-column', (v) => {
  if (!v.months.length) return null;
  const max = Math.max(...v.months.map((m) => Math.max(m.income, m.expense)));
  const months = v.months.map((m) => h('div', 'bc',
    h('div', 'pair2', cashBar(m.income, max), cashBar(m.expense, max)), h('span', '', shortDay(m.period, true))));
  return h('div', 'rv project-flow-chart', h('div', 'st-bars', months),
    h('div', 'lg', h('span', '', h('i', ''), tp('Income')), h('span', '', h('i', ''), tp('Spending')),
      v.savingPct != null ? h('b', '', tp('Saved'), ' ', pct(v.savingPct, { sign: false })) : null));
});
