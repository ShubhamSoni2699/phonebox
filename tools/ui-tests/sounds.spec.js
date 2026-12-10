const { test, expect } = require('@playwright/test');
const { stubAudio } = require('./audio-stub');

// The Arcade sound effects (www/sounds.js): one Web Audio synth, no sound files. The module imports nothing from the
// panel, so these tests load it on an empty page of the demo's own origin.
async function blank(page) {
  await page.route('**/sounds-test.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>sounds</title>' }));
  await page.goto('/sounds-test.html');
}

test('vibration patterns scale with the strength', async ({ page }) => {
  await blank(page);
  const got = await page.evaluate(async () => {
    const { vibrationPattern: v } = await import('/panel/sounds.js');
    return [v('done', 'strong'), v('done', 'light'), v('tap', 'strong'), v('tap', 'light'), v('heard', 'light'),
      v('toggleOn', 'light'), v('swipe', 'strong'), v('done', 'off'), v('timer', 'strong', '0,300,150,300'),
      v('timer', 'light', '0,300,150,300')];
  });
  expect(got).toEqual(['0,70,110,70', '0,35,110,35', '0,40', '0,14', '0,15', '0,15,50,15', '', '', '0,300,150,300', '0,150,150,150']);
});

test('every moment renders a sound that is not silent and does not clip', async ({ page }) => {
  // an offline context renders what the synth schedules into a buffer, so the levels can be measured
  await page.addInitScript(() => {
    window.AudioContext = class extends OfflineAudioContext {
      constructor() { super(2, 44100 * 2, 44100); window.__ctx = this; }
    };
  });
  await blank(page);
  const moments = await page.evaluate(async () => (await import('/panel/sounds.js')).MOMENTS);
  expect(moments).toHaveLength(15);
  const peaks = {};
  for (const m of moments) {
    await page.reload(); // the synth keeps one context: a fresh page gives each moment its own
    peaks[m] = await page.evaluate(async (m) => {
      const { playSound } = await import('/panel/sounds.js');
      playSound(m, 70);
      const buf = await window.__ctx.startRendering();
      let peak = 0;
      for (let ch = 0; ch < buf.numberOfChannels; ch++) for (const v of buf.getChannelData(ch)) peak = Math.max(peak, Math.abs(v));
      return peak;
    }, m);
  }
  for (const m of moments) {
    expect(peaks[m], m).toBeGreaterThan(0.01);
    expect(peaks[m], m).toBeLessThan(1);
  }
});

test('playSound resolves after the sound ends', async ({ page }) => {
  await blank(page);
  const ms = await page.evaluate(async () => {
    const { playSound } = await import('/panel/sounds.js');
    const t0 = performance.now();
    await playSound('listen', 70);
    return performance.now() - t0;
  });
  expect(ms).toBeGreaterThanOrEqual(150);
  expect(ms).toBeLessThan(2000);
});

test('without Web Audio playSound resolves at once', async ({ page }) => {
  await page.addInitScript(() => { delete window.AudioContext; delete window.webkitAudioContext; });
  await blank(page);
  const result = await page.evaluate(async () => {
    const { playSound } = await import('/panel/sounds.js');
    return Promise.race([playSound('done', 70).then(() => 'resolved'), new Promise((r) => setTimeout(() => r('late'), 200))]);
  });
  expect(result).toBe('resolved');
});

test('the master gain follows the volume', async ({ page }) => {
  await stubAudio(page);
  await blank(page);
  const [half, full] = await page.evaluate(async () => {
    const { playSound } = await import('/panel/sounds.js');
    playSound('done', 50);
    const a = window.__master;
    playSound('done', 100);
    return [a, window.__master];
  });
  expect(half).toBeGreaterThan(0);
  expect(half / full).toBeCloseTo(0.5, 5);
});

test('a suspended cue waits for its last audio source to finish', async ({ page }) => {
  await stubAudio(page);
  await blank(page);
  const outcome = await page.evaluate(async () => {
    const { playSound } = await import('/panel/sounds.js');
    const finish = [];
    const Base = window.AudioContext;
    window.AudioContext = class extends Base {
      constructor() { super(); this.state = 'suspended'; }
      resume() { return new Promise(resolve => { window.resumeCue = () => { this.state = 'running'; resolve(); }; }); }
      createOscillator() {
        const source = super.createOscillator();
        source.stop = () => { finish.push(() => source.onended?.()); };
        return source;
      }
    };
    let ended = false;
    const playing = playSound('listen', 70).then(() => { ended = true; });
    await new Promise(resolve => setTimeout(resolve, 380));
    const beforeResume = ended;
    window.resumeCue();
    await Promise.resolve();
    const beforeLastNote = ended;
    finish.forEach(done => done());
    await playing;
    return { beforeResume, beforeLastNote, ended };
  });
  expect(outcome).toEqual({ beforeResume: false, beforeLastNote: false, ended: true });
});
