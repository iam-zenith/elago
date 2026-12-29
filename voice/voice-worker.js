/* ElaGo!'s own voice (the voice of Elara and the spoken directions)
   Runs in the background, so the map stays smooth while a sentence is made.
   Words → sounds (espeak-ng, via piper-phonemize) → speech (a Piper voice, via ONNX Runtime).
   Everything happens on this device. The only thing downloaded is the voice itself,
   once; after that it is kept in this browser and works without internet. */
/* global ort, createPiperPhonemize */
importScripts("ort.wasm.min.js", "piper_phonemize.js");

const HERE = self.location.href.replace(/[^/]*$/, "");
const MODELS = "voice-models-1";           // where downloaded voices are kept
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = HERE;

let session = null, conf = null, espeakVoice = "en-us", speaker = 0, loadedUrl = "";
let phon = null, phonLines = [];

// A file from the saved copy, or downloaded (with progress) and saved for next time
async function getBytes(url, onProgress) {
  let cache = null;
  try { cache = await caches.open(MODELS); } catch (e) { /* storage off: download every time */ }
  const hit = cache && await cache.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const total = +res.headers.get("Content-Length") || 0;
  let bytes;
  if (res.body && res.body.getReader && onProgress) {
    const reader = res.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      onProgress(got, total);
    }
    bytes = new Uint8Array(got);
    let o = 0;
    for (const p of parts) { bytes.set(p, o); o += p.length; }
  } else {
    bytes = new Uint8Array(await res.arrayBuffer());
  }
  if (cache) { try { await cache.put(url, new Response(bytes)); } catch (e) { /* storage full: still works now */ } }
  return bytes;
}

async function phonemizer() {
  if (phon) return phon;
  phon = await createPiperPhonemize({
    print: (line) => { phonLines.push(line); },
    printErr: () => {},
    locateFile: (f) => HERE + f
  });
  return phon;
}
// Text → the voice's sound ids, one list per sentence
async function toIds(text) {
  const p = await phonemizer();
  phonLines = [];
  p.callMain(["-l", espeakVoice, "--input", JSON.stringify([{ text }]), "--espeak_data", "/espeak-ng-data"]);
  const out = [];
  for (const line of phonLines) {
    try { const ids = JSON.parse(line).phoneme_ids; if (ids && ids.length) out.push(ids); } catch (e) { /* not ours */ }
  }
  return out;
}

async function load(msg) {
  if (session && loadedUrl === msg.model) { postMessage({ type: "ready" }); return; }
  const confBytes = await getBytes(msg.model + ".json");
  conf = JSON.parse(new TextDecoder().decode(confBytes));
  espeakVoice = msg.espeak || (conf.espeak && conf.espeak.voice) || "en-us";
  speaker = msg.speaker || 0;
  await phonemizer();
  const model = await getBytes(msg.model, (got, total) => postMessage({ type: "progress", got, total }));
  session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
  loadedUrl = msg.model;
  postMessage({ type: "ready" });
}

async function say(msg) {
  const sentences = await toIds(msg.text);
  const rate = conf.audio.sample_rate;
  const inf = conf.inference || {};
  const lengthScale = (inf.length_scale || 1) / (msg.rate || 1);
  const gap = new Float32Array(Math.round(rate * 0.12));            // a short pause between sentences
  const parts = [];
  for (const ids of sentences) {
    const feeds = {
      input: new ort.Tensor("int64", BigInt64Array.from(ids, (x) => BigInt(x)), [1, ids.length]),
      input_lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(ids.length)]), [1]),
      scales: new ort.Tensor("float32", Float32Array.from([inf.noise_scale ?? 0.667, lengthScale, inf.noise_w ?? 0.8]), [3])
    };
    if (conf.num_speakers > 1) feeds.sid = new ort.Tensor("int64", BigInt64Array.from([BigInt(speaker)]), [1]);
    const out = await session.run(feeds);
    if (parts.length) parts.push(gap);
    parts.push(out.output.data);
  }
  const n = parts.reduce((s, p) => s + p.length, 0);
  const pcm = new Float32Array(n);
  let o = 0;
  for (const p of parts) { pcm.set(p, o); o += p.length; }
  postMessage({ type: "audio", id: msg.id, pcm, rate }, [pcm.buffer]);
}

// One job at a time, in the order they arrive
let chain = Promise.resolve();
self.onmessage = (e) => {
  const msg = e.data;
  chain = chain.then(() => (msg.type === "load" ? load(msg) : say(msg))).catch((err) => {
    postMessage({ type: "error", id: msg.id, phase: msg.type, message: String((err && err.message) || err) });
  });
};
