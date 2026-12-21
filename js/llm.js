// Model providers: Gemini (default, free key from Google AI Studio) and
// OpenRouter free models (automatic fallback when Gemini hits its limits).

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const OPENROUTER = 'https://openrouter.ai/api/v1';

export class ProviderError extends Error {
  constructor(msg, { status = 0, daily = false, auth = false } = {}) {
    super(msg); this.status = status; this.daily = daily; this.auth = auth;
  }
}

function version(name) {
  const m = name.match(/gemini-(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}

// Pick usable chat models from the live model list, so the app keeps
// working when Google renames or retires models.
export async function listGeminiModels(key) {
  const r = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
  if (!r.ok) throw await geminiError(r);
  const j = await r.json();
  const ok = (j.models || []).filter(m =>
    (m.supportedGenerationMethods || []).includes('generateContent') &&
    /gemini-[\d.]+-flash/.test(m.name) &&
    !/(image|tts|audio|live|embedding|thinking|computer|robotics|native)/.test(m.name));
  const id = m => m.name.replace(/^models\//, '');
  const rank = m => version(m.name) * 10 - (/preview|exp/.test(m.name) ? 1 : 0);
  ok.sort((a, b) => rank(b) - rank(a));
  const flash = ok.filter(m => !/lite/.test(m.name)).map(id);
  const lite = ok.filter(m => /lite/.test(m.name)).map(id);
  return { flash, lite, all: ok.map(id) };
}

export async function listOpenRouterFree() {
  const r = await fetch(`${OPENROUTER}/models`);
  if (!r.ok) throw new ProviderError(`OpenRouter model list failed (${r.status})`, { status: r.status });
  const j = await r.json();
  const pref = /(deepseek|llama-3\.3-70b|llama-4|qwen3|qwen-2\.5-72b|gemma-3-27b|mistral-small|gpt-oss|kimi|glm)/;
  return (j.data || [])
    .filter(m => m.id.endsWith(':free') && (m.context_length || 0) >= 16000 &&
      !(m.architecture && m.architecture.output_modalities && !m.architecture.output_modalities.includes('text')))
    .sort((a, b) => (pref.test(b.id) - pref.test(a.id)) || ((b.context_length || 0) - (a.context_length || 0)))
    .map(m => m.id);
}

async function geminiError(r) {
  let body = {};
  try { body = await r.json(); } catch {}
  const msg = body.error?.message || `HTTP ${r.status}`;
  const daily = r.status === 429 && /per ?day|PerDay|daily/i.test(JSON.stringify(body));
  return new ProviderError(`Gemini: ${msg}`, { status: r.status, daily, auth: r.status === 400 && /API key/i.test(msg) || r.status === 403 });
}

async function callGemini(key, model, system, history) {
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: history.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: { responseMimeType: 'application/json', temperature: 0.9 },
  };
  const r = await fetch(`${GEMINI}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw await geminiError(r);
  const j = await r.json();
  const parts = j.candidates?.[0]?.content?.parts || [];
  const text = parts.filter(p => !p.thought).map(p => p.text || '').join('');
  if (!text) throw new ProviderError(`Gemini returned no text (${j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || 'unknown'})`);
  return text;
}

async function callOpenRouter(key, model, system, history) {
  const r = await fetch(`${OPENROUTER}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
      'HTTP-Referer': location.origin,
      'X-Title': 'Imaginary friend',
    },
    body: JSON.stringify({ model, temperature: 0.9, messages: [{ role: 'system', content: system }, ...history] }),
  });
  let j = {};
  try { j = await r.json(); } catch {}
  if (!r.ok || j.error) {
    const status = r.ok ? (j.error?.code || 500) : r.status;
    const msg = j.error?.message || `HTTP ${status}`;
    throw new ProviderError(`OpenRouter (${model}): ${msg}`, {
      status, daily: status === 429 && /per.day|daily|free-models-per-day/i.test(msg), auth: status === 401,
    });
  }
  const text = j.choices?.[0]?.message?.content;
  if (!text) throw new ProviderError(`OpenRouter (${model}) returned no text`);
  return text;
}

