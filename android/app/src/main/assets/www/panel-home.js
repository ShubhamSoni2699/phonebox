import { api, API, PANEL_HEADERS, PREVIEW, bridge, cfg, curPage, pages, online, h, icon, gotoPageRef, LOCALE, hour12, store, idle } from './main.js';
import { speechHandlers } from './widgets/dictate.js';

const families = [
  ['Track-IT', 'trending-up', ['track-it-stocks','track-it-cash']],
  ['Home Assistant', 'house', ['home-music','home-intercom','home-alerts','home-assistant']],
  ['Home Server', 'hard-drive', ['home-server','home-server-health']],
  ['AI workspace', 'bot', ['ai','work','ai-dev-platform']],
  ['Computer', 'monitor', ['system','procs']],
  ['Shortcuts','sliders-horizontal',['deck']], ['Music','music',['music']],
  ['Cadence','sun',['cadence']], ["It’s a Plan",'notebook-pen',['it-s-a-plan']]
];
const keyOf = p => p.id.replace(/-\d+$/, '');
const groupWidget = ps => ps.flatMap(p => p.widgets || []).find(w => w.type === 'pagebuttons' && w.options?.grouped === true);
function groups(ps, home) {
  const rest = new Set(ps.filter(p => p !== home));
  const result = [];
  for (const [name, glyph, ids] of families) {
    const items = ids.flatMap(id => [...rest].filter(p => keyOf(p) === id));
    if (items.length) { result.push({name, glyph, items}); items.forEach(p => rest.delete(p)); }
  }
  for (const p of rest) result.push({name:p.title || p.id, glyph:'sliders-horizontal', items:[p]});
  return result;
}
export function orderHomePages(ps) {
  const home = ps.find(p => groupWidget([p]));
  return home ? [home, ...groups(ps, home).flatMap(g => g.items)] : ps;
}
function button(label, fn, cls = '') {
  const b = h('button', cls, label); b.type = 'button'; b.onclick = fn; return b;
}
export function groupedButtons(box, page) {
  const grid = h('div', 'home-keys');
  const destinations = groups(pages,page);
  for (const g of destinations) {
    const b = button('', () => gotoPageRef(g.items[0].id), 'key home-key');
    b.append(icon(g.glyph), h('span','k-label',g.name));
    if (g.items.length > 1) {
      const count = h('small',null,icon('folders'),g.items.length);
      count.setAttribute('aria-label', g.items.length + ' pages'); b.append(count);
    }
    grid.append(b);
  }
  box.append(h('div','home-section-title',h('strong',null,'Pages'),h('small',null,destinations.length + ' shortcuts')),grid);
  box.classList.add('grouped-pages');
  return {};
}
let navKey = '';
export function homeNav() {
  const home = pages.find(p => groupWidget([p]));
  document.body.classList.toggle('group-home', !!home);
  let nav = document.getElementById('homeNav');
  if (!home) { nav?.remove(); navKey = ''; return; }
  if (!nav) { nav = h('nav','home-nav'); nav.id = 'homeNav'; document.body.append(nav); }
  const here = pages[curPage];
  const family = groups(pages,home).find(g => g.items.includes(here));
  const voice = groupWidget([home]).options.voiceControl === true;
  const key = JSON.stringify([here?.id,home.id,family?.name,family?.items.map(p => [p.id,p.title]),voice]);
  if (key === navKey) return; navKey = key;
  const homeKey = button('PhoneBox', () => gotoPageRef(home.id)); homeKey.prepend(icon('house'));
  homeKey.setAttribute('aria-label','Home');
  const crumb = h('span','home-crumb','/ ' + (family?.name || 'Home'));
  const tabs = h('div','home-tabs');
  for (const p of family?.items || []) {
    const tab = button(p.title || p.id, () => gotoPageRef(p.id));
    if (p === here) tab.setAttribute('aria-current','page');
    tabs.append(tab);
  }
  const source = h('small','home-reference', clockSource());
  nav.replaceChildren(homeKey,crumb,tabs,source);
  if (voice) { const mic = button('Voice command', () => openVoice()); mic.prepend(icon('mic')); nav.append(mic); }
}

