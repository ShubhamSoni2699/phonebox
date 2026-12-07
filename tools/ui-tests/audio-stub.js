// A recording stand-in for Web Audio, for tests that check which sounds the panel plays. Nothing reaches a speaker.
//   window.__tones  one entry per oscillator start: { type, freq, peak, at } (peak: the highest level of its envelope;
//                   at: performance.now() when the sound was made)
//   window.__master the last level set on the master gain (the gain that feeds the limiter)
//   window.__audio  the context, to read its state (running or suspended)
async function stubAudio(page) {
  await page.addInitScript(() => {
    window.__tones = [];
    window.__master = null;
    const param = (node, onSet) => {
      const p = { value: 0 };
      const set = (v) => { p.value = v; if (onSet) onSet(v); };
      p.setValueAtTime = set;
      p.linearRampToValueAtTime = set;
      p.exponentialRampToValueAtTime = set;
      p.setTargetAtTime = set;
      p.cancelScheduledValues = () => {};
      return p;
    };
    const node = (extra = {}) => {
      const n = { dest: null, ...extra };
      n.connect = (d) => { n.dest = d; if (n.isGain && d && d.isCompressor) n.isMaster = true; return d; };
      n.disconnect = () => { n.dest = null; };
      return n;
    };
    // the first gain an oscillator or noise source reaches, through any filters
    const gainOf = (n) => { for (let x = n.dest, i = 0; x && i < 4; x = x.dest, i++) if (x.isGain) return x; return null; };
    window.AudioContext = class {
      constructor() { this.state = 'running'; this.sampleRate = 44100; this.destination = node(); this.t0 = performance.now(); window.__audio = this; }
      get currentTime() { return (performance.now() - this.t0) / 1000; }
      resume() { this.state = 'running'; return Promise.resolve(); }
      suspend() { this.state = 'suspended'; return Promise.resolve(); }
      close() { this.state = 'closed'; return Promise.resolve(); }
      createGain() {
        const g = node({ isGain: true, peak: 0 });
        g.gain = param(g, (v) => { g.peak = Math.max(g.peak, v); if (g.isMaster) window.__master = v; });
        return g;
      }
      createDynamicsCompressor() {
        const c = node({ isCompressor: true });
        for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) c[k] = param(c);
        return c;
      }
      createBiquadFilter() { const f = node({ type: 'lowpass' }); f.frequency = param(f); f.Q = param(f); f.gain = param(f); return f; }
      createOscillator() {
        const o = node({ type: 'sine', freq: 0 });
        o.frequency = param(o, (v) => { if (!o.freq) o.freq = v; });
        o.detune = param(o);
        o.start = () => { const g = gainOf(o); window.__tones.push({ type: o.type, freq: o.freq, peak: g ? g.peak : 0, at: performance.now() }); };
        o.stop = at => setTimeout(() => o.onended?.(), Math.max(0, (at - this.currentTime) * 1000));
        return o;
      }
      createBuffer(channels, length, sampleRate) {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return { length, sampleRate, numberOfChannels: channels, getChannelData: (i) => data[i] };
      }
      createBufferSource() {
        const s = node({ buffer: null });
        s.start = () => { const g = gainOf(s); window.__tones.push({ type: 'noise', freq: 0, peak: g ? g.peak : 0, at: performance.now() }); };
        s.stop = at => setTimeout(() => s.onended?.(), Math.max(0, (at - this.currentTime) * 1000));
        return s;
      }
    };
    window.webkitAudioContext = window.AudioContext;
  });
}

module.exports = { stubAudio };
