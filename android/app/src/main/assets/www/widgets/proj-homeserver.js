// The home server's control center (Settings › Projects › Home Server): its resources on one page, the health of its
// apps, services, containers and backups on another. The agent sends names, states and numbers only.
import { h, icon, tp, tpv } from '../main.js';
import { W } from '../registry.js';
import { ago, chip, dot, lineList, meter, projectWidget, spark } from './projects-kit.js';

const dash = '—';
const num = (value) => typeof value === 'number' && Number.isFinite(value);
const COLORS = { healthy: 'var(--good)', warning: 'var(--warn)', critical: 'var(--crit)', unknown: 'var(--dim)' };
const known = (status) => (Object.prototype.hasOwnProperty.call(COLORS, status) ? status : 'unknown');
const mark = (status) => dot(COLORS[known(status)]);
const widget = (title, glyph, render) => projectWidget('homeserver', 'homeserver', title, glyph, render,
  { emptyText: 'Nothing reported yet' });

function statusLabel(status) {
  switch (known(status)) {
    case 'healthy': return tp('OK');
    case 'warning': return tp('Warning');
    case 'critical': return tp('Critical');
    default: return tp('Unknown');
  }
}

function stateLabel(state, status) {
  switch (state) {
    case 'running': return tp('Running');
    case 'exited': case 'dead': return tp('Stopped');
    case 'created': return tp('Created');
    case 'restarting': return tp('Restarting');
    case 'paused': return tp('Paused');
    default: return statusLabel(status);
  }
}

const pill = (status, text) => h('span', 'b st-pill', mark(status), text || statusLabel(status));
// Names come from the server and are often paths or English: <bdi> keeps "/srv/media" or "Up 2 hours (unhealthy)" in
// their own order when the panel is right to left.
const named = (text) => h('bdi', '', text);

/** A size as [figure, unit], 1024-based like the control center's own page. */
function sizeParts(value) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let size = value, unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return [String(unit === 0 || size >= 100 ? Math.round(size) : size.toFixed(1)), units[unit]];
}
const bytes = (value) => (num(value) && value >= 0 ? sizeParts(value).join(' ') : dash);
const rate = (value) => (num(value) && value >= 0 ? bytes(value) + '/s' : dash);

