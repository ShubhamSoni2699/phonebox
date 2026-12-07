// The panel's sound effects: the Arcade set, made with Web Audio (no sound files), and the vibration pattern of each
// moment. The module imports nothing from the panel, so the settings page can load it too (/panel/sounds.js).

/** The moments that can play a sound and vibrate, in the order the settings page lists them. */
export const MOMENTS = ['listen', 'heard', 'done', 'approval', 'error', 'allow', 'deny', 'notify', 'timer',
  'toggleOn', 'toggleOff', 'connect', 'disconnect', 'swipe', 'tap'];

// connect, disconnect and swipe can come often, and taps already vibrate: their sounds are off until the owner turns them on
const OFF_BY_DEFAULT = new Set(['connect', 'disconnect', 'swipe', 'tap']);

/** The settings when the owner has changed nothing. */
export const DEFAULT_SOUNDS = {
  on: true,
  volume: 70,
  vibration: 'strong',
  moments: Object.fromEntries(MOMENTS.map((m) => [m, !OFF_BY_DEFAULT.has(m)])),
};

// Android vibration patterns, "wait,on,wait,on…" in ms. The timer has none here: the timer and reminder widgets keep their own.
const STRONG = {
  listen: '0,50', heard: '0,30', done: '0,70,110,70', approval: '0,90,90,90,90,160', error: '0,90,90,90,90,160',
  allow: '0,45', deny: '0,110', notify: '0,70,110,70', toggleOn: '0,30,50,30', toggleOff: '0,60', tap: '0,40',
};
const LIGHT_TAP = '0,14';
const LIGHT_FLOOR_MS = 12;

/**
 * The vibration pattern of a moment at a strength ('off', 'light' or 'strong'), or '' for no vibration. `own` is the
 * pattern of a widget that brings its own (the timer). Light halves each pulse, never below 12 ms; a light tap is 0,14.
 */
export function vibrationPattern(moment, strength, own = '') {
  if (strength !== 'light' && strength !== 'strong') return '';
  const base = own || STRONG[moment] || '';
  if (!base || strength === 'strong') return base;
  if (moment === 'tap' && !own) return LIGHT_TAP;
  return base.split(',').map((part, i) => {
    const ms = Number(part) || 0;
    return i % 2 === 1 ? Math.max(LIGHT_FLOOR_MS, Math.round(ms / 2)) : ms; // odd places are pulses, even places are pauses
  }).join(',');
}

// ---------------------------------------------------------------------------------------------------------------
// The synth (ported from the sound preview page, without its reverb: Arcade sounds have no room)
// ---------------------------------------------------------------------------------------------------------------

const TRIM = 1.3; // square waves sound louder than sine waves: the Arcade set's trim
const LEAD = 0.02; // s: sounds start a little after now, so the first ramp is never in the past
const TAIL = 0.05; // s: after the last part ends
const IDLE_MS = 1000; // the context sleeps 1 s after the last sound

let ctx = null, out = null, noiseBuf = null, idleTimer = 0, activeSounds = 0;

function ready() {
  if (!ctx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    try { ctx = new Ctx(); } catch { return false; }
    // a soft limiter, so a loud sound or two sounds at once never clip
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
    out = ctx.createGain();
    out.connect(comp); comp.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') {
    // called in the tap's own task, so the browser counts the tap as the user gesture that allows audio
    try { ctx.resume().catch(() => {}); } catch { /* an offline context cannot resume before it renders */ }
  }
  return true;
}

// the envelope: a fast rise to g, then an exponential fall to silence at the end
function envelope(at, a, d, g) {
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(g, at + a);
  env.gain.exponentialRampToValueAtTime(0.0001, at + d);
  return env;
}

function filtered(node, at, d, filter) {
  if (!filter) return node;
  const bq = ctx.createBiquadFilter();
  bq.type = filter.type || 'lowpass'; bq.Q.value = filter.q ?? 1;
  bq.frequency.setValueAtTime(filter.f, at);
  if (filter.f2) bq.frequency.exponentialRampToValueAtTime(filter.f2, at + (filter.at ?? d));
  node.connect(bq);
  return bq;
}

