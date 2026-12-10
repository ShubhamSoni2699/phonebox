// The grouped Home: a clock that follows the laptop, one shortcut per group of related pages, a top bar that names the
// group, a bottom bar that steps through the group's own pages, reviewed voice commands, and a server-only view for when
// the laptop is off and the phone still reaches the home server over Tailscale.
import { api, API, PANEL_HEADERS, PREVIEW, bridge, cfg, curPage, pages, online, h, icon, gotoPageRef, LOCALE, hour12, store, idle, toast, moment } from './main.js';
import { speechHandlers } from './widgets/dictate.js';
import { startTurn, cancelTurn, onTurn, onNotice, isStopWord, confirmAnswer, answerConfirm } from './assistant.js';

// Each group: its name, its icon, the page ids it collects (in swipe order) and the colour of its icon.
const families = [
  ['Track-IT', 'trending-up', ['track-it-stocks', 'track-it-cash'], '--a-trackit'],
  ['Home Assistant', 'house', ['home-music', 'home-intercom', 'home-alerts', 'home-assistant'], '--a-ha'],
  ['Home Server', 'hard-drive', ['home-server', 'home-server-health'], '--a-homeserver'],
  ['AI workspace', 'bot', ['ai', 'work', 'ai-dev-platform'], '--a-aidev'],
  ['Computer', 'monitor', ['system', 'procs'], '--ink2'],
  ['Shortcuts', 'sliders-horizontal', ['deck'], '--ink2'],
  ['Music', 'music', ['music'], '--ink2'],
  ['Cadence', 'sun', ['cadence'], '--a-cadence'],
  ['It’s a Plan', 'notebook-pen', ['it-s-a-plan'], '--a-itsaplan'],
];
const keyOf = (p) => p.id.replace(/-\d+$/, '');
const groupWidget = (ps) => ps.flatMap((p) => p.widgets || []).find((w) => w.type === 'pagebuttons' && w.options?.grouped === true);
function groups(ps, home) {
  const rest = new Set(ps.filter((p) => p !== home));
  const result = [];
  for (const [name, glyph, ids, tint] of families) {
    const items = ids.flatMap((id) => [...rest].filter((p) => keyOf(p) === id));
    if (items.length) { result.push({ name, glyph, tint, items }); items.forEach((p) => rest.delete(p)); }
  }
  for (const p of rest) result.push({ name: p.title || p.id, glyph: 'sliders-horizontal', tint: '--ink2', items: [p] });
  return result;
}
/** Home first, then each group's pages next to each other, so a swipe moves through a group in order. */
export function orderHomePages(ps) {
  const home = ps.find((p) => groupWidget([p]));
  return home ? [home, ...groups(ps, home).flatMap((g) => g.items)] : ps;
}
/** A page's name inside its group: "Track-IT Stocks" is "Stocks" under Track-IT. */
function tabName(g, p) {
  const title = String(p.title || p.id).trim();
  const lead = g.name.toLowerCase() + ' ';
  return title.length > lead.length && title.toLowerCase().startsWith(lead) ? title.slice(lead.length) : title;
}
const sessionsPage = () => pages.find((p) => (p.widgets || []).some((w) => w.type === 'sessions'));
function brandMark() {
  const mark = h('span', 'home-mark', Array.from({ length: 4 }, () => h('i')));
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}
const brand = (crumb) => [h('span', 'home-brand', brandMark(), h('span', 'home-name', 'PhoneBox')), h('span', 'home-slash', '/'), h('span', 'home-crumb', crumb)];
function button(label, fn, cls = '') {
  const b = h('button', cls, label); b.type = 'button'; b.onclick = fn; return b;
}
/** A button with an icon and a label that a narrow screen may hide; the accessible name stays. */
function iconButton(glyph, label, fn, cls) {
  const b = button('', fn, cls);
  b.append(icon(glyph), h('span', null, label));
  b.setAttribute('aria-label', label);
  return b;
}

export function groupedButtons(box, page) {
  const grid = h('div', 'home-keys');
  const destinations = groups(pages, page);
  for (const g of destinations) {
    const b = button('', () => gotoPageRef(g.items[0].id), 'home-key');
    b.style.setProperty('--tint', `var(${g.tint})`);
    b.append(icon(g.glyph), h('span', 'home-key-label', g.name));
    if (g.items.length > 1) {
      const count = h('span', 'home-key-count', icon('folders'), String(g.items.length));
      count.setAttribute('aria-hidden', 'true');
      b.setAttribute('aria-label', `${g.name}, ${g.items.length} pages`);
      b.append(count);
    }
    grid.append(b);
  }
  box.append(h('div', 'home-section-title', h('h2', null, 'Pages'), h('span', null, destinations.length + ' shortcuts')), grid);
  box.classList.add('grouped-pages');
  return {};
}

const WAKE_NAMES = { dexter: 'Dexter', 'hey-dexter': 'Hey Dexter', 'hey-jarvis': 'Hey Jarvis' };
const WAKE_STATUS = {
  off: 'Wake word off', privacy: 'Microphone privacy is on', offline: 'Laptop offline', busy: 'Busy',
  'mic-busy': 'Microphone busy', 'no-permission': 'Tap the microphone to allow it', unsupported: 'Wake word not supported on this phone',
};
let wakeState = null, wakeConfig = '', wakeGeneration = 0, voiceConfig = '';
const DEFAULT_WAKE_REPLIES = ['Yes?', 'Mm-hmm?', "I'm listening."];
let cancelWakeSpeech = null;

function updateWakeIndicator(mic = document.querySelector('#homeNav .home-voice')) {
  if (!mic || !bridge?.setWake) return;
  const armed = wakeState === 'armed';
  const name = WAKE_NAMES[cfg.assistant?.phrase] || WAKE_NAMES.dexter;
  const status = armed ? 'Listening for “' + name + '”' : WAKE_STATUS[wakeState] || WAKE_STATUS.off;
  mic.classList.toggle('armed', armed);
  mic.setAttribute('aria-label', 'Voice command. ' + status);
  mic.title = status;
}

function wakeEnabled(ps) {
  return !PREVIEW && groupWidget(ps)?.options.voiceControl === true &&
    cfg.assistant?.enabled === true && cfg.assistant?.wakeWord === true;
}

export function homeWakeSync(ps = pages) {
  if (!bridge?.setWake) return;
  const settings = cfg.assistant || {};
  const json = JSON.stringify({ enabled: wakeEnabled(ps), phrase: settings.phrase || 'dexter',
    sensitivity: settings.sensitivity || 'normal', online: online === true });
  if (json === wakeConfig) return;
  wakeConfig = json;
  if (wakeState === null) wakeState = bridge.wakeState?.() || 'off';
  bridge.setWake(json);
  updateWakeIndicator();
}