// Next midnight in US Pacific time, when Gemini's daily quota resets.
function nextPacificMidnight() {
  const now = new Date();
  const pt = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const diff = now - pt;
  pt.setHours(24, 0, 0, 0);
  return pt.getTime() + diff;
}

// Try each candidate in order. A model that reports its daily quota is used
// up is skipped until it resets; anything else falls through to the next.
export async function complete({ settings, state, system, history, onStatus }) {
  const now = Date.now();
  const blocked = state.blocked || (state.blocked = {});
  const chain = [];
  if (settings.geminiKey) {
    const g = state.geminiModels || { flash: [], lite: [] };
    // Main pick, then Flash-Lite, then older Flash models: when one model is
    // overloaded the others often still answer. Aliases cover a failed list.
    const pick = [settings.geminiModel || g.flash[0], g.lite[0], ...g.flash.slice(1, 3), ...g.lite.slice(1, 2)].filter(Boolean);
    if (!pick.length) pick.push('gemini-flash-latest', 'gemini-flash-lite-latest');
    [...new Set(pick)].forEach(m => chain.push({ p: 'gemini', m }));
  }
  if (settings.openrouterKey) {
    const list = settings.openrouterModel ? [settings.openrouterModel] : (state.orModels || []).slice(0, 4);
    list.forEach(m => chain.push({ p: 'openrouter', m }));
  }
  if (!chain.length) throw new ProviderError('No API key set. Open Settings and paste a Gemini or OpenRouter key.');

  const errors = [];
  let overloaded = 0;
  for (const c of chain) {
    const tag = `${c.p}:${c.m}`;
    if (blocked[tag] && blocked[tag] > now) { errors.push(`${tag} daily limit reached`); continue; }
    onStatus?.(c);
    try {
      const fn = c.p === 'gemini' ? callGemini : callOpenRouter;
      const key = c.p === 'gemini' ? settings.geminiKey : settings.openrouterKey;
      const hist = c.p === 'openrouter' ? history.slice(-30) : history;
      let text;
      try { text = await fn(key, c.m, system, hist); }
      catch (e) {
        // Overloaded / temporary server error: one quick retry on the same model.
        if (!isBusy(e)) throw e;
        onStatus?.({ ...c, retry: true });
        await new Promise(r => setTimeout(r, 2000));
        text = await fn(key, c.m, system, hist);
      }
      return { text, provider: c.p, model: c.m };
    } catch (e) {
      errors.push(e.message);
      if (isBusy(e)) overloaded++;
      if (e.daily) blocked[tag] = c.p === 'gemini' ? nextPacificMidnight() : now + 6 * 3600e3;
      if (e.auth && c.p === 'gemini') { chain.splice(0, chain.length, ...chain.filter(x => x.p !== 'gemini')); }
    }
  }
  const tip = overloaded && !settings.openrouterKey
    ? 'The AI servers are busy right now. Try again in a minute, or add a free OpenRouter key in Settings as a backup.\n\n'
    : overloaded ? 'All AI models are busy right now. Try again in a minute.\n\n' : '';
  throw new ProviderError(tip + errors.join('\n'));
}

const isBusy = e => [500, 502, 503, 504, 529].includes(e.status) ||
  (e.status === 429 && !e.daily) || /overload|high demand|unavailable|try again later/i.test(e.message);

// Lenient JSON extraction: models sometimes wrap JSON in fences or prose.
export function parseReply(text) {
  const tryParse = s => { try { return JSON.parse(s); } catch { return null; } };
  let obj = tryParse(text.trim());
  if (!obj) {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced) obj = tryParse(fenced[1]);
  }
  if (!obj) {
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a >= 0 && b > a) obj = tryParse(text.slice(a, b + 1));
  }
  if (!obj || !Array.isArray(obj.segments)) {
    const plain = text.replace(/```(?:json)?/g, '').trim();
    return { mode: null, segments: [{ kind: 'plain', text: plain }], annotations: [], clarifications: 0, profile_update: null, fallback: true };
  }
  obj.annotations = Array.isArray(obj.annotations) ? obj.annotations.filter(a => a && typeof a.quote === 'string' && a.quote.trim()) : [];
  obj.segments = obj.segments.filter(s => s && typeof s.text === 'string');
  obj.clarifications = Number(obj.clarifications) || 0;
  return obj;
}
