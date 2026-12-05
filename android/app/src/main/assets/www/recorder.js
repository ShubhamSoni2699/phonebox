'use strict';
const get = id => document.getElementById(id);
const audio = document.querySelector('audio');
let mic, recorder, timer, blob, source, receiptId, generation = 0;
function release() { clearInterval(timer); mic?.getTracks().forEach(track => track.stop()); mic = null; }
function reset() {
  generation++;
  if (recorder?.state === 'recording') recorder.stop();
  release(); audio.pause(); audio.removeAttribute('src'); audio.load();
  if (source) URL.revokeObjectURL(source);
  source = blob = recorder = null;
  audio.hidden = get('discard').hidden = get('send').hidden = true;
  get('record').hidden = false; get('record').disabled = false; get('record').textContent = 'Record';
}
get('discard').onclick = () => { reset(); get('status').textContent = 'Recording discarded.'; };
get('record').onclick = async () => {
  if (recorder?.state === 'recording') { recorder.stop(); return; }
  const active = ++generation;
  get('record').disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio:true });
    if (active !== generation || document.hidden) { stream.getTracks().forEach(t => t.stop()); return; }
    mic = stream;
    const mimeType = ['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(t => MediaRecorder.isTypeSupported(t));
    if (!mimeType) throw Error('This WebView needs an audio recording codec.');
    recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond:64000 });
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      if (active !== generation) return;
      release(); blob = new Blob(chunks, {type:mimeType});
      if (!blob.size || blob.size > 2000000) { reset(); get('status').textContent = 'Please record a shorter clip.'; return; }
      source = URL.createObjectURL(blob); audio.src = source;
      receiptId = uuid(); get('record').hidden = true;
      audio.hidden = get('send').hidden = get('discard').hidden = false;
      get('status').textContent = 'Listen before sending.'; get('send').disabled = false;
    };
    recorder.onerror = () => { reset(); get('status').textContent = 'The microphone stopped. Try recording again.'; };
    recorder.start(); const start = performance.now();
    get('record').disabled = false; get('record').textContent = 'Stop';
    const elapsed = () => {
      const seconds = Math.floor((performance.now() - start) / 1000);
      get('status').textContent = 'Recording · ' + seconds + ' / 30 s';
      if (seconds >= 30 && recorder?.state === 'recording') recorder.stop();
    };
    timer = setInterval(elapsed, 200); elapsed();
  } catch (e) { reset(); get('status').textContent = e.message || 'Microphone unavailable.'; }
};
function uuid() { return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)); }
window.uploadReceipt = result => {
  get('discard').disabled = false;
  if (result.error) { get('status').textContent = result.error; get('send').disabled = false; return; }
  reset(); get('status').textContent = result.announced ? 'Voice message sent.' : 'Recording uploaded. Speaker playback is unconfirmed.';
};
get('send').onclick = async () => {
  get('send').disabled = get('discard').disabled = true; audio.pause();
  get('status').textContent = 'Sending…';
  try {
    if (window.Recorder) {
      const reader = new FileReader();
      reader.onload = () => Recorder.send(receiptId, blob.type, reader.result.split(',')[1]);
      reader.onerror = () => uploadReceipt({error:'Could not read this recording.'}); reader.readAsDataURL(blob);
    } else {
      const device = new URLSearchParams(location.search).get('device');
      const headers = { 'Content-Type':blob.type, 'X-PhoneBox-Panel':'1' };
      if (device) headers['X-PhoneBox-Device'] = device;
      const response = await fetch('/agent/api/panel-home/intercom?id=' + receiptId, {method:'POST', headers, body:blob});
      if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || 'Upload failed (HTTP ' + response.status + ').');
      uploadReceipt(await response.json());
    }
  } catch(e) { uploadReceipt({error:e.message || 'Could not confirm delivery.'}); }
};
document.addEventListener('visibilitychange', () => { if (document.hidden && !blob) reset(); });
window.addEventListener('pagehide', reset);