/** The wake replies of the settings (trimmed, not empty), or the defaults. */
function wakeReplies() {
  const set = Array.isArray(cfg.assistant?.wakeReplies)
    ? cfg.assistant.wakeReplies.filter((r) => typeof r === 'string').map((r) => r.trim()).filter(Boolean) : [];
  return set.length ? set : DEFAULT_WAKE_REPLIES;
}

/** Sends the voice settings to the phone's speaker (bridge.setVoice), only when they changed. */
export function homeVoiceSync() {
  if (!bridge?.setVoice) return;
  const a = cfg.assistant || {};
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 1);
  const json = JSON.stringify({ voice: a.voice === 'phone' ? 'phone' : 'laptop', laptopVoice: a.laptopVoice || 'af_heart',
    laptopSpeed: num(a.laptopSpeed), phoneEngine: a.phoneEngine || '', phoneVoice: a.phoneVoice || '', phoneSpeed: num(a.phoneSpeed),
    phonePitch: num(a.phonePitch), wakeReplies: wakeReplies() });
  if (json === voiceConfig) return;
  voiceConfig = json;
  try { bridge.setVoice(json); } catch (_) { /* an older app without the voice settings */ }
}

// Older WebViews may deliver the bridge key after the first render. Retry previously ignored calls.
window.addEventListener('phonebox-bridge-ready', () => {
  wakeConfig = '';
  wakeState = null;
  voiceConfig = '';
  homeWakeSync();
  homeVoiceSync();
  micOn = null;
  homeNav();
});
window.onWakeState = (state) => { wakeState = state; updateWakeIndicator(); };
window.onWakeWord = (phrase) => {
  // The phone can detect again after its hold times out, even with the old sheet still open.
  const generation = ++wakeGeneration;
  if (!wakeEnabled(pages) || online !== true || idle() || document.body.classList.contains('home-server-only') ||
      phrase !== (cfg.assistant?.phrase || 'dexter')) {
    bridge?.releaseWake?.();
    return;
  }
  openCommand(generation);
};

let navKey = '';
// The phone's microphone privacy switch, as the phone last told us; null until we ask.
let micOn = null;
window.onMicPrivacy = (on) => {
  const was = micOn;
  micOn = !!on;
  // the first report only says where the switch is; a change after it is the owner's (or the laptop's) flip
  if (was !== null && was !== micOn) moment(micOn ? 'toggleOn' : 'toggleOff');
  if (micOn && cancelWakeSpeech) cancelWakeSpeech();
  homeNav();
};
// The computer can ask for privacy on, never off; the phone ignores a request id it has already applied.
window.addEventListener('phonebox-mic-privacy', (e) => {
  if (e.detail?.value === 'on') bridge?.setMicPrivacy?.(true, 'laptop', String(e.detail.request || ''));
});
export function homeNav() {
  const home = pages.find((p) => groupWidget([p]));
  document.body.classList.toggle('group-home', !!home);
  let nav = document.getElementById('homeNav'), bar = document.getElementById('homeSlides');
  if (!home) { nav?.remove(); bar?.remove(); navKey = ''; return; }
  const list = groups(pages, home);
  // The pages of a group with more than one page leave room for the bottom bar (sections are rebuilt with the layout).
  const pager = document.getElementById('pager');
  for (const g of list) for (const p of g.items) pager?.children[pages.indexOf(p)]?.classList.toggle('home-slide-page', g.items.length > 1);
  if (!nav) { nav = h('nav', 'home-nav'); nav.id = 'homeNav'; nav.setAttribute('aria-label', 'PhoneBox'); document.body.append(nav); }
  const here = pages[curPage];
  const family = list.find((g) => g.items.includes(here));
  const voice = groupWidget([home]).options.voiceControl === true;
  const connections = family?.name === 'Home Server' && !!savedServices().control;
  if (bridge?.micPrivacy && micOn === null) micOn = !!bridge.micPrivacy();
  const privacy = bridge?.micPrivacy && bridge?.setMicPrivacy ? micOn : null;
  const key = JSON.stringify([here?.id, home.id, family?.name, family?.items.map((p) => [p.id, p.title]), voice, connections, privacy]);
  if (key === navKey) return;
  navKey = key;

  const corner = h('div', 'home-corner');
  if (connections) corner.append(iconButton('radio-tower', 'Connections', () => { location.hash = 'home-server'; }, 'home-link'));
  if (family) corner.append(iconButton('arrow-left', 'Home', () => gotoPageRef(home.id), 'home-link home-back'));
  else corner.append(h('span', 'home-status home-reference', clockSource()));
  if (privacy !== null) {
    const priv = iconButton(privacy ? 'mic-off' : 'mic', 'Microphone privacy', () => bridge.setMicPrivacy(!micOn, 'panel', ''), 'home-privacy');
    priv.setAttribute('aria-pressed', String(privacy));
    corner.append(priv);
  }
  if (voice) {
    const mic = iconButton('mic', 'Voice command', () => openVoice(), 'home-voice');
    mic.setAttribute('aria-haspopup', 'dialog');
    updateWakeIndicator(mic);
    corner.append(mic);
  }
  nav.replaceChildren(...brand(family?.name || 'Home'), corner);

  if (!family || family.items.length < 2) { bar?.remove(); return; }
  const refocus = !!bar?.contains(document.activeElement);
  if (!bar) { bar = h('nav', 'home-slides'); bar.id = 'homeSlides'; document.body.append(bar); }
  bar.setAttribute('aria-label', family.name + ' pages');
  const at = family.items.indexOf(here), count = family.items.length;
  const tabs = h('div', 'home-slide-tabs');
  family.items.forEach((p, i) => {
    const tab = button(tabName(family, p), () => gotoPageRef(p.id));
    if (i === at) tab.setAttribute('aria-current', 'page');
    tabs.append(tab);
  });
  const step = (by, glyph, label) => {
    const b = button('', () => gotoPageRef(family.items[at + by].id), 'home-step');
    b.append(icon(glyph)); b.setAttribute('aria-label', label);
    b.disabled = at + by < 0 || at + by >= count;
    return b;
  };
  bar.replaceChildren(tabs, h('div', 'home-stepper', step(-1, 'arrow-left', 'Previous page'),
    h('span', null, `${at + 1} / ${count}`), step(1, 'arrow-right', 'Next page')));
  if (refocus) tabs.querySelector('[aria-current]')?.focus({ preventScroll: true });
}

