import { api, D, I18n, emit, pageOf, idle, nightOn, h, icon, tp, tpv } from '../main.js';

export const ACCENT = {
  trackit: '#0e9fb3', aidev: '#9887ef', cadence: '#e76624', itsaplan: '#338ced', ha: '#d28e05', invoice: '#e24d8b',
  homeserver: '#9ab1ff', // the control center's own accent
};

const dash = '–';
const revealMs = 10 * 60_000;
let shownUntil = 0;
let revealTimer;

export function inr(value, { compact = true } = {}) {
  if (!Number.isFinite(value)) return dash;
  const sign = value < 0 ? '−' : '';
  const abs = Math.abs(value);
  const lakhs = (abs / 100_000).toFixed(2);
  if (compact && Number(lakhs) >= 100) return sign + '₹' + (abs / 10_000_000).toFixed(2) + ' Cr';
  if (compact && abs >= 100_000) return sign + '₹' + lakhs + ' L';
  return sign + '₹' + Math.round(abs).toLocaleString('en-IN');
}

export function pct(value, { sign = true } = {}) {
  if (!Number.isFinite(value)) return dash;
  const prefix = value < 0 ? '−' : sign && value > 0 ? '+' : '';
  return prefix + Math.abs(value).toFixed(Math.abs(value) < 10 ? 2 : 1) + '%';
}

export function amount(value, { compact = true, currency = 'INR' } = {}) {
  if (!Number.isFinite(value)) return h('span', '', dash);
  const formatted = currency === 'INR' ? inr(value, { compact }) :
    new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
  return h('span', 'amt', h('span', 'a-v', formatted), h('span', 'a-m', (currency === 'INR' ? '₹' : currency) + ' ••••'));
}