function clockOrDay(ms) {
  const when = new Date(ms), now = new Date();
  return when.toDateString() === now.toDateString()
    ? when.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function upFor(seconds) {
  if (!num(seconds)) return null;
  const days = Math.floor(seconds / 86_400);
  if (days >= 2) return tpv('Up for {n} days', { n: days });
  if (days === 1) return tp('Up for 1 day');
  const hours = Math.floor(seconds / 3600);
  return hours >= 1 ? tpv('Up for {n} h', { n: hours }) : tp('Up for under an hour');
}

// The last 30 readings, for the trend under each tile: the panel keeps them, the agent sends only the latest. Every
// Home Server card shows the same server, so one history serves them all.
const history = { cpu: [], mem: [], temp: [], rx: [] };
let lastReading;
function remember(v) {
  if (v.at === lastReading) return;
  lastReading = v.at;
  const r = v.vitals;
  [['cpu', r.cpuPct], ['mem', r.memPct], ['temp', r.tempC], ['rx', r.rxBps]].forEach(([key, value]) => {
    history[key].push(num(value) ? value : NaN);
    if (history[key].length > 30) history[key].shift();
  });
}
const trend = (key) => (history[key].filter(Number.isFinite).length >= 3 ? spark(history[key], 'Recent readings') : null);

function tile(label, status, value, unit, sub, fill, key) {
  let bar = null;
  if (num(fill)) {
    bar = meter(fill, { warn: 101, crit: 101 });
    if (status === 'warning') bar.classList.add('warn');
    if (status === 'critical') bar.classList.add('crit');
  }
  return h('div', 'hs-v',
    h('div', 'hs-vh', mark(status), h('span', '', label)),
    h('div', 'st-num', num(value) ? String(value) : dash, num(value) && unit ? h('span', 'u', unit) : null),
    h('span', 'st-sub', sub || ' '),
    bar,
    trend(key));
}

W['hs-vitals'] = widget('Server vitals', 'monitor', (v) => {
  const r = v.vitals;
  if (![r.cpuPct, r.memPct, r.tempC, r.rxBps, r.txBps].some(num)) return null;
  remember(v);
  const cpuSub = [num(r.cores) ? tpv('{n} cores', { n: r.cores }) : null,
    num(r.load1) ? tpv('load {n}', { n: r.load1.toFixed(2) }) : null].filter(Boolean).join(' · ');
  const memSub = num(r.memUsed) && num(r.memTotal) ? tpv('{used} of {total}', { used: bytes(r.memUsed), total: bytes(r.memTotal) }) : '';
  return h('div', 'hs-vitals',
    tile(tp('CPU'), r.cpuStatus, num(r.cpuPct) ? Math.round(r.cpuPct) : null, '%', cpuSub, r.cpuPct, 'cpu'),
    tile(tp('Memory'), r.memStatus, num(r.memPct) ? Math.round(r.memPct) : null, '%', memSub, r.memPct, 'mem'),
    tile(tp('Temperature'), r.tempStatus, num(r.tempC) ? Math.round(r.tempC) : null, '°',
      num(r.tempWarn) ? tpv('Warns at {n}°', { n: Math.round(r.tempWarn) }) : '', r.tempC, 'temp'),
    h('div', 'hs-v',
      h('div', 'hs-vh', mark(r.netStatus), h('span', '', tp('Network'))),
      h('div', 'st-num', h('span', 'hs-arrow', '↓'),
        ...(num(r.rxBps) && r.rxBps >= 0 ? (([figure, unit]) => [figure, h('span', 'u', unit + '/s')])(sizeParts(r.rxBps)) : [dash])),
      h('span', 'st-sub', '↑ ' + rate(r.txBps)),
      trend('rx')));
});

W['hs-storage'] = widget('Storage', 'hard-drive', (v) => lineList(v.disks.map((d) => {
  if (d.shared) return h('div', 'hs-d shared', h('span', 'n', named(d.mount)), chip(tp('Shared')));
  const used = num(d.used) && num(d.total) ? tpv('{used} of {total}', { used: bytes(d.used), total: bytes(d.total) }) : '';
  const bar = meter(num(d.pct) ? d.pct : 0, { warn: 101, crit: 101 });
  if (d.status === 'warning') bar.classList.add('warn');
  if (d.status === 'critical') bar.classList.add('crit');
  return h('div', 'hs-d', h('span', 'n', named(d.mount), used ? h('span', 's', used) : null),
    h('b', '', num(d.pct) ? Math.round(d.pct) + '%' : dash), bar);
})));

function resourceName(name) {
  switch (name) {
    case 'CPU': return tp('CPU');
    case 'Memory': return tp('Memory');
    case 'Temperature': return tp('Temperature');
    case 'Network': return tp('Network');
    default: return name;
  }
}

function kindLabel(kind) {
  switch (kind) {
    case 'storage': return tp('Disk');
    case 'service': return tp('Service');
    case 'container': return tp('Container');
    case 'missing': return tp('Missing');
    case 'backup': return tp('Backup');
    default: return null;
  }
}

function headline(status) {
  switch (status) {
    case 'healthy': return tp('Healthy');
    case 'warning': return tp('Needs attention');
    case 'critical': return tp('Critical');
    default: return tp('Partly unknown');
  }
}

W['hs-status'] = widget('Server status', 'circle-dot', (v) => {
  const status = known(v.status);
  if (status === 'unknown' && !v.problems.length && !v.disks.length && !v.apps.length) return null;
  const up = upFor(v.vitals.uptimeSeconds);
  const rows = v.problems.map((p) => {
    const kind = kindLabel(p.kind);
    return h('div', 'st-r', mark(p.status), h('span', 'n', p.kind === 'resource' ? resourceName(p.name) : named(p.name)), kind ? chip(kind) : null);
  });
  return h('div', 'project-column hs-col',
    h('div', 'hs-head ' + status, mark(status), h('b', '', headline(status)), up ? h('span', 'st-sub', up) : null),
    rows.length ? lineList(rows) : h('div', 'hs-calm', status === 'healthy' ? tp('All checks are healthy') : tp('Some checks have not answered yet')));
});

const APP_ICONS = {
  home: 'house', notes: 'notebook-pen', code: 'laptop', cpu: 'monitor', ledger: 'coins', music: 'music', video: 'video',
  tv: 'tv', photos: 'image', image: 'image', camera: 'camera', files: 'folder', folder: 'folder', git: 'github',
  mail: 'mail', calendar: 'calendar', chat: 'message-square', lock: 'lock', cloud: 'cloudy', book: 'notebook-pen',
  container: 'container', package: 'package', settings: 'settings', globe: 'globe',
};

W['hs-apps'] = widget('Apps', 'app-window', (v) => (v.apps.length ? h('div', 'st-tiles hs-apps', ...v.apps.map((a) => {
  const status = known(a.status);
  const tileBox = h('div', 'tile hs-app ' + status, h('div', 'th', icon(APP_ICONS[a.icon] || 'app-window'), mark(status)),
    h('b', '', named(a.name)), h('span', 'hs-as', statusLabel(status)));
  tileBox.title = a.name + ' · ' + statusLabel(status);
  return tileBox;
})) : null));

function runs(s) {
  return [num(s.lastRun) ? tpv('Ran {time}', { time: ago(s.lastRun) }) : null,
    num(s.nextRun) ? tpv('Next {time}', { time: clockOrDay(s.nextRun) }) : null].filter(Boolean).join(' · ');
}

W['hs-services'] = widget('Services', 'settings', (v) => lineList(v.services.map((s) => {
  const when = runs(s);
  return h('div', 'st-r2', h('span', 'a', named(s.name)), pill(s.status), when ? h('span', 'c', when) : null);
})));

W['hs-containers'] = widget('Containers', 'container', (v) => {
  if (!v.containers.length && !v.missing.length) return null;
  const counts = [[v.running, tp('Running')], [v.stopped, tp('Stopped')], [v.unhealthy, tp('Unhealthy')]]
    .map(([n, label]) => h('div', '', h('b', '', num(n) ? String(n) : dash), h('span', '', label)));
  return h('div', 'project-column hs-col', h('div', 'q3', ...counts), lineList([
    ...v.missing.map((name) => h('div', 'st-r2', h('span', 'a', named(name)), pill('critical', tp('Missing')))),
    ...v.containers.map((c) => h('div', 'st-r2', h('span', 'a', named(c.name)),
      pill(c.status, c.status === 'critical' && c.state === 'running' ? tp('Unhealthy') : stateLabel(c.state, c.status)),
      c.text ? h('span', 'c', named(c.text)) : null)),
  ]));
});

W['hs-backups'] = widget('Backups', 'rotate-ccw', (v) => lineList(v.backups.map((b) => {
  const last = num(b.lastSuccess) ? tpv('Last success {time}', { time: ago(b.lastSuccess) }) : tp('No successful run yet');
  const check = b.verified === true ? tp('Verified') : b.verified === false ? tp('Check failed') : null;
  return h('div', 'st-r2', h('span', 'a', named(b.name)), pill(b.status), h('span', 'c', [last, check].filter(Boolean).join(' · ')));
})));