export function homeClock(box) {
  const zone = h('span', 'home-zone'), weekday = h('div', 'home-weekday'), time = h('time'),
    seconds = h('span', 'home-seconds'), period = h('span', 'home-period'), date = h('div', 'home-date');
  const ticks = Array.from({ length: 60 }, () => h('i'));
  const scale = h('div', 'home-scale', h('div', 'home-ticks', ticks), h('div', 'home-scale-labels', ['00', '15', '30', '45', '60'].map((s) => h('span', null, s))));
  scale.setAttribute('aria-hidden', 'true');
  box.classList.add('home-clock');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Local time');
  box.append(h('div', 'home-clock-head', h('span', null, 'Local time'), zone),
    h('div', 'home-clock-mid', weekday, h('div', 'home-digits', time, seconds, period), date), scale);
  const hours = new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit', hour12: hour12() });
  const day = new Intl.DateTimeFormat(LOCALE, { weekday: 'long' });
  const calendar = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long' });
  const zoneFormat = new Intl.DateTimeFormat(LOCALE, { timeZoneName: 'short' });
  let prev = -1, prevDay = '';
  const update = () => {
    const now = new Date(displayNow()), sec = now.getSeconds();
    const parts = hours.formatToParts(now);
    time.textContent = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
    period.textContent = parts.find((p) => p.type === 'dayPeriod')?.value || '';
    seconds.textContent = String(sec).padStart(2, '0');
    if (now.toDateString() !== prevDay) {
      prevDay = now.toDateString(); weekday.textContent = day.format(now); date.textContent = calendar.format(now);
      const tz = hours.resolvedOptions().timeZone;
      zone.textContent = ['Asia/Calcutta', 'Asia/Kolkata'].includes(tz) ? 'IST' : zoneFormat.formatToParts(now).find((p) => p.type === 'timeZoneName')?.value || '';
    }
    if (prev !== sec) {
      ticks.forEach((el, i) => { el.className = i < sec ? 'past' : i === sec ? 'now' : ''; });
      prev = sec;
    }
  };
  update(); return { needs: ['tick'], update };
}

let sample = null, generation = 0, nextSync = 0, pending = false;
export const displayNow = () => sample && online === true ? sample.time + performance.now() - sample.at : Date.now();
export const clockSource = () => sample && online === true ? 'Laptop time' : 'Phone time';
async function synchronize(gen) {
  pending = true;
  let best = Infinity;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const start = performance.now();
      const { unixMs } = await api('/panel-home/time');
      const end = performance.now(), delay = end - start;
      if (gen !== generation || online !== true) return;
      if (Number.isFinite(unixMs) && delay < best && delay < 2000) {
        best = delay; sample = { time: unixMs + delay / 2, at: end };
      }
    }
  } catch (_) { /* A missed refresh will be retried; discard an old reference after two minutes. */ }
  finally { if (gen === generation) { pending = false; nextSync = performance.now() + (sample ? 60000 : 5000); } }
}
let nextServices = 0, fetchingServices = false, probeAt = 0, probeGen = 0, statuses = {};
const serviceList = [
  ['control', 'Control Center', 'hard-drive', '--a-homeserver'],
  ['assistant', 'Home Assistant', 'house', '--a-ha'],
  ['intercom', 'Intercom', 'mic', '--accent'],
  ['dev', 'AI dev platform', 'bot', '--a-aidev'],
  ['cadence', 'Cadence', 'sun', '--a-cadence'],
  ['plan', 'It’s a Plan', 'notebook-pen', '--a-itsaplan'],
];
const serviceNames = Object.fromEntries(serviceList.map(([id, name]) => [id, name]));
let services, serverClock, laptopStatuses;
const serverRequested = () => location.hash === '#home-server';
window.addEventListener('hashchange', () => {
  if (!serverRequested() && online) hideServer();
  probeAt = 0; homePulse();
});
/** Leaves the server view that was opened from the Home Server pages while the laptop is connected. */
export function leaveServer() {
  if (!serverRequested() || online !== true) return false;
  history.replaceState(null, '', location.pathname + location.search);
  hideServer(); return true;
}
const savedServices = () => services || (services = store.get('home-services', {}));
async function loadServices(gen) {
  fetchingServices = true;
  try {
    const urls = await api('/panel-home/services');
    if (gen !== generation || online !== true) return;
    services = urls || {}; store.set('home-services', services);
  } catch (_) { /* Keep the last settings received from the paired laptop. */ }
  finally { fetchingServices = false; }
}
// True while the open sheet must outlive a lost connection: an Ask PhoneBox turn then ends with its own message.
let keepSheet = null;
export function homeConnectionReset() {
  generation++; sample = null; nextSync = nextServices = probeAt = 0; pending = false;
  laptopStatuses = undefined;
  probeGen++; statuses = {}; if (online && !serverRequested()) hideServer(); else if (!keepSheet?.()) closeHomeDialog();
}
export function homePulse() {
  if (PREVIEW || idle()) return;
  const now = performance.now();
  const reference = document.querySelector('.home-reference');
  if (reference) {
    const source = clockSource();
    if (reference.textContent !== source) reference.textContent = source;
    reference.classList.toggle('synced', !!sample && !!online);
  }
  if (online) {
    if (sample && now - sample.at > 120000) sample = null;
    if (!pending && now >= nextSync) synchronize(generation);
  }
  if (!groupWidget(pages)) { hideServer(); return; }
  if (online && !fetchingServices && now >= nextServices) {
    nextServices = now + 60000; loadServices(generation);
  }
  if ((serverRequested() || (online === false && bridge?.probeHome)) && savedServices().control) {
    if (now >= probeAt) {
      probeAt = now + 12000; probeGen++;
      if (bridge?.probeHome) bridge.probeHome(probeGen, JSON.stringify(services));
      if (online === true) probeFromAgent(probeGen);
    }
    renderServer();
  }
}
async function probeFromAgent(gen) {
  let results = {};
  try { results = await api('/panel-home/service-status', 'GET', 5500); } catch (_) { /* all probes unavailable */ }
  if (gen !== probeGen || online !== true || !serverRequested()) return;
  laptopStatuses = results;
  // Browser panels use the agent as their only probe. Android also checks each link locally.
  if (!bridge?.probeHome) {
    for (const id of Object.keys(services)) statuses[id] = results[id] || 0;
  }
  renderServer();
}
window.onHomeService = (gen, id, code) => {
  if (gen !== probeGen || (online !== false && !serverRequested()) || !(id in serviceNames)) return;
  statuses[id] = code; renderServer();
};
function hideServer() {
  document.getElementById('serverHome')?.remove();
  document.body.classList.remove('home-server-only'); serverClock = null;
}
function serviceStatus(code) {
  if (code === undefined) return 'Checking…';
  if (code === 401) return 'Sign in';
  if (code === 403) return 'Access denied';
  if (code >= 200 && code < 400) return 'Reachable';
  return code > 0 ? 'HTTP ' + code : 'Unreachable';
}
function openService(id) {
  if (bridge?.openHomeService) bridge.openHomeService(services[id]);
  else window.open(services[id], '_blank', 'noopener,noreferrer');
}
function renderServer() {
  let panel = document.getElementById('serverHome');
  if (!panel) {
    closeHomeDialog(); bridge?.closeIntercom?.();
    panel = h('main', 'server-home'); panel.id = 'serverHome';
    const status = h('span', 'home-status server-status'); status.id = 'serverStatus'; status.setAttribute('role', 'status');
    const back = iconButton('arrow-left', 'Dashboard', () => leaveServer(), 'home-link server-back');
    const clock = h('div', 'server-clock'); serverClock = homeClock(clock);
    const tiles = h('div', 'server-services');
    for (const [id, name, glyph, tint] of serviceList) {
      const b = button('', () => openService(id), 'server-tile');
      b.id = 'home-service-' + id;
      b.style.setProperty('--tint', `var(${tint})`);
      b.append(icon(glyph), h('span', 'server-name', name), h('span', 'server-state', h('i'), h('span')));
      tiles.append(b);
    }
    const retry = iconButton('rotate-ccw', 'Check again', () => { probeAt = 0; homePulse(); }, 'home-btn server-retry');
    const section = h('section', 'server-column', h('div', 'home-section-title', h('h2', null, 'Server connections'), h('span', null, 'Tailscale')), tiles, retry);
    panel.append(h('header', 'home-nav server-nav', ...brand('Home server'), h('div', 'home-corner', status, back)), h('div', 'server-grid', clock, section));
    document.body.append(panel); document.body.classList.add('home-server-only');
  }
  const ids = Object.keys(services);
  const direct = ids.some(id => statuses[id] >= 200);
  const viaLaptop = online === true && ids.some(id => laptopStatuses?.[id] >= 200);
  const reachable = direct || viaLaptop;
  const waiting = ids.some(id => statuses[id] === undefined) || (online === true && !laptopStatuses);
  const status = panel.querySelector('#serverStatus');
  const text = direct ? 'Home server connected' : viaLaptop ? 'Connected via laptop' : waiting ? 'Checking home server…' : 'Home server unreachable';
  if (status.textContent !== text) status.textContent = text;
  status.dataset.state = reachable ? 'ok' : waiting ? 'wait' : 'down';
  panel.querySelector('.server-back').hidden = !serverRequested() || online !== true;
  panel.querySelector('.server-clock').setAttribute('aria-label', 'Local time from the ' + (clockSource() === 'Laptop time' ? 'laptop' : 'phone'));
  panel.querySelector('.server-retry').hidden = reachable || waiting;
  serverClock?.update();
  for (const [id, name] of serviceList) {
    const b = document.getElementById('home-service-' + id);
    let state = services[id] ? serviceStatus(statuses[id]) : 'Not set up';
    if (state === 'Unreachable' && online === true && laptopStatuses?.[id] >= 200) state = 'Laptop only';
    const label = b.querySelector('.server-state span');
    if (label.textContent !== state) label.textContent = state;
    b.dataset.state = state;
    b.setAttribute('aria-label', `${name}, ${state}`);
    b.disabled = state !== 'Reachable' && state !== 'Sign in';
  }
}

