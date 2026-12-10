'use strict';
// The Intercom recorder: record up to 30 seconds, listen, then send the clip to the home speaker through the laptop.
const get = (id) => document.getElementById(id);
const audio = get('audio'), wave = get('wave'), sheet = document.querySelector('.sheet');
const LIMIT = 30000, BARS = 48, MAX_BYTES = 2000000;
const PLAY = 'M6 3l14 9-14 9V3z', PAUSE = 'M6 4h4v16H6zM14 4h4v16h-4z', CANCEL = 'M18 6 6 18M6 6l12 12';
const TRASH = 'M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6';
const bars = Array.from({ length: BARS }, () => document.createElement('i'));
wave.append(...bars);

let state = 'idle', note = '', confirmed = false, generation = 0;
let mic = null, recorder = null, blob = null, source = null, receiptId = '';
let startedAt = 0, clipMs = 0, samples = [], frame = 0, timer = 0, context = null, analyser = null, levels = null;

const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function uuid() { return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)); }

/** Closes the sheet: Android dismisses its window, a browser removes the frame. */
function close() {
  clearClip();
  if (window.Recorder?.close) window.Recorder.close();
  else if (parent !== window) parent.postMessage('phonebox-recorder-close', location.origin);
}
function release() {
  cancelAnimationFrame(frame); frame = 0; clearTimeout(timer); timer = 0;
  mic?.getTracks().forEach((track) => track.stop()); mic = null;
  context?.close().catch(() => {}); context = analyser = null;
}
function clearClip() {
  generation++;
  if (recorder?.state === 'recording') recorder.stop();
  release(); audio.pause();
  if (source) { audio.removeAttribute('src'); audio.load(); URL.revokeObjectURL(source); }
  source = blob = recorder = null; samples = []; clipMs = 0; receiptId = '';
}

/** The loudest level in each of the bars: across the 30-second limit while recording, across the clip for review. */
function paintWave() {
  const recording = state === 'recording' || state === 'stopping';
  const span = recording ? LIMIT : clipMs || 1;
  const out = new Array(BARS).fill(-1);
  for (const [at, level] of samples) {
    const i = Math.min(BARS - 1, Math.floor(at / span * BARS));
    if (level > out[i]) out[i] = level;
  }
  const last = recording ? Math.min(BARS - 1, Math.floor((performance.now() - startedAt) / span * BARS)) : BARS - 1;
  for (let i = 0; i <= last; i++) if (out[i] < 0) out[i] = i ? out[i - 1] : 0;
  const heard = !recording && audio.currentTime > 0 ? audio.currentTime * 1000 / span : 0;
  bars.forEach((bar, i) => {
    const level = out[i];
    bar.style.height = level < 0 ? '12%' : Math.round(12 + 88 * level) + '%';
    bar.className = level < 0 ? 'rest' : heard > (i + .5) / BARS ? 'heard' : '';
  });
}
function paintTime() {
  const time = get('time');
  let text = '';
  if (state === 'recording' || state === 'stopping') text = clock(Math.min(LIMIT, performance.now() - startedAt)) + ' / ' + clock(LIMIT);
  else if (state === 'review' || state === 'sending') text = audio.currentTime > 0 ? clock(audio.currentTime * 1000) + ' / ' + clock(clipMs) : clock(clipMs);
  if (time.textContent !== text) time.textContent = text;
}
function show(id, visible) { get(id).hidden = !visible; }
function label(id, text) { get(id).querySelector('span').textContent = text; }
function paint(focus) {
  const recording = state === 'recording' || state === 'stopping', review = state === 'review' || state === 'sending';
  sheet.classList.toggle('recording', recording);
  get('state').textContent = {
    idle: 'Voice message', starting: 'Starting the microphone…', recording: 'Recording…', stopping: 'Recording…',
    review: 'Review voice message', sending: 'Sending…', sent: confirmed ? 'Sent to speaker' : 'Uploaded',
  }[state];
  get('status').textContent = note || {
    idle: 'Record up to 30 seconds for the home speaker.', recording: 'Speak now. Recording stops at 30 seconds.',
    review: 'Listen before you send it.',
  }[state] || '';
  show('record', state === 'idle' || state === 'starting' || state === 'sent');
  label('record', state === 'sent' ? 'Record again' : 'Record');
  get('record').disabled = state === 'starting';
  show('stop', recording); get('stop').disabled = state === 'stopping';
  show('listen', review); get('listen').disabled = state === 'sending';
  label('listen', audio.paused ? 'Listen' : 'Pause');
  get('listenIcon').setAttribute('d', audio.paused ? PLAY : PAUSE);
  show('send', review); get('send').disabled = state === 'sending';
  show('discard', recording || review); label('discard', recording ? 'Cancel' : 'Discard');
  get('discardIcon').setAttribute('d', recording ? CANCEL : TRASH);
  get('discard').disabled = state === 'sending' || state === 'stopping';
  show('done', state === 'sent');
  wave.hidden = !(recording || review);
  paintWave(); paintTime();
  if (focus && !get(focus).hidden) get(focus).focus({ preventScroll: true });
}

