// The voice assistant's turn client: sends a reviewed request to the laptop, passes on the events of the current turn
// only, cancels it, and keeps the conversation for the follow-up time. Replies arrive as "assistant" stream events
// (main.js handleEvent → the window event "phonebox-assistant").
import { api, API, PANEL_HEADERS, bridge, cfg, lastStateAt } from './main.js';

/** Words that cancel the running turn when they are the whole transcript (spec section 4). */
export const STOP_WORDS = ['cancel', 'stop'];
const LOST_AFTER_MS = 10000;

let current = null;          // the turn the panel follows; events of other turns are ignored
let conversation = null;
let endedAt = -Infinity;     // when the last turn ended (Date.now()); a follow-up within followUpSeconds keeps the conversation
let startedAt = 0, watch = 0;
const listeners = new Set();
const notices = new Set();
const waiters = new Map();

export function uuid() {
  return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
    (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
}

/** True when the whole transcript is one of the stop words ("Stop." counts). */
export const isStopWord = (text) => STOP_WORDS.includes(String(text || '').trim().toLowerCase().replace(/[.!?]+$/, ''));

export const currentTurn = () => current;

/**
 * listener({type: 'notice', text}) gets the messages that come after their turn ended (the result of a background
 * task). They have no turn; onTurn never gets them. Returns the function that removes the listener.
 */
export function onNotice(listener) {
  notices.add(listener);
  return () => notices.delete(listener);
}

/** listener(event) gets the events of the current turn only. Returns the function that removes it. */
export function onTurn(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function deliver(e) {
  for (const listener of [...listeners]) {
    try { listener(e); } catch (err) { console.error(err); }
  }
  if (e.type === 'done' || e.type === 'error') end();
}

function end() {
  current = null;
  endedAt = Date.now();
  clearInterval(watch); watch = 0;
}

window.addEventListener('phonebox-assistant', (ev) => {
  const e = ev.detail;
  if (!e || typeof e !== 'object') return;
  if (e.type === 'notice') {
    if (typeof e.text !== 'string' || !e.text.trim()) return;
    for (const listener of [...notices]) {
      try { listener({ type: 'notice', text: e.text.trim() }); } catch (err) { console.error(err); }
    }
    return;
  }
  if (!current || e.turn !== current) return;
  deliver(e);
});
window.onHomeAssistantResult = (id, result) => waiters.get(id)?.(result);

/** The laptop answers the POST with 202 {turn}; the Android shell posts it natively (the WebView drops POST bodies). */
async function send(id, mode, conv, text) {
  const body = JSON.stringify({ text, lang: navigator.language || 'en-GB' });
  if (bridge?.askAssistant) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { waiters.delete(id); reject(Error('The laptop did not answer. Check that it is awake.')); }, 25000);
      waiters.set(id, (result) => {
        clearTimeout(timer); waiters.delete(id);
        result?.error ? reject(Error(result.error)) : resolve(result);
      });
      bridge.askAssistant(id, mode, conv, body);
    });
  }
  const res = await fetch(`${API}/panel-home/assistant?id=${id}&mode=${mode}&conv=${conv}`,
    { method: 'POST', headers: { ...PANEL_HEADERS, 'Content-Type': 'application/json' }, body });
  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Error(res.status === 403 ? 'The assistant is turned off in the laptop settings.'
      : result.error || 'The laptop could not take the request (HTTP ' + res.status + ').');
  }
  return result;
}

/**
 * The turn's events come from the live stream or, without it, from the state poll. Both set lastStateAt. When no
 * state arrived for 10 s during a turn, its events cannot arrive either: the turn ends here.
 */
function check() {
  if (current && Date.now() - Math.max(lastStateAt, startedAt) >= LOST_AFTER_MS)
    deliver({ turn: current, type: 'error', code: 'lost', text: 'Lost the laptop connection.' });
}

/** Sends the request and follows its turn. Returns the turn id. A request that fails to send ends with an error event. */
export function startTurn(text, mode) {
  const follow = Math.max(30, Math.min(600, Number(cfg.assistant?.followUpSeconds) || 120)) * 1000;
  if (!current && (!conversation || Date.now() - endedAt >= follow)) conversation = uuid();
  const id = uuid();
  current = id;
  startedAt = Date.now();
  clearInterval(watch);
  watch = setInterval(check, 1000);
  send(id, mode, conversation, text).catch((e) => {
    if (current === id) deliver({ turn: id, type: 'error', code: 'send', text: e?.message || 'The laptop did not answer.' });
  });
  return id;
}

/** Cancels the current turn on the laptop; its later events are ignored. */
export function cancelTurn() {
  const id = current;
  if (!id) return;
  end();
  api('/panel-home/assistant-cancel?id=' + id, 'POST', 5000).catch(() => { /* the turn ends on the laptop at its limit */ });
}

// A spoken answer to a confirmation question counts as yes only when the whole answer is one of these.
const YES = new Set(['yes', 'yes please', 'yeah', 'yep', 'sure', 'ok', 'okay', 'do it', 'go ahead', 'confirm']);

/** 'yes' when the whole text is a clear yes (case, punctuation and extra spaces aside); 'no' for anything else. */
export function confirmAnswer(text) {
  const words = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
  return YES.has(words) ? 'yes' : 'no';
}

/** Answers a confirmation question of the laptop (Direct mode). A lost answer counts as no there. */
export function answerConfirm(id, yes) {
  return api('/panel-home/assistant-confirm?id=' + encodeURIComponent(id) + '&value=' + (yes ? 'yes' : 'no'), 'POST', 5000)
    .catch(() => { /* the laptop counts no answer as no */ });
}