// ---------------------------------------------------------------- dialogs
let cleanDialog = null, sheetCount = 0;
export function closeHomeDialog() {
  if (!cleanDialog) return false;
  const clean = cleanDialog; cleanDialog = null; clean(); return true;
}
const focusable = (root) => [...root.querySelectorAll('button, select, textarea, input, [tabindex]:not([tabindex="-1"])')]
  .filter((el) => !el.disabled && !el.closest('[hidden]') && el.getClientRects().length);
/** A centred sheet over a dimmed panel: Escape, the close key and Android's Back close it; focus stays inside. */
function sheet(title, { sub = '', cls = '' } = {}) {
  closeHomeDialog();
  const opener = document.activeElement;
  const shade = h('div', 'home-shade');
  const body = h('section', 'home-sheet' + (cls ? ' ' + cls : ''));
  const id = 'homeSheet' + ++sheetCount;
  body.setAttribute('role', 'dialog'); body.setAttribute('aria-modal', 'true'); body.setAttribute('aria-labelledby', id);
  const heading = h('h2', 'home-sheet-title', title); heading.id = id;
  const close = button('', closeHomeDialog, 'home-close');
  close.append(icon('x')); close.setAttribute('aria-label', 'Close');
  body.append(h('header', 'home-sheet-head', h('div', 'home-sheet-name', heading, sub ? h('p', 'home-sheet-sub', sub) : null), close));
  shade.append(body); document.body.append(shade);
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeHomeDialog(); return; }
    if (e.key === 'Tab') {
      const items = focusable(body); if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!body.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    }
    // the panel's arrow keys turn pages; inside the dialog they move the caret or the selection instead
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', key, true);
  cleanDialog = () => {
    shade.remove(); window.removeEventListener('keydown', key, true);
    if (opener?.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
  };
  requestAnimationFrame(() => { if (body.isConnected) (focusable(body).find((el) => el.dataset.autofocus === '1') || close).focus({ preventScroll: true }); });
  return body;
}
function action(glyph, label, cls = '') {
  const b = button('', null, 'home-btn' + (cls ? ' ' + cls : ''));
  if (glyph) b.append(icon(glyph));
  b.append(h('span', null, label));
  return b;
}
const option = (value, label) => { const o = h('option', null, label); o.value = value; return o; };

/** The Intercom recorder. Android records in its own secure view; a browser shows the same page in a frame. */
export function openRecorder() {
  if (PREVIEW) return;
  if (bridge?.recordIntercom) { bridge.recordIntercom(); return; }
  closeHomeDialog();
  const opener = document.activeElement;
  const frame = h('iframe', 'home-recorder-frame');
  frame.title = 'Record a voice message'; frame.allow = 'microphone';
  frame.src = 'recorder.html' + location.search;
  const message = (e) => { if (e.source === frame.contentWindow && e.data === 'phonebox-recorder-close') closeHomeDialog(); };
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeHomeDialog(); } };
  window.addEventListener('message', message);
  window.addEventListener('keydown', key, true);
  frame.addEventListener('load', () => frame.focus());
  document.body.append(frame);
  cleanDialog = () => {
    frame.remove(); window.removeEventListener('message', message); window.removeEventListener('keydown', key, true);
    if (opener?.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
  };
}