function micError(e) {
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return 'Allow microphone access for PhoneBox, then try again.';
  if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') return 'No microphone was found on this phone.';
  // The WebView gives this name to any microphone it cannot open (no MODIFY_AUDIO_SETTINGS, a busy or a broken device)
  // and does not say which, so the text names none.
  if (e?.name === 'NotReadableError') return 'The microphone did not start. Close any app that records sound, then try again.';
  return e?.message || 'The microphone is unavailable.';
}
function listenTo(stream) {
  try {
    context = new (window.AudioContext || window.webkitAudioContext)();
    analyser = context.createAnalyser(); analyser.fftSize = 1024; levels = new Uint8Array(analyser.fftSize);
    context.createMediaStreamSource(stream).connect(analyser);
    context.resume?.().catch(() => {});
  } catch (_) { analyser = null; /* the bars stay flat; recording still works */ }
}
function sample() {
  const at = performance.now() - startedAt;
  let peak = 0;
  if (analyser) {
    analyser.getByteTimeDomainData(levels);
    for (let i = 0; i < levels.length; i++) peak = Math.max(peak, Math.abs(levels[i] - 128));
  }
  samples.push([at, Math.min(1, Math.sqrt(peak / 128) * 1.15)]);
  paintWave(); paintTime();
  frame = requestAnimationFrame(sample);
}
async function startRecording() {
  clearClip();
  const active = generation;
  note = ''; state = 'starting'; paint();
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw Error('This phone cannot record audio here.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (active !== generation || document.hidden) { stream.getTracks().forEach((track) => track.stop()); return; }
    mic = stream;
    const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw Error('This phone has no recording format that the speaker can play.');
    recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64000 });
    const chunks = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      if (active !== generation) return;
      clipMs = Math.min(LIMIT, performance.now() - startedAt);
      release();
      blob = new Blob(chunks, { type: mimeType });
      if (clipMs < 600 || !blob.size || blob.size > MAX_BYTES) {
        const tooShort = clipMs < 600 || !blob.size;
        clearClip(); state = 'idle';
        note = tooShort ? 'The clip was too short. Record again.' : 'The clip is too large to send. Record a shorter one.';
        paint('record'); return;
      }
      source = URL.createObjectURL(blob); audio.src = source; receiptId = uuid();
      state = 'review'; paint('listen');
    };
    recorder.onerror = () => {
      if (active !== generation) return;
      clearClip(); state = 'idle'; note = 'The microphone stopped. Record again.'; paint('record');
    };
    listenTo(stream);
    recorder.start();
    startedAt = performance.now(); state = 'recording'; paint('stop');
    timer = setTimeout(stopRecording, LIMIT);
    frame = requestAnimationFrame(sample);
  } catch (e) {
    if (active !== generation) return;
    clearClip(); state = 'idle'; note = micError(e); paint('record');
  }
}
function stopRecording() {
  clearTimeout(timer);
  if (recorder?.state !== 'recording') return;
  cancelAnimationFrame(frame);
  state = 'stopping'; paint();
  recorder.stop();
}

/** Android answers through window.uploadReceipt; a browser gets the same answer from the agent. */
function receipt(result) {
  if (state !== 'sending') return;
  if (result?.error) { state = 'review'; note = String(result.error); paint('send'); return; }
  clearClip(); confirmed = !!result?.announced; state = 'sent';
  note = confirmed ? 'Voice message sent.' : 'Recording uploaded. Speaker playback is unconfirmed.';
  paint('record');
}
window.uploadReceipt = receipt;
async function send() {
  if (state !== 'review' || !blob) return;
  audio.pause(); state = 'sending'; note = ''; paint();
  try {
    if (window.Recorder?.send) {
      const reader = new FileReader();
      const id = receiptId;
      reader.onload = () => {
        window.Recorder.send(id, blob.type, String(reader.result).split(',')[1]);
        // the laptop answers within 23 seconds; after that the delivery is unknown
        setTimeout(() => { if (state === 'sending' && receiptId === id) receipt({ error: 'Could not confirm delivery. Check the laptop or speaker.' }); }, 30000);
      };
      reader.onerror = () => receipt({ error: 'Could not read this recording.' });
      reader.readAsDataURL(blob);
    } else {
      const device = new URLSearchParams(location.search).get('device');
      const headers = { 'Content-Type': blob.type, 'X-PhoneBox-Panel': '1' };
      if (device) headers['X-PhoneBox-Device'] = device;
      const response = await fetch('/agent/api/panel-home/intercom?id=' + receiptId, { method: 'POST', headers, body: blob });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(result.error || 'Upload failed (HTTP ' + response.status + '). Try again.');
      receipt(result);
    }
  } catch (e) { receipt({ error: e.message || 'Could not confirm delivery.' }); }
}

function playback() {
  paintWave(); paintTime();
  if (!audio.paused) frame = requestAnimationFrame(playback);
}
audio.onplay = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(playback); paint(); };
audio.onpause = () => paint();
audio.onended = () => { audio.currentTime = 0; paint('listen'); };

get('record').onclick = startRecording;
get('stop').onclick = stopRecording;
get('listen').onclick = () => {
  if (!audio.paused) { audio.pause(); return; }
  audio.play().catch(() => { note = 'This clip cannot play here. You can still send it.'; paint(); });
};
get('send').onclick = send;
get('discard').onclick = () => {
  const was = state;
  clearClip(); state = 'idle'; note = was === 'review' ? 'Recording discarded.' : ''; paint('record');
};
get('done').onclick = close;
get('close').onclick = close;
// A tap beside the sheet closes it only when no clip would be lost.
get('scrim').onclick = () => { if (state === 'idle' || state === 'sent') close(); };
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); close(); return; }
  if (e.key !== 'Tab') return;
  const items = [...sheet.querySelectorAll('button')].filter((b) => !b.hidden && !b.disabled);
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey ? document.activeElement === first || document.activeElement === sheet : document.activeElement === last) {
    e.preventDefault(); (e.shiftKey ? last : first).focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (state === 'starting' || state === 'recording' || state === 'stopping') {
    clearClip(); state = 'idle'; note = 'Recording stopped because PhoneBox left the screen.'; paint();
  } else audio.pause();
});
window.addEventListener('pagehide', clearClip);
sheet.tabIndex = -1;
paint();
sheet.focus({ preventScroll: true });
