/* Elara's brain: an open AI model that runs on this device, in the background, so the map stays smooth.
   Engine: WebLLM (Apache-2.0). Model: see config.js (brainModels). Only the model file is downloaded, once.
   Questions are never sent anywhere from here.
   In:  {do:"load",model} {do:"ask",id,messages,max} {do:"stop"} {do:"remove",model}
   Out: {got:"progress",part} {got:"ready"} {got:"words",id,text} {got:"end",id,text} {got:"removed"} {got:"error",id,message} */
import { MLCEngine, deleteModelAllInfoInCache } from "./web-llm.js";
let engine = null;
const appConfig = (m) => ({ model_list: [{ model: m.url, model_id: m.id, model_lib: new URL(m.lib, self.location.href).href,
  overrides: { context_window_size: 4096, ...(m.stop ? { max_history_size: 1, conv_config: { stop_token_ids: m.stop } } : {}) } }] });
let line = Promise.resolve();       // one thing at a time
const jobs = {
  async load({ model }) {
    engine = new MLCEngine({ appConfig: appConfig(model), logLevel: "ERROR", initProgressCallback: (p) => postMessage({ got: "progress", part: p.progress }) });
    await engine.reload(model.id);
    postMessage({ got: "ready" });
  },
  async ask({ id, messages, max }) {
    if (id <= dropped) return;
    let text = "";
    const parts = await engine.chat.completions.create({ messages, stream: true, temperature: 0.3, max_tokens: max, extra_body: { enable_thinking: false } });
    for await (const p of parts) {
      const w = p.choices[0] && p.choices[0].delta && p.choices[0].delta.content;
      if (w) { text += w; postMessage({ got: "words", id, text }); }
    }
    postMessage({ got: "end", id, text });
  },
  async remove({ model }) { await deleteModelAllInfoInCache(model.id, appConfig(model)); postMessage({ got: "removed" }); }
};
let dropped = 0;
self.onmessage = (e) => {
  const m = e.data;
  if (m.do === "stop") { dropped = m.id; if (engine) engine.interruptGenerate(); return; }
  line = line.then(() => jobs[m.do](m)).catch((err) => postMessage({ got: "error", id: m.id, message: String(err && err.message || err) }));
};