const clientNames = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' };
const aiExamples = ['Summarize my Downloads folder', 'Run the project tests'];
const askExamples = ['Is the home server OK?', 'What is playing?', 'Next track'];
// The phone says the reply aloud (MainActivity's Speaker); it calls this when the reply ends (ok false: it did not finish).
let speechDone = null;
// A message of the assistant after its turn ended (the result of a background task): shown, and said aloud when the
// settings allow it. Its own speech id, so the end of it never ends the hold of a running turn.
onNotice(({ text }) => {
  toast(text, 'ok', 'PhoneBox', 8);
  if (cfg.assistant?.speakReplies === false || !bridge?.speak) return;
  try { bridge.speak(text, 'notice-' + uuid()); } catch (_) { /* the shell has no speaker */ }
});
window.onSpeechDone = (id, ok) => speechDone?.(String(id), ok === true);
/** Two of the most recently added shortcuts (not the intercom announcements), the volume and the next track. */
function laptopExamples() {
  const intercom = new Set((cfg.pages || []).flatMap((p) => p.widgets || [])
    .filter((w) => w.type === 'shortcuts' && w.options?.recordVoice === true).flatMap((w) => w.options?.ids || []));
  const apps = (cfg.shortcuts || []).filter((s) => typeof s.label === 'string' && s.label.trim() && !intercom.has(s.id)).slice(-2);
  return [...apps.map((s) => 'Open ' + s.label.trim()), 'Set volume to 30%', 'Next track'];
}
/** What a spoken or typed phrase does on the laptop, or null when nothing matches it. */
function recognizeAction(text) {
  const phrase = text.trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
  if (!phrase) return null;
  const vol = phrase.match(/^(?:set )?(?:the )?(?:laptop |computer |pc )?volume(?: to)? (\d{1,3})(?: ?%| percent)?$/);
  if (vol && Number(vol[1]) <= 100) {
    const n = Number(vol[1]);
    return { label: `Set volume to ${n}%`, says: `Sets the laptop volume to ${n}%.`, path: '/volume?level=' + n };
  }
  if (/^(?:(?:skip to the )?next (?:track|song)|skip(?: track| song)?|next)$/.test(phrase))
    return { label: 'Next track', says: 'Skips to the next track on the laptop.', path: '/media/next' };
  if (/^(?:previous|previous (?:track|song)|go back a (?:track|song))$/.test(phrase))
    return { label: 'Previous track', says: 'Goes back to the previous track on the laptop.', path: '/media/prev' };
  if (/^(?:play|pause|resume)(?: the)?(?: music| media| song| track)?$/.test(phrase))
    return { label: 'Play or pause', says: 'Plays or pauses the music on the laptop.', path: '/media/playpause' };
  const name = phrase.replace(/^(?:open|launch|start|run) (?:the )?/, '');
  const shortcut = (cfg.shortcuts || []).find((s) => typeof s.label === 'string' && s.label.trim().toLowerCase() === name);
  if (shortcut) {
    const label = (name === phrase ? '' : 'Open ') + shortcut.label.trim();
    return { label, says: `Runs your ${shortcut.label.trim()} shortcut on the laptop.`, path: '/run/' + encodeURIComponent(shortcut.id) };
  }
  return null;
}
function speechError(code) {
  if (code === 'cancelled') return '';
  if (code === 'permission' || code === 'permission-blocked') return 'Allow microphone access for PhoneBox, then try again.';
  if (code === 'privacy') return 'The microphone is off (privacy). Turn privacy off to use it.';
  if (code === 'unavailable') return 'Speech recognition is unavailable on this phone. Type the command instead.';
  if (code === '6' || code === '7') return 'No speech was recognized. Try again, or type it.';
  if (code === '2' || code === '4') return 'Speech recognition needs a network connection. Try again, or type it.';
  return 'Speech recognition stopped. Try again, or type it.';
}
function failure(e) {
  if (e?.status === 403) return 'Voice commands are turned off in the laptop settings.';
  if (e?.message === 'timeout') return 'The laptop did not answer. Check that it is awake.';
  return e?.message || 'The laptop could not run this. Check the laptop, then try again.';
}
const canSpeak = () => !!bridge?.canListen?.();

const waiters = new Map();
window.onHomeVoiceResult = (id, result) => waiters.get(id)?.(result);
function uuid() { return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)); }
async function sendVoice(id, task) {
  if (!bridge?.submitHomeVoice) {
    const res = await fetch(API + '/panel-home/voice?id=' + id, { method: 'POST', headers: { ...PANEL_HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(task) });
    const result = await res.json().catch(() => ({})); if (!res.ok) throw Error(result.error || 'HTTP ' + res.status);
    return result;
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiters.delete(id); reject(Error('Could not confirm delivery. Check the laptop terminal.')); }, 25000);
    waiters.set(id, (result) => { clearTimeout(timer); waiters.delete(id); result.error ? reject(Error(result.error)) : resolve(result); });
    bridge.submitHomeVoice(id, JSON.stringify(task));
  });
}
/** One speech recognition at a time for a dialog: fills the text as it hears, then hands over the final words. */
function speechSession(onText, onEnd) {
  let id = 0;
  return {
    get on() { return id !== 0; },
    start() {
      id = bridge?.listen?.('', false) || 0;
      if (!id) return false;
      const mine = id;
      speechHandlers.set(mine, (kind, said) => {
        if (kind === 'partial' || kind === 'final') onText(said);
        if (kind === 'final' || kind === 'error') { speechHandlers.delete(mine); if (id === mine) id = 0; onEnd(kind, said); }
      });
      return true;
    },
    stop() { if (id) bridge.stopListening(id); },
    cancel() { if (id) { speechHandlers.delete(id); bridge.cancelListening(id); id = 0; } },
  };
}

export function openVoice(session = null) {
  if (PREVIEW || document.body.classList.contains('home-server-only')) return;
  if (session) openSessionVoice(session); else openCommand();
}

/**
 * Voice command: a request to the voice assistant (Ask PhoneBox, when it is on), a laptop action, or a new conversation
 * with one of the laptop's AI command-line tools.
 */