export function ago(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return dash;
  const minutes = Math.max(0, Math.floor((now - ms) / 60_000));
  if (minutes === 0) return tp('just now');
  if (minutes < 60) return tpv('{n} min ago', { n: minutes });
  if (minutes < 1440) return tpv('{n} h ago', { n: Math.floor(minutes / 60) });
  return new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function revealState(card, shown) {
  card.classList.toggle('masked', !shown);
  const eye = card.querySelector('.eye');
  const label = tp(shown ? 'Hide amounts' : 'Show amounts for 10 minutes');
  eye.setAttribute('aria-pressed', String(shown));
  eye.setAttribute('aria-label', label);
  eye.title = label;
}

function refreshReveal() {
  const shown = reveal.shown();
  document.body.classList.toggle('amounts-shown', shown);
  document.querySelectorAll('.st-card[data-money]').forEach((card) => revealState(card, shown));
}

export const reveal = {
  shown: () => Date.now() < shownUntil,
  toggle() {
    if (this.shown()) { this.hide(); return; }
    shownUntil = Date.now() + revealMs;
    revealTimer = setTimeout(() => this.hide(), revealMs);
    refreshReveal();
  },
  hide() {
    if (!shownUntil) return;
    shownUntil = 0;
    clearTimeout(revealTimer);
    refreshReveal();
  },
};

const fallbackNotes = {
  loading: 'Loading…',
  off: 'Not connected',
  unreachable: 'PhoneBox is not answering',
  refused: 'The service refused the key',
  limited: 'The service asked PhoneBox to slow down',
  unreadable: 'The response could not be read',
};

export function projectCard(box, { proj, source, title, customTitle, glyph, money = false }) {
  box.dataset.proj = proj;
  box.classList.add('project-widget');
  const meta = h('span', 'project-meta');
  const expires = h('span', 'st-chip project-expiry');
  const status = h('div', 'project-status');
  const body = h('div', 'project-body');
  const head = h('header', 'st-hd', icon(glyph), h('span', 'st-t', customTitle || tp(I18n?.tc(title) || title)), h('span', 'st-m', meta, expires));
  const card = h('section', 'st-card', head, status, body);
  card.style.setProperty('--pa', ACCENT[proj]);
  if (money) {
    const eye = h('button', 'eye', icon('eye'));
    eye.type = 'button';
    eye.addEventListener('click', () => reveal.toggle());
    head.append(eye);
    card.dataset.money = '';
    revealState(card, reveal.shown());
  }
  box.append(card);

  return {
    body,
    meta: (text) => { meta.textContent = text ?? ''; },
    snapshot: () => D.projects?.[source] ?? null,
    state(s) {
      const statusName = s?.state || 'loading';
      const hasData = s?.data != null;
      const stale = statusName !== 'ok' && hasData;
      card.classList.toggle('st-stale', stale);
      const note = s?.note || fallbackNotes[statusName];
      status.textContent = statusName === 'ok' ? '' : statusName === 'refused'
        ? (source === 'ha' ? tp('Home Assistant refused the token · Settings › General') : tpv('{note} · Settings › Projects', { note: tp(note) }))
        : tp(note || '');
      if (stale && s.at != null) meta.textContent = tpv('as of {time}', { time: ago(s.at) });
      const now = new Date();
      const days = s?.keyEnds ? (Date.parse(s.keyEnds + 'T00:00:00Z') -
        Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000 : NaN;
      expires.textContent = days < 0 ? tp('Key expired') : days <= 14 ? tpv('Key ends in {n} days', { n: days }) : '';
      return hasData;
    },
  };
}

export function projectWidget(proj, source, title, glyph, render, { money = false, emptyText = 'Nothing to show' } = {}) {
  return {
    needs: ['proj:' + source],
    create(box, ctx) {
      const card = projectCard(box, { proj, source, title, customTitle: ctx.o.title, glyph, money });
      let rendered;
      const update = () => {
        const s = card.snapshot();
        if (s === rendered) return;
        rendered = s;
        card.meta('');
        card.body.replaceChildren();
        if (!card.state(s)) return;
        const content = render(s.data, ctx);
        card.body.append(content || empty(emptyText));
      };
      update();
      return { update };
    },
  };
}

export function empty(text = 'Nothing to show') {
  return h('div', 'project-empty', tp(text));
}

export function row(name, ...details) { return h('div', 'st-r', h('span', 'n', name), ...details); }
export function lineList(rows) { return rows.length ? h('div', 'st-list project-list', ...rows) : null; }
export function chip(text) { return h('span', 'st-chip', text); }
export function dot(color) {
  const mark = h('i', 'dot');
  mark.style.setProperty('--c', color);
  return mark;
}
export function delta(value) {
  const direction = value > 0 ? 'up' : value < 0 ? 'dn' : 'flat';
  return h('span', 'st-d ' + direction, h('i', '', value > 0 ? '▲' : value < 0 ? '▼' : '■'), pct(value, { sign: false }));
}
export function meter(value, { warn = 70, crit = 90, pace } = {}) {
  const style = value >= crit ? ' crit' : value >= warn ? ' warn' : '';
  const bar = h('span', 'st-meter' + style, h('i', ''), Number.isFinite(pace) ? h('b', '') : null);
  bar.style.setProperty('--p', Math.round(Math.max(0, Math.min(100, value)) / 5) * 5);
  if (Number.isFinite(pace)) bar.style.setProperty('--pace', Math.max(0, Math.min(100, pace)));
  return bar;
}

export function shortDay(iso, month = false) {
  const date = new Date(iso.length === 7 ? iso + '-01T00:00:00Z' : iso + 'T00:00:00Z');
  if (!Number.isFinite(+date)) return dash;
  return date.toLocaleDateString('en-IN', month ? { month: 'short', timeZone: 'UTC' } :
    { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function svg(tag, attributes) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(attributes).forEach(([key, value]) => el.setAttribute(key, value));
  return el;
}

export function spark(values, label, { filled = false } = {}) {
  const good = values.filter(Number.isFinite);
  if (good.length < 2) return null;
  const lo = Math.min(...good), span = Math.max(...good) - lo || 1;
  let live = false;
  const path = values.map((v, i) => {
    if (!Number.isFinite(v)) { live = false; return ''; }
    const command = live ? 'L' : 'M';
    live = true;
    return command + (i * 100 / (values.length - 1)).toFixed(2) + ',' + (28 - 25 * (v - lo) / span).toFixed(2);
  }).join(' ');
  const graphic = svg('svg', { viewBox: '0 0 100 30', preserveAspectRatio: 'none', role: 'img', 'aria-label': tp(label) });
  if (filled && good.length === values.length) {
    graphic.append(svg('path', { d: path + ' L100,30 L0,30 Z', fill: 'var(--acc)', opacity: .13 }));
  }
  graphic.append(svg('path', { d: path, fill: 'none', stroke: 'var(--acc)', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke' }));
  return h('div', 'st-spark project-spark', graphic);
}

export function ring(done, total) {
  const fraction = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const graphic = svg('svg', { viewBox: '0 0 60 60', 'aria-hidden': 'true' });
  const circle = { cx: 30, cy: 30, r: 25, fill: 'none', 'stroke-width': 5 };
  graphic.append(svg('circle', { ...circle, stroke: 'var(--s3)' }),
    svg('circle', { ...circle, stroke: 'var(--acc)', 'stroke-linecap': 'round', pathLength: 100,
      'stroke-dasharray': (100 * fraction) + ' 100', transform: 'rotate(-90 30 30)' }));
  return h('div', 'st-ring sm', graphic, h('b', '', done + '/' + total));
}

export function bars(rows, colors) {
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.map(({ values }) => values.reduce((sum, v) => sum + Math.max(0, v || 0), 0)));
  return h('div', 'st-bars project-bars', ...rows.map(({ label, values }) => h('div', 'bc',
    h('div', 'stk2', ...values.map((value, i) => {
      const part = h('i', '');
      part.style.flex = '0 0 ' + (100 * Math.max(0, value || 0) / max) + '%';
      part.style.setProperty('--c', colors[i]);
      return part;
    })), h('span', '', label))));
}

const sources = new Map();
export function poll(source, everyMs) {
  sources.set(source, { everyMs, next: 0, busy: false, visible: false });
}

export function pollProjects() {
  if (idle() || nightOn) {
    for (const state of sources.values()) state.visible = false;
    return;
  }
  const now = Date.now();
  for (const [source, state] of sources) {
    const visible = pageOf('proj:' + source);
    if (visible && !state.visible) state.next = 0;
    state.visible = visible;
    if (!visible || state.busy || now < state.next) continue;
    state.busy = true;
    state.next = now + state.everyMs;
    fetchSnapshot(source, state);
  }
}

async function fetchSnapshot(source, state) {
  if (!D.projects) D.projects = {};
  const snapshots = D.projects;
  try {
    const response = await api('/projects/' + source, 'GET', 8000);
    if (response?.id !== source || typeof response.state !== 'string') throw new Error('Invalid project snapshot');
    snapshots[source] = response;
    if (response.state === 'loading') state.next = Math.min(state.next, Date.now() + 2000);
  } catch (error) {
    const previous = snapshots[source];
    snapshots[source] = error.status === 404
      ? { id: source, state: 'off' }
      : { ...previous, id: source, state: 'unreachable', note: fallbackNotes.unreachable };
  } finally {
    state.busy = false;
    emit('proj:' + source);
  }
}