/** One oscillator: f (Hz), glide to f2, start t and length d (s), level g, attack a, optional filter. */
function tone({ type = 'sine', f, f2, t = 0, d = 0.15, g = 0.2, a = 0.005, detune = 0, filter }) {
  const at = ctx.currentTime + LEAD + t;
  const osc = ctx.createOscillator();
  osc.type = type; osc.detune.value = detune;
  osc.frequency.setValueAtTime(f, at);
  if (f2) osc.frequency.exponentialRampToValueAtTime(f2, at + d * 0.9);
  const env = envelope(at, a, d, g);
  filtered(osc, at, d, filter).connect(env);
  env.connect(out);
  osc.start(at); osc.stop(at + d + TAIL);
  return osc;
}

/** Filtered noise: air, a whoosh or a click. */
function noise({ t = 0, d = 0.2, g = 0.12, f = 1000, f2, q = 1, type = 'bandpass' }) {
  const at = ctx.currentTime + LEAD + t;
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const env = envelope(at, Math.min(0.03, d / 3), d, g);
  filtered(src, at, d, { type, f, f2, q }).connect(env);
  env.connect(out);
  src.start(at, Math.random() * 0.5); src.stop(at + d + TAIL);
  return src;
}

const N = { C5: 523.25, E5: 659.25, G5: 783.99, B5: 987.77, C6: 1046.5, D6: 1174.66, E6: 1318.51, G6: 1567.98 };
const sq = (f, t, d, g = 0.07, f2) => tone({ type: 'square', f, f2, t, d, g, a: 0.001 });

const ARCADE = {
  tap: () => sq(1200, 0, 0.025, 0.05),
  swipe: () => noise({ type: 'highpass', f: 2000, d: 0.06, g: 0.07 }),
  listen: () => [sq(N.B5, 0, 0.07, 0.08), sq(N.E6, 0.07, 0.18, 0.08)],
  heard: () => [sq(N.E6, 0, 0.07, 0.08), sq(N.B5, 0.07, 0.15, 0.08)],
  done: () => [N.E5, N.G5, N.E6, N.C6, N.D6, N.G6].map((f, i) => sq(f, i * 0.07, 0.08)),
  error: () => [sq(196, 0, 0.1, 0.08), sq(147, 0.12, 0.26, 0.08)],
  approval: () => [0, 0.1, 0.2].map((t) => sq(N.G6, t, 0.06)),
  allow: () => sq(392, 0, 0.14, 0.07, 1568),
  deny: () => tone({ type: 'triangle', f: 147, f2: 73, d: 0.2, g: 0.2, a: 0.001 }),
  toggleOn: () => [sq(784, 0, 0.04), sq(1568, 0.04, 0.05)],
  toggleOff: () => [sq(1568, 0, 0.04), sq(784, 0.04, 0.05)],
  timer: () => [0, 0.25, 0.5].map((t) => sq(1760, t, 0.12)),
  connect: () => [N.C5, N.E5, N.G5, N.C6].map((f, i) => sq(f, i * 0.06, 0.07)),
  disconnect: () => [N.C6, N.G5, N.E5, N.C5].map((f, i) => sq(f, i * 0.06, 0.07)),
  notify: () => [sq(N.C6, 0, 0.05), sq(N.G6, 0.05, 0.07)],
};

/**
 * Plays a moment's sound at a volume of 10 to 100. Resolves when the sound ends; resolves at once without Web Audio
 * or for an unknown moment.
 */
export function playSound(moment, volume) {
  const make = Object.prototype.hasOwnProperty.call(ARCADE, moment) ? ARCADE[moment] : null;
  if (!make || !ready()) return Promise.resolve();
  const level = Math.max(0, Math.min(100, Number(volume) || 0)) / 100;
  let sources;
  try {
    out.gain.setValueAtTime(level * 1.4 * TRIM, ctx.currentTime);
    sources = [].concat(make());
  } catch {
    return Promise.resolve();
  }
  clearTimeout(idleTimer);
  activeSounds++;
  return new Promise(resolve => {
    let remaining = sources.length;
    const finish = () => {
      clearTimeout(deadline);
      for (const source of sources) {
        source.onended = null;
        source.disconnect();
      }
      if (--activeSounds === 0) {
        idleTimer = setTimeout(() => {
          if (ctx.state === 'running') ctx.suspend().catch(() => {});
        }, IDLE_MS);
      }
      resolve();
    };
    // A blocked or interrupted context may never advance its audio clock. Disconnect the
    // queued notes before releasing the microphone so they cannot play on a later resume.
    const deadline = setTimeout(finish, 1500);
    for (const source of sources) source.onended = () => { if (--remaining === 0) finish(); };
  });
}