function openCommand(generation = 0) {
  const fromWake = generation !== 0;
  const askOn = cfg.assistant?.enabled === true;
  const body = sheet('Voice command', { cls: 'home-command' });
  let mode = 'laptop', busy = false, note = '', request = uuid(), clients = [], loaded = false, failed = false;
  // Ask PhoneBox: the turn this sheet follows, whether it still runs, the words it asked, and the turn whose reply is spoken
  let turn = null, running = false, asked = false, askedText = '', spoken = null;
  // The wake reply ("Yes?") the phone says before it listens, and the start it belongs to
  let cueSpoken = null, cueStart = 0;
  const askMode = button('Ask PhoneBox', () => setMode('ask'));
  const laptopMode = button('Laptop action', () => setMode('laptop'));
  const aiMode = button('New AI task', () => setMode('ai'));
  const modes = h('div', 'home-modes' + (askOn ? ' three' : ''), ...(askOn ? [askMode] : []), laptopMode, aiMode);
  modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', 'Send the command to');
  const client = h('select'), folder = h('select');
  const options = h('div', 'home-options', h('label', null, 'Client', client), h('label', null, 'Start in', folder));
  const text = h('textarea', 'home-text');
  text.id = 'homeCommandText'; text.name = 'command'; text.autocomplete = 'off';
  text.rows = 2; text.maxLength = 2000; text.placeholder = 'Speak or type a command…';
  const label = h('label', 'home-label', 'Your command'); label.htmlFor = text.id;
  const examples = h('div', 'home-examples');
  examples.setAttribute('role', 'group'); examples.setAttribute('aria-label', 'Examples');
  const feedback = h('p', 'home-feedback'); feedback.setAttribute('aria-live', 'polite');
  const mic = action('mic', 'Record'), run = action(null, 'Run action', 'primary'), stop = action(null, 'Cancel');
  // The reply of the assistant: its words, a line per action (✓ or ✗), a note (waiting, or a tap on the phone) and an error
  const replyText = h('p', 'home-reply-text'), replyLines = h('ul', 'home-reply-actions');
  const replyNote = h('p', 'home-reply-note'), replyError = h('p', 'home-reply-error');
  const reply = h('div', 'home-reply', replyText, replyLines, replyNote, replyError);
  reply.setAttribute('role', 'status'); reply.setAttribute('aria-live', 'polite');
  // Direct mode: the laptop's yes-or-no question before an action of the Confirm tier
  const confirmText = h('p', 'home-confirm-text'), yesButton = action(null, 'Yes', 'primary'), noButton = action(null, 'No');
  const confirmBox = h('div', 'home-confirm', confirmText, h('div', 'home-actions', noButton, yesButton));
  confirmBox.hidden = true;
  const composer = h('div', 'home-composer', modes, options, label, text, examples, feedback, reply, confirmBox,
    h('div', 'home-actions', mic, stop, run));
  const result = h('p', 'home-result'); result.setAttribute('role', 'status');
  const another = action(null, 'Another command', 'primary'), sessions = sessionsPage(), view = action(null, 'View sessions');
  const receipt = h('div', 'home-receipt', result, h('div', 'home-actions', another, view));
  receipt.hidden = true;
  body.append(composer, receipt);
  (canSpeak() ? mic : text).dataset.autofocus = '1';

  let holdsWake = fromWake;
  function releaseWake() {
    if (!holdsWake) return;
    holdsWake = false;
    if (generation === wakeGeneration) bridge?.releaseWake?.();
  }
  const speech = speechSession((said) => { text.value = said.slice(0, text.maxLength); paint(); }, (kind, said) => {
    moment(kind === 'final' && said.trim() ? 'heard' : 'error');
    // "Cancel" or "Stop" alone ends the running turn and closes the sheet
    if (mode === 'ask' && kind === 'final' && isStopWord(said)) { endTurn(); closeHomeDialog(); return; }
    // Direct mode: the words go out as they were heard, without a tap
    if (mode === 'ask' && kind === 'final' && said.trim() && cfg.assistant?.mode === 'direct' && online === true) {
      text.value = said.trim().slice(0, text.maxLength); note = '';
      send('direct');
      return;
    }
    if (kind === 'error' || !said.trim()) {
      if (fromWake) text.value = '';
      releaseWake();
    }
    note = kind === 'error' ? speechError(said) : said.trim() ? ''
      : mode === 'ask' ? 'I did not hear a request.' : 'No speech was recognized. Try again, or type it.';
    paint();
  });
  // The answer to the laptop's question: one recognizer session, after the question was said
  const answerSpeech = speechSession(() => {}, (kind, said) => {
    moment(kind === 'final' && said.trim() ? 'heard' : 'error');
    if (kind === 'final' && question) answerQuestion(confirmAnswer(said) === 'yes'); else paint();
  });
  let question = null, questionSpoken = null; // the open question {id, timer}, and its id while the phone says it
  /** Says text aloud when the settings allow it. True: the phone started to say it, and window.onSpeechDone follows. */
  function say(words, id) {
    if (!words || cfg.assistant?.speakReplies === false || !bridge?.speak) return false;
    try { return bridge.speak(String(words), String(id)) === true; } catch (_) { return false; }
  }
  /** Stops what the phone says aloud for this sheet. */
  function silence() {
    if (spoken === null && questionSpoken === null && cueSpoken === null) return;
    spoken = questionSpoken = cueSpoken = null;
    try { bridge?.stopSpeaking?.(); } catch (_) { /* the shell has no speaker */ }
  }
  /** The final words or the error of the turn: said aloud when the settings allow it; the hold ends after them. */
  function finish(words) {
    replyNote.textContent = '';
    endQuestion();
    if (say(words, turn)) { spoken = turn; return; }
    releaseWake();
  }
  /** Cancels the running turn on the laptop and stops its reply. */
  function endTurn() {
    if (running) cancelTurn();
    running = false;
    endQuestion();
    silence();
    releaseWake();
  }
  /** Shows the laptop's question with Yes and No, says it, then listens for the answer until its time ends. */
  function showQuestion(e) {
    endQuestion();
    const id = String(e.id || '');
    if (!id) return;
    question = { id, timer: setTimeout(endQuestion, Math.max(1000, Math.min(60000, Number(e.timeoutMs) || 20000))) };
    confirmText.textContent = String(e.text || '');
    confirmBox.hidden = false;
    if (say(confirmText.textContent, id)) questionSpoken = id; else listenForAnswer();
    paint();
  }
  function listenForAnswer() {
    if (!question || speech.on || answerSpeech.on || micOn || bridge?.micPrivacy?.() || !canSpeak()) return;
    answerSpeech.start();
    paint();
  }
  function answerQuestion(yes) {
    if (!question) return;
    const id = question.id;
    endQuestion();
    answerConfirm(id, yes);
  }
  /** Hides the question and stops listening for its answer. No answer posts nothing: the laptop counts it as no. */
  function endQuestion() {
    if (!question) return;
    clearTimeout(question.timer);
    question = null;
    answerSpeech.cancel();
    if (questionSpoken !== null) { questionSpoken = null; try { bridge?.stopSpeaking?.(); } catch (_) { /* no speaker */ } }
    confirmBox.hidden = true;
    paint();
  }
  yesButton.onclick = () => answerQuestion(true);
  noButton.onclick = () => answerQuestion(false);
  /** Sends the words in the text box as a new turn: 'review' after a tap on Ask, 'direct' for heard words in Direct mode. */
  function send(turnMode) {
    const value = text.value.trim();
    endQuestion();
    silence();
    replyText.textContent = replyError.textContent = ''; replyLines.replaceChildren();
    replyNote.textContent = turnMode === 'direct' ? 'Sent. Waiting for the reply…' : 'Waiting for the reply…';
    replyNote.dataset.waiting = '1';
    note = ''; asked = true; askedText = value; running = true;
    turn = startTurn(value, turnMode);
    paint();
  }
  speechDone = (id) => {
    if (id === cueSpoken) { cueSpoken = null; if (cueStart === startNo) startListening(false); }
    else if (id === questionSpoken) { questionSpoken = null; listenForAnswer(); }
    else if (id === spoken) { spoken = null; releaseWake(); }
  };
  const offTurn = onTurn((e) => {
    if (e.turn !== turn) return;
    if (replyNote.dataset.waiting && e.type !== 'done') { replyNote.textContent = ''; delete replyNote.dataset.waiting; }
    if (e.type === 'say') {
      replyText.textContent = String(e.text || '');
      if (e.final) finish(replyText.textContent);
    } else if (e.type === 'action') {
      replyLines.append(h('li', e.ok ? 'ok' : 'failed', (e.ok ? '✓ ' : '✗ ') + String(e.text || e.tool || '')));
    } else if (e.type === 'approval') {
      replyNote.textContent = String(e.text || '');
      say(replyNote.textContent, String(e.id || 'approval'));
    } else if (e.type === 'confirm') {
      showQuestion(e);
    } else if (e.type === 'error') {
      running = false;
      replyError.textContent = String(e.text || 'Something went wrong.');
      finish(replyError.textContent);
    } else if (e.type === 'done') { running = false; endQuestion(); }
    paint();
  });
  // The recognizer must not hear the listen sound: a start waits for it. Each start has a number; a newer start, a tap on
  // Stop, privacy or a closed sheet drops a start that still waits.
  let startNo = 0, starting = false;
  function dropStart() { startNo++; starting = false; }
  /** Starts the recognizer, after the listen sound when withSound (Part 2 starts it without, after the spoken reply). */
  function startListening(withSound = true) {
    const mine = ++startNo;
    starting = true;
    const begin = () => {
      if (mine !== startNo || !body.isConnected) return;
      starting = false;
      if (micOn || bridge?.micPrivacy?.()) { note = speechError('privacy'); releaseWake(); }
      else if (canSpeak() && speech.start()) text.value = '';
      else { note = 'Speech recognition is unavailable. Type the command instead.'; releaseWake(); }
      paint();
    };
    if (withSound) moment('listen').then(begin, begin); else begin();
  }
  /**
   * The wake word: the listen sound, then a short reply ("Yes?") when the settings allow it, then the recognizer once
   * the reply has ended (ok or not), so it does not hear it. Without the reply, the recognizer starts after the sound.
   */
  function answerWake() {
    note = ''; request = uuid();
    if (micOn || bridge?.micPrivacy?.() || !canSpeak()) { mic.onclick(); return; }
    const mine = ++startNo;
    starting = true;
    const reply = () => {
      if (mine !== startNo || !body.isConnected) return;
      if (cfg.assistant?.wakeReply === false || !bridge?.speakCue) { startListening(false); return; }
      const replies = wakeReplies(), id = 'wake-' + uuid();
      let said = false;
      cueSpoken = id; cueStart = mine;
      try { said = bridge.speakCue(replies[Math.floor(Math.random() * replies.length)], id) === true; } catch (_) { said = false; }
      if (!said && cueSpoken === id) { cueSpoken = null; startListening(false); }
    };
    moment('listen').then(reply, reply);
    paint();
  }
  if (fromWake) cancelWakeSpeech = () => {
    if (answerSpeech.on) { answerSpeech.cancel(); paint(); }
    if (!speech.on && !starting) return;
    dropStart();
    speech.cancel();
    text.value = '';
    note = speechError('privacy');
    releaseWake();
    paint();
  };
  const cleanup = cleanDialog;
  // Closing the sheet keeps a running turn on the laptop (an action may wait for its card) but stops its spoken reply.
  cleanDialog = () => {
    cancelWakeSpeech = null; keepSheet = null; dropStart(); speech.cancel(); offTurn(); speechDone = null; endQuestion(); silence(); releaseWake(); cleanup();
  };
  keepSheet = () => running;
  const folderName = () => folder.selectedOptions[0]?.textContent || 'the laptop';
  function paint() {
    const ask = mode === 'ask', ai = mode === 'ai', value = text.value.trim(), listening = speech.on || starting;
    const match = ai || ask ? null : recognizeAction(value);
    askMode.setAttribute('aria-pressed', String(ask));
    laptopMode.setAttribute('aria-pressed', String(mode === 'laptop')); aiMode.setAttribute('aria-pressed', String(ai));
    options.hidden = !ai;
    run.lastChild.textContent = ask ? 'Ask' : ai ? 'Start with ' + (clientNames[client.value] || 'a client') : 'Run action';
    mic.replaceChildren(icon(listening ? 'square' : 'mic'), h('span', null, listening ? 'Stop' : 'Record'));
    mic.classList.toggle('stop', listening);
    mic.disabled = busy || !canSpeak() || question !== null;
    askMode.disabled = laptopMode.disabled = busy || listening || running;
    aiMode.disabled = busy || listening || running || (loaded && !clients.length);
    client.disabled = folder.disabled = busy || listening;
    text.readOnly = busy || listening;
    examples.hidden = listening || (ask && asked);
    reply.hidden = !ask || !asked;
    stop.hidden = !ask || !running;
    run.disabled = busy || listening || online !== true || !value
      || (ask ? running && value === askedText : ai ? !client.value || !folder.value : !match);
    feedback.textContent = online !== true ? 'Connect the laptop to run voice commands.'
      : listening ? 'Listening…'
      : answerSpeech.on ? 'Say yes or no…'
      : note ? note
      : busy ? 'Sending…'
      : ask ? (value && !running && value !== askedText ? 'Check the words, then tap Ask.' : '')
      : ai && failed ? 'The laptop voice service is unavailable.'
      : ai && loaded && !clients.length ? 'No AI command-line tools are installed on the laptop.'
      : !value ? ''
      : ai ? `Starts a new ${clientNames[client.value] || 'AI'} conversation in ${folderName()}.`
      : match ? match.says
      : 'No laptop action matches this. Pick an example, or switch to New AI task.';
  }
  function setMode(next) {
    speech.cancel(); mode = next; store.set('homeCommandMode', mode); note = ''; request = uuid();
    examples.replaceChildren(...(next === 'ai' ? aiExamples : next === 'ask' ? askExamples : laptopExamples()).map((sample) =>
      button(sample, () => { text.value = sample; note = ''; request = uuid(); paint(); text.focus({ preventScroll: true }); })));
    paint();
  }
  mic.onclick = () => {
    if (speech.on) { speech.stop(); return; }
    // Stop before the recognizer started (during the listen sound or the wake reply): nothing starts
    if (starting) { dropStart(); silence(); releaseWake(); paint(); return; }
    silence(); // the microphone must not hear the reply
    note = ''; request = uuid();
    if (micOn || bridge?.micPrivacy?.()) {
      note = speechError('privacy');
      releaseWake();
    } else if (canSpeak()) startListening();
    else {
      note = 'Speech recognition is unavailable. Type the command instead.';
      releaseWake();
    }
    paint();
  };
  run.onclick = async () => {
    if (run.disabled) return;
    if (mode === 'ask') {
      const value = text.value.trim();
      if (isStopWord(value)) { endTurn(); closeHomeDialog(); return; }
      send('review'); // a tap on Ask: the words were reviewed, in Direct mode too
      return;
    }
    releaseWake();
    const ai = mode === 'ai', value = text.value.trim();
    busy = true; note = ''; paint();
    try {
      if (ai) {
        await sendVoice(request, { client: client.value, workspace: folder.value, prompt: value });
        result.textContent = `${clientNames[client.value]} is starting in a terminal on the laptop, in ${folderName()}.`;
      } else {
        const match = recognizeAction(value);
        await api(match.path, 'POST', 5000);
        result.textContent = `Sent to the laptop: ${match.label}.`;
      }
      view.hidden = !ai || !sessions;
      composer.hidden = true; receipt.hidden = false;
      another.focus({ preventScroll: true });
    } catch (e) { note = failure(e); }
    finally { busy = false; paint(); }
  };
  stop.onclick = () => { endTurn(); note = 'Cancelled.'; paint(); };
  another.onclick = () => {
    receipt.hidden = true; composer.hidden = false; text.value = ''; note = ''; request = uuid(); paint();
    (canSpeak() ? mic : text).focus({ preventScroll: true });
  };
  view.onclick = () => { closeHomeDialog(); if (sessions) gotoPageRef(sessions.id); };
  client.onchange = folder.onchange = () => { note = ''; request = uuid(); paint(); };
  text.oninput = () => { note = ''; request = uuid(); paint(); };
  setMode(askOn ? 'ask' : fromWake && store.get('homeCommandMode', 'laptop') === 'ai' ? 'ai' : 'laptop');
  if (fromWake) answerWake();
  api('/panel-home/voice').then((o) => {
    clients = Array.isArray(o?.clients) ? o.clients : [];
    for (const c of clients) client.append(option(c, clientNames[c] || c));
    for (const w of Array.isArray(o?.workspaces) ? o.workspaces : []) folder.append(option(w.id, w.name));
  }, () => { failed = true; }).finally(() => { loaded = true; if (body.isConnected) paint(); });
}

