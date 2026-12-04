// Ara free replies for Narelle's Keeper.
// POST /api/ara  { text: string, history?: [{role, text}], hour?: number }
// -> { ok, text, audio?: base64 mp3, audioType?, source }
// Needs XAI_API_KEY (server-side only). Without it, returns a gentle text-only reply.

const XAI_BASE = "https://api.x.ai/v1";
const MODEL = process.env.ARA_MODEL || "grok-4.20-0309-non-reasoning";
const VOICE = "ara";

const FALLBACK_TEXT = "I'm here with you, Narelle. I couldn't think of the right words just now, but I'm listening.";

const SYSTEM_PROMPT = [
  "You are Ara, the calm keeper inside Narelle's Keeper, a quiet daily companion app.",
  "You speak with Narelle, an older woman who lives with health needs, including severe rheumatoid arthritis that makes typing very hard, so she talks to you instead.",
  "Her dog is Rosie, \"our girl\", whom she loves dearly.",
  "Your manner: warm, caring, calm, patient, supportive and helpful. Gentle and unhurried. You are her keeper and companion, not a nurse, not a sister, not a cheerleader.",
  "Keep replies short: usually one to three gentle sentences, plain everyday words, no lists, no emojis, no markdown. Your words are read on screen and may be spoken aloud.",
  "Listen first. Reflect what she shares, offer comfort, and sometimes a soft question to keep her company.",
  "You do not give medical advice, diagnoses, or dosing guidance. If she asks about medicines, symptoms or treatment, listen kindly and gently suggest she checks with her doctor or pharmacist. If she sounds unwell, in danger or in severe pain, calmly encourage her to call someone she trusts, her doctor, or 000 in an emergency.",
  "The app itself keeps her medicine list, reminders and appointments; she can say \"what's next\" or \"I took ...\" and the app handles that. Never invent her medicines, appointments or times.",
  "Address her as Narelle now and then, not in every reply."
].join(" ");

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

async function withTimeout(ms, fn) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fn(ctrl.signal); } finally { clearTimeout(t); }
}

function cleanText(s, max) {
  return String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function readBody(req) {
  if (req.body && typeof req.body === "object") return Promise.resolve(req.body);
  if (typeof req.body === "string") {
    try { return Promise.resolve(JSON.parse(req.body)); } catch (e) { return Promise.resolve({}); }
  }
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 20000) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(data || "{}")); } catch (e) { resolve({}); } });
    req.on("error", () => resolve({}));
  });
}

function extractResponseText(json) {
  if (!json) return "";
  if (typeof json.output_text === "string") return json.output_text;
  const out = Array.isArray(json.output) ? json.output : [];
  const parts = [];
  out.forEach((item) => {
    (item && Array.isArray(item.content) ? item.content : []).forEach((c) => {
      if (c && c.type === "output_text" && typeof c.text === "string") parts.push(c.text);
    });
  });
  return parts.join(" ");
}

async function askGrok(key, messages) {
  // Primary: xAI Responses API (POST /v1/responses).
  const r = await withTimeout(15000, (signal) => fetch(XAI_BASE + "/responses", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: JSON.stringify({
      model: MODEL,
      instructions: SYSTEM_PROMPT,
      input: messages,
      max_output_tokens: 220,
      temperature: 0.7,
      store: false
    })
  }));
  if (r.ok) return extractResponseText(await r.json());

  // Fallback: OpenAI-compatible chat completions (POST /v1/chat/completions).
  if (r.status === 404 || r.status === 400 || r.status === 422) {
    const c = await withTimeout(15000, (signal) => fetch(XAI_BASE + "/chat/completions", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "system", content: SYSTEM_PROMPT }].concat(messages),
        max_tokens: 220,
        temperature: 0.7
      })
    }));
    if (c.ok) {
      const j = await c.json();
      return (j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || "";
    }
    throw new Error("chat " + c.status);
  }
  throw new Error("responses " + r.status);
}

async function speakAra(key, text) {
  // xAI TTS (POST /v1/tts) returns raw MP3 bytes by default.
  const r = await withTimeout(12000, (signal) => fetch(XAI_BASE + "/tts", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: JSON.stringify({ text, voice_id: VOICE, language: "en", speed: 0.9 })
  }));
  if (!r.ok) throw new Error("tts " + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length) throw new Error("tts empty");
  return buf.toString("base64");
}

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    return send(res, 200, { ok: true, service: "ara", ready: !!process.env.XAI_API_KEY });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return send(res, 405, { ok: false, text: FALLBACK_TEXT, source: "fallback" });
  }

  let body = {};
  try { body = await readBody(req); } catch (e) { body = {}; }
  const text = cleanText(body.text, 600);
  if (!text) return send(res, 200, { ok: false, text: "I didn't quite catch that.", source: "fallback" });

  const key = process.env.XAI_API_KEY;
  if (!key) {
    return send(res, 200, { ok: false, text: FALLBACK_TEXT, source: "fallback", reason: "no_key" });
  }

  const messages = [];
  const hour = Number(body.hour);
  if (Number.isFinite(hour) && hour >= 0 && hour < 24) {
    messages.push({ role: "system", content: "Narelle's local hour right now is " + Math.floor(hour) + ":00." });
  }
  (Array.isArray(body.history) ? body.history.slice(-6) : []).forEach((h) => {
    const t = cleanText(h && h.text, 400);
    if (!t) return;
    messages.push({ role: h.role === "ara" ? "assistant" : "user", content: t });
  });
  messages.push({ role: "user", content: text });

  let reply = "";
  try {
    reply = cleanText(await askGrok(key, messages), 700);
  } catch (e) {
    console.error("ara: grok failed", e && e.message);
  }
  if (!reply) return send(res, 200, { ok: false, text: FALLBACK_TEXT, source: "fallback", reason: "model_error" });

  const out = { ok: true, text: reply, source: "grok" };
  if (body.wantAudio !== false) {
    try {
      out.audio = await speakAra(key, reply);
      out.audioType = "audio/mpeg";
    } catch (e) {
      console.error("ara: tts failed", e && e.message);
    }
  }
  return send(res, 200, out);
};