export function homeClock(box) {
  const zone = h('small'), weekday = h('div','home-weekday'), time = h('time'),
    seconds = h('span','home-seconds'), date = h('div','home-date');
  const ticks = Array.from({length:60}, () => h('i'));
  const scale = h('div','home-scale',h('div','home-ticks',ticks),h('div','home-scale-labels',['00','15','30','45','60'].map(s => h('span',null,s))));
  scale.setAttribute('aria-hidden','true');
  box.classList.add('home-clock');
  box.append(h('div','home-clock-head',h('strong',null,'Local time'),zone),
    h('div','home-clock-mid',weekday,h('div','home-digits',time,seconds),date),scale);
  const hours = new Intl.DateTimeFormat(LOCALE,{hour:'numeric',minute:'2-digit',hour12:hour12()});
  const day = new Intl.DateTimeFormat(LOCALE,{weekday:'long'});
  const calendar = new Intl.DateTimeFormat(LOCALE,{day:'numeric',month:'long'});
  const zoneFormat = new Intl.DateTimeFormat(LOCALE,{timeZoneName:'short'});
  let prev = -1, prevDay = '';
  const update = () => {
    const now = new Date(displayNow()), sec = now.getSeconds();
    time.textContent = hours.format(now);
    seconds.textContent = String(sec).padStart(2,'0');
    if (now.toDateString() !== prevDay) {
      prevDay = now.toDateString(); weekday.textContent = day.format(now); date.textContent = calendar.format(now);
      zone.textContent = zoneFormat.formatToParts(now).find(p => p.type === 'timeZoneName')?.value || '';
    }
    if (prev !== sec) {
      ticks.forEach((el,i) => { el.className = i < sec ? 'past' : i === sec ? 'now' : ''; });
      prev = sec;
    }
  };
  update(); return {needs:['tick'],update};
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
        best = delay; sample = {time:unixMs + delay / 2, at:end};
      }
    }
  } catch (_) { /* A missed refresh will be retried; discard an old reference after two minutes. */ }
  finally { if (gen === generation) { pending = false; nextSync = performance.now() + (sample ? 60000 : 5000); } }
}
let nextServices = 0, fetchingServices = false, probeAt = 0, probeGen = 0, statuses = {};
const serviceNames = {control:'Control Center',assistant:'Home Assistant',intercom:'Intercom',dev:'AI dev platform',cadence:'Cadence',plan:'It’s a Plan'};
let services, serverClock;
const savedServices = () => services ??= store.get('home-services', {});
async function loadServices(gen) {
  fetchingServices = true;
  try {
    const urls = await api('/panel-home/services');
    if (gen !== generation || online !== true) return;
    services = urls || {}; store.set('home-services',services);
  } catch (_) { /* Keep the last settings received from the paired laptop. */ }
  finally { fetchingServices = false; }
}
export function homeConnectionReset() {
  generation++; sample = null; nextSync = nextServices = probeAt = 0; pending = false;
  probeGen++; statuses = {}; if (online) hideServer(); else closeHomeDialog();
}
export function homePulse() {
  if (PREVIEW || idle()) return;
  const now = performance.now();
  const reference = document.querySelector('.home-reference');
  if (reference) { reference.textContent = clockSource(); reference.classList.toggle('synced', !!sample && !!online); }
  if (online) {
    if (sample && now - sample.at > 120000) sample = null;
    if (!pending && now >= nextSync) synchronize(generation);
  }
  if (!groupWidget(pages)) { hideServer(); return; }
  if (online && !fetchingServices && now >= nextServices) {
    nextServices = now + 60000; loadServices(generation);
  }
  if (online === false && bridge?.probeHome && savedServices().control) {
    if (now >= probeAt) {
      probeAt = now + 12000; probeGen++;
      bridge.probeHome(probeGen, JSON.stringify(services));
    }
    renderServer();
  }
}
window.onHomeService = (gen,id,code) => {
  if (gen !== probeGen || online !== false || !(id in serviceNames)) return;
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
function renderServer() {
  let panel = document.getElementById('serverHome');
  if (!panel) {
    closeHomeDialog(); bridge?.closeIntercom?.();
    panel = h('main','server-home'); panel.id = 'serverHome';
    const title = h('h2'); title.id = 'serverStatus';
    const clock = h('div','server-clock'); serverClock = homeClock(clock);
    const tiles = h('div','server-services');
    for (const [id,name] of Object.entries(serviceNames)) {
      const b = button('', () => bridge.openHomeService(services[id]),'key');
      b.id = 'home-service-' + id; b.append(h('strong',null,name), h('small')); tiles.append(b);
    }
    panel.append(h('header',null,title,h('small',null,'Phone time')),clock,h('section',null,h('h3',null,'Server connections'),tiles));
    document.body.append(panel); document.body.classList.add('home-server-only');
  }
  const codes = Object.values(statuses);
  panel.querySelector('h2').textContent = codes.some(c => c >= 200) ? 'Home server connected' :
    codes.length < Object.keys(services).length ? 'Checking home server…' : 'Home server unreachable';
  serverClock?.update();
  for (const id of Object.keys(serviceNames)) {
    const b = document.getElementById('home-service-' + id);
    const state = services[id] ? serviceStatus(statuses[id]) : 'Unconfigured';
    b.querySelector('small').textContent = state; b.disabled = state !== 'Reachable' && state !== 'Sign in';
  }
}

let cleanDialog = null;
export function closeHomeDialog() {
  if (!cleanDialog) return false;
  cleanDialog(); cleanDialog = null; return true;
}
function modal(title) {
  closeHomeDialog();
  const shade = h('div','home-shade');
  const body = h('section','home-dialog');
  body.setAttribute('role','dialog'); body.setAttribute('aria-label',title); body.setAttribute('aria-modal','true');
  const close = button('Close', closeHomeDialog);
  body.append(h('header',null,h('h2',null,title),close)); shade.append(body); document.body.append(shade); close.focus();
  const key = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); closeHomeDialog(); } };
  window.addEventListener('keydown',key,true);
  cleanDialog = () => { shade.remove(); window.removeEventListener('keydown',key,true); };
  return body;
}
export function openRecorder() {
  if (PREVIEW) return;
  if (bridge?.recordIntercom) { bridge.recordIntercom(); return; }
  const frame = h('iframe'); frame.title = 'Record voice'; frame.allow = 'microphone';
  frame.src = 'recorder.html' + location.search; modal('Intercom').append(frame);
}
function recognizeAction(text) {
  const phrase = text.trim().toLowerCase().replace(/[.!?]+$/,'');
  const vol = phrase.match(/^(?:set )?volume(?: to)? (\d{1,3})(?:%| percent)?$/);
  if (vol && Number(vol[1]) <= 100) return ['Set volume to ' + Number(vol[1]) + '%','/volume?level=' + Number(vol[1])];
  if (phrase === 'next track') return ['Next track','/media/next'];
  if (phrase === 'previous track') return ['Previous track','/media/prev'];
  if (phrase.startsWith('open ')) {
    const sc = cfg.shortcuts?.find(s => s.label?.toLowerCase() === phrase.slice(5));
    if (sc) return ['Open ' + sc.label, '/run/' + encodeURIComponent(sc.id)];
  }
  return null;
}
const names = {claude:'Claude Code',codex:'Codex',agy:'Antigravity'};
const waiters = new Map();
window.onHomeVoiceResult = (id,result) => waiters.get(id)?.(result);
function uuid() { return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)); }
async function sendVoice(id,task) {
  if (!bridge?.submitHomeVoice) {
    const res = await fetch(API + '/panel-home/voice?id=' + id,{method:'POST',headers:{...PANEL_HEADERS,'Content-Type':'application/json'},body:JSON.stringify(task)});
    const result = await res.json().catch(() => ({})); if (!res.ok) throw Error(result.error || 'HTTP ' + res.status);
    return result;
  }
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => { waiters.delete(id); reject(Error('Could not confirm delivery. Check the laptop terminal.')); },25000);
    waiters.set(id,result => { clearTimeout(timer); waiters.delete(id); result.error ? reject(Error(result.error)) : resolve(result); });
    bridge.submitHomeVoice(id,JSON.stringify(task));
  });
}
export async function openVoice(session = null) {
  if (PREVIEW || document.body.classList.contains('home-server-only')) return;
  const body = modal(session ? 'Session voice command' : 'Voice command');
  const select = h('select'), workspace = h('select'), transcript = h('textarea');
  const option = (value,label) => { const o = h('option',null,label); o.value = value; return o; };
  const recipient = session?.tool === 'antigravity' ? 'agy' : session?.tool;
  const target = h('label',null,'Send to',select), folder = h('label',null,'Workspace',workspace);
  select.append(option('action','Laptop action'));
  transcript.maxLength = 2000; transcript.placeholder = 'Speak or type your command'; transcript.setAttribute('aria-label','Transcript');
  const status = h('p','home-feedback'); status.setAttribute('role','status');
  const mic = button('Record',listen), send = button('Run action',submit);
  body.append(session ? h('p',null, [names[recipient],session.project,session.title || session.name].filter(Boolean).join(' · ')) : target,folder,transcript,h('div','home-actions',mic,send),status);
  let speech = 0, busy = false, request = uuid(), aiReady = false, completed = false;
  const endSpeech = () => { if (speech) { speechHandlers.delete(speech); bridge.cancelListening(speech); } speech = 0; mic.textContent = 'Record'; };
  const cleanup = cleanDialog; cleanDialog = () => { endSpeech(); cleanup(); };
  function update() {
    const client = recipient || select.value, action = recognizeAction(transcript.value);
    folder.hidden = !!session || client === 'action';
    select.disabled = workspace.disabled = transcript.disabled = busy;
    mic.disabled = busy || !bridge?.canListen?.();
    send.textContent = client === 'action' ? (action?.[0] || 'Run action') : 'Send to ' + names[client];
    send.disabled = busy || completed || !!speech || online !== true || (client === 'action' ? !action : !aiReady || !transcript.value.trim());
  }
  function listen() {
    if (speech) { bridge.stopListening(speech); return; }
    speech = bridge.listen('',false); if (!speech) { status.textContent = 'Speech recognition is unavailable.'; return; }
    mic.textContent = 'Stop'; status.textContent = 'Listening…'; completed = false; request = uuid(); update();
    speechHandlers.set(speech,(kind,text) => {
      if (kind === 'partial' || kind === 'final') transcript.value = text;
      if (kind === 'final' || kind === 'error') {
        speechHandlers.delete(speech); speech = 0; mic.textContent = 'Record';
        status.textContent = kind === 'error' ? 'Could not recognize speech. Try again or type.' : 'Review the transcript before sending.';
      }
      update();
    });
  }
  async function submit() {
    if (send.disabled || busy || online !== true) return;
    busy = true; update(); const client = recipient || select.value;
    try {
      if (client === 'action') { await api(recognizeAction(transcript.value)[1],'POST',5000); status.textContent = 'Action sent.'; }
      else {
        await sendVoice(request,{client, session:session?.id, workspace:workspace.value, prompt:transcript.value.trim()});
        status.textContent = 'Sent to the laptop terminal. Follow progress in Sessions.';
      }
      completed = true;
    } catch (e) { status.textContent = e.message; }
    finally { busy = false; update(); }
  }
  select.onchange = workspace.onchange = () => { endSpeech(); transcript.value = ''; completed = false; request = uuid(); status.textContent = ''; update(); };
  transcript.oninput = () => { completed = false; request = uuid(); update(); };
  update();
  try {
    const options = await api('/panel-home/voice');
    if (!body.isConnected) return;
    for (const client of options.clients) select.append(option(client,names[client]));
    for (const w of options.workspaces) workspace.append(option(w.id,w.name));
    aiReady = session ? options.clients.includes(recipient) : options.clients.length > 0;
    if (session && !aiReady) status.textContent = 'This CLI is unavailable.';
    update();
  } catch (_) { status.textContent = 'The laptop voice service is unavailable.'; }
}