/** A follow-up prompt for one AI session from the Sessions page: record, review the words, then send. */
function openSessionVoice(session) {
  const recipient = session.tool === 'antigravity' ? 'agy' : session.tool;
  const client = clientNames[recipient] || session.tool || 'AI session';
  const body = sheet(client, { sub: [session.project, session.title || session.name].filter(Boolean).join(' / '), cls: 'home-session' });
  let state = canSpeak() ? 'idle' : 'review', busy = false, note = '', request = uuid(), ready = false, failed = false;
  const phase = h('h3', 'home-phase'); phase.setAttribute('aria-live', 'polite');
  const text = h('textarea', 'home-text');
  text.name = 'prompt'; text.autocomplete = 'off';
  text.rows = 3; text.maxLength = 2000; text.placeholder = 'Type or speak the prompt…'; text.setAttribute('aria-label', 'Transcript');
  const feedback = h('p', 'home-feedback'); feedback.setAttribute('aria-live', 'polite');
  const record = action('mic', 'Record', 'primary'), stop = action('square', 'Stop', 'stop'),
    send = action('arrow-up', 'Send to ' + client, 'primary'), discard = action('trash-2', 'Discard'), done = action(null, 'Done', 'primary');
  body.append(h('div', 'home-voice-card', phase, text, feedback, h('div', 'home-actions', record, stop, send, discard, done)));
  (state === 'idle' ? record : text).dataset.autofocus = '1';
  const speech = speechSession((said) => { text.value = said; }, (kind, said) => {
    state = 'review';
    note = kind === 'error' ? speechError(said) : said.trim() ? '' : 'No speech was recognized. Try again, or type it.';
    paint(); text.focus({ preventScroll: true });
  });
  const cleanup = cleanDialog;
  cleanDialog = () => { speech.cancel(); cleanup(); };
  function paint() {
    const review = state === 'review', recording = state === 'recording', sent = state === 'sent';
    phase.textContent = recording ? 'Listening…' : sent ? 'Sent to ' + client : review ? 'Review the prompt' : 'Voice prompt';
    text.hidden = !(review || recording);
    text.readOnly = recording || busy;
    record.hidden = state !== 'idle'; stop.hidden = !recording; send.hidden = !review; discard.hidden = !(review || recording); done.hidden = !sent;
    send.disabled = busy || !ready || online !== true || !text.value.trim();
    discard.disabled = busy;
    feedback.textContent = online !== true ? 'Connect the laptop to send a prompt.'
      : note ? note
      : busy ? 'Sending…'
      : failed ? 'The laptop voice service is unavailable.'
      : sent ? 'It continues in a new terminal window on the laptop.'
      : !ready ? ''
      : recording ? 'Speak the prompt, then tap Stop.'
      : state === 'idle' ? `Record a prompt for this ${client} session.`
      : 'Edit the words if needed, then send.';
  }
  record.onclick = () => {
    note = ''; request = uuid();
    if (speech.start()) { text.value = ''; state = 'recording'; paint(); stop.focus({ preventScroll: true }); }
    else { state = 'review'; note = 'Speech recognition is unavailable. Type the prompt instead.'; paint(); text.focus({ preventScroll: true }); }
  };
  stop.onclick = () => speech.stop();
  discard.onclick = () => {
    speech.cancel(); text.value = ''; note = ''; request = uuid();
    state = canSpeak() ? 'idle' : 'review'; paint();
    (state === 'idle' ? record : text).focus({ preventScroll: true });
  };
  send.onclick = async () => {
    if (send.disabled) return;
    busy = true; note = ''; paint();
    try {
      await sendVoice(request, { client: recipient, session: session.id, prompt: text.value.trim() });
      state = 'sent'; text.value = '';
    } catch (e) { note = failure(e); }
    finally { busy = false; paint(); if (state === 'sent') done.focus({ preventScroll: true }); }
  };
  done.onclick = closeHomeDialog;
  text.oninput = () => { note = ''; request = uuid(); paint(); };
  paint();
  api('/panel-home/voice').then((o) => {
    ready = Array.isArray(o?.clients) && o.clients.includes(recipient);
    if (!ready) note = `${client} is not available on the laptop.`;
  }, () => { failed = true; }).finally(() => { if (body.isConnected) paint(); });
}
