import { buildSystemPrompt, LEVELS } from './prompt.js';
import { complete, parseReply, listGeminiModels, listOpenRouterFree } from './llm.js';
import * as notes from './notes.js';
const { getName, setName, listNotes, addNote, flush } = notes;

const VERSION = '0.3.1';
const $ = id => document.getElementById(id);

const TYPES = {
  error: 'Mistake', missing_word: 'Missing word', hint: 'Hint', vocab: 'Vocabulary',
  idiom: 'Idiom', slang: 'Slang', register: 'Register', culture: 'Culture',
};
const LOOKUP_TYPES = new Set(['vocab', 'idiom', 'slang', 'register', 'culture']);

// ---------- storage ----------
const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k)) }; } catch { return { ...d }; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

const settings = load('rp.settings', {
  geminiKey: '', openrouterKey: '', geminiModel: '', openrouterModel: '',
  explainLang: 'English', etymology: true, markAll: false, replyHelp: true, tapCounts: true,
  show: Object.fromEntries(Object.keys(TYPES).map(t => [t, true])),
});
const profile = load('rp.profile', { level: null, counter: 0, deficiencies: {}, rounds: 0, log: [] });
const runtime = load('rp.runtime', { geminiModels: null, orModels: null, blocked: {} });
const freshGame = () => ({ mode: 'idle', messages: [], playerWords: 0, simWords: 0, clarifications: 0, tapped: [] });
let game = load('rp.game', freshGame());
let busy = false;

const persist = () => { save('rp.settings', settings); save('rp.profile', profile); save('rp.runtime', runtime); save('rp.game', game); };

// ---------- helpers ----------
const words = s => (s.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const uid = () => Math.random().toString(36).slice(2, 10);

// Mark annotation quotes inside a text and return a fragment of text and spans.
function annotate(text, anns, msgId) {
  const frag = document.createDocumentFragment();
  const ranges = [];
  for (const a of anns) {
    if (!settings.show[a.type]) continue;
    let i = text.indexOf(a.quote);
    if (i < 0) i = text.toLowerCase().indexOf(a.quote.toLowerCase());
    if (i < 0) continue;
    const r = { s: i, e: i + a.quote.length, a };
    if (ranges.some(x => r.s < x.e && x.s < r.e)) continue;
    ranges.push(r);
  }
  ranges.sort((x, y) => x.s - y.s);
  let pos = 0;
  for (const r of ranges) {
    if (r.s > pos) frag.append(text.slice(pos, r.s));
    const span = el('span', `ann ${r.a.type in TYPES ? r.a.type : 'hint'}`, text.slice(r.s, r.e));
    span.tabIndex = 0; span.setAttribute('role', 'button');
    const key = `${msgId}:${r.a.quote}`;
    if (game.tapped.includes(key)) span.classList.add('seen');
    span.addEventListener('click', () => openSheet(r.a, key, span));
    span.addEventListener('keydown', e => { if (e.key === 'Enter') openSheet(r.a, key, span); });
    frag.append(span);
    pos = r.e;
  }
  if (pos < text.length) frag.append(text.slice(pos));
  return frag;
}

// ---------- rendering ----------
const chat = $('chat');

function render() {
  chat.replaceChildren();
  if (!game.messages.length) chat.append(welcome());
  game.messages.forEach((m, i) => chat.append(renderMessage(m, i)));
  if (busy) { const t = el('div', 'bubble in typing'); t.append(el('span'), el('span'), el('span')); chat.append(t); }
  renderStatus();
  chat.scrollTop = chat.scrollHeight;
}

const time = t => t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
function stamp(m, own) {
  const st = el('span', 'stamp', time(m.at));
  if (own) st.append(el('span', 'ticks', '✓✓'));
  return st;
}

function renderMessage(m, idx) {
  if (m.role === 'user') {
    const next = game.messages[idx + 1];
    const anns = next?.reply?.annotations?.filter(a => a.on === 'player') || [];
    const d = el('div', 'bubble out');
    const t = el('span', 'txt'); t.append(annotate(m.text, anns, m.id));
    d.append(t, stamp(m, true));
    return d;
  }
  if (m.role === 'error') {
    const box = el('div', 'sys error', m.text);
    const b = el('button', 'btn', 'Try again');
    b.onclick = retry;
    box.append(el('br'), b);
    return box;
  }
  const wrap = document.createDocumentFragment();
  const r = m.reply;
  const anns = (r.annotations || []).filter(a => a.on !== 'player');
  let prevSpeaker = null;
  r.segments.forEach((s, i) => {
    const kind = ['narration', 'dialogue', 'hint', 'ooc', 'plain'].includes(s.kind) ? s.kind : 'ooc';
    let node;
    if (kind === 'narration') {
      node = el('div', 'sys narration');
      node.append(annotate(s.text, anns, m.id));
    } else if (kind === 'hint') {
      node = el('div', 'sys hint', s.text);
    } else {
      node = el('div', `bubble in ${kind}`);
      const name = kind === 'dialogue' ? (s.speaker || '') : 'Imaginary friend';
      if (name && name !== prevSpeaker) {
        const n = el('span', 'speaker', `${name}${kind === 'dialogue' && s.emoji ? ' ' + s.emoji : ''}`);
        n.style.color = speakerColor(name);
        node.append(n);
      }
      prevSpeaker = name;
      const t = el('span', 'txt'); t.append(annotate(s.text, anns, m.id));
      if (kind !== 'dialogue' && s.emoji) t.append(' ' + s.emoji);
      node.append(t, stamp(m, false));
    }
    if (kind === 'narration' || kind === 'hint') prevSpeaker = null;
    wrap.append(node);
  });
  if (m.profileText) {
    const card = el('div', 'bubble in profile-card');
    card.append(el('span', 'speaker', 'Profile updated'), el('pre', null, m.profileText));
    const b = el('button', 'btn', 'Copy profile');
    b.onclick = () => copy(m.profileText, b);
    card.append(b);
    wrap.append(card);
  }
  if (r.fallback) wrap.append(el('div', 'sys small', 'Shown as plain text: the model did not return the structured format.'));
  return wrap;
}

// Stable colour per character name, like group-chat sender names.
const NAME_COLORS = ['#1f7aec', '#d9480f', '#2b8a3e', '#ae3ec9', '#e8590c', '#0b7285', '#c2255c', '#5c7cfa'];
function speakerColor(name) {
  if (name === 'Imaginary friend') return '#008069';
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return NAME_COLORS[h % NAME_COLORS.length];
}

function welcome() {
  const w = el('div', 'welcome');
  const hasKey = settings.geminiKey || settings.openrouterKey;
  w.innerHTML = `<h2>Willkommen!</h2>
    <p>Practise real German conversations in roleplay. Mistakes and tricky words get underlined: tap them for details.</p>
    <ol>
      <li>${hasKey ? '✅ AI key saved.' : 'Open <b>Settings</b> (⋮ top right) and paste a free <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Gemini key</a> (optionally also an <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">OpenRouter key</a> as backup).'}</li>
      <li>Choose how much German you understand (you can change it later):
        <select id="welcomeLevel" style="margin-top:.3rem;display:block"></select></li>
      <li>Tap <b>NEW GAME</b>.</li>
    </ol>
    <p class="small muted">Commands: NEW GAME · START · PAUSE · END. You can also type them.</p>`;
  const sel = w.querySelector('#welcomeLevel');
  fillLevels(sel);
  sel.onchange = () => { profile.level = sel.value || null; profile.counter = 0; persist(); };
  if (!hasKey) {
    const b = el('button', 'btn', 'Open settings');
    b.onclick = openSettings;
    w.append(b);
  }
  return w;
}

function fillLevels(sel) {
  sel.replaceChildren(new Option('Not sure: estimate from my first round', ''), ...LEVELS.map(l => new Option(l, l)));
  sel.value = profile.level || '';
}

function renderStatus() {
  const label = { idle: 'tap NEW GAME to start', setup: 'setting up a game', play: 'in a roleplay', paused: 'paused', ended: 'round over' }[game.mode] || game.mode;
  const total = game.playerWords + game.simWords;
  const words = ['play', 'paused', 'ended'].includes(game.mode) && total ? ` · ${total} words` : '';
  $('subtitle').textContent = busy ? 'typing…' : label + words;
  $('subtitle').classList.toggle('typing-sub', busy);
  const chips = $('chips');
  chips.replaceChildren();
  const map = { idle: ['NEW GAME'], ended: ['NEW GAME'], setup: ['START'], play: ['PAUSE', 'END'], paused: ['START', 'END'] };
  (map[game.mode] || []).forEach((c, i) => {
    const b = el('button', `chip${i === 0 ? ' primary' : ''}`, c);
    b.type = 'button';
    b.disabled = busy;
    b.onclick = () => send(c);
    chips.append(b);
  });
  $('sendBtn').disabled = busy;
}

// ---------- annotation sheet ----------
function openSheet(a, key, span) {
  $('sheetType').textContent = TYPES[a.type] || a.type;
  $('sheetType').style.color = `var(--${a.type === 'missing_word' ? 'missing' : a.type})`;
  $('sheetQuote').textContent = a.quote;
  $('sheetCorrection').textContent = a.correction ? `→ ${a.correction}` : '';
  $('sheetNote').textContent = a.note || '';
  $('sheetEty').textContent = settings.etymology && a.etymology ? a.etymology : '';
  $('sheet').hidden = false; $('sheetBackdrop').hidden = false;
  if (!game.tapped.includes(key)) {
    game.tapped.push(key);
    span.classList.add('seen');
    // A tap on word help in the simulator's text is a request for meaning.
    if (settings.tapCounts && a.on !== 'player' && LOOKUP_TYPES.has(a.type) && ['play', 'paused'].includes(game.mode)) game.clarifications++;
    persist();
  }
}
const closeSheet = () => { $('sheet').hidden = true; $('sheetBackdrop').hidden = true; };
$('sheetBackdrop').onclick = closeSheet;
$('sheet').onclick = closeSheet;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

// ---------- conversation ----------
function historyForModel() {
  return game.messages.filter(m => m.role !== 'error').map(m => m.role === 'user'
    ? { role: 'user', content: m.text }
    : { role: 'assistant', content: JSON.stringify({ mode: m.reply.mode, segments: m.reply.segments }) });
}

async function send(text) {
  text = text.trim();
  if (!text || busy) return;
  const cmd = text.toUpperCase().replace(/[.!]$/, '');
  if (cmd === 'NEW GAME' && game.mode !== 'idle' && game.mode !== 'ended' && game.messages.length) {
    if (!confirm('Discard the current round and start a new game? (Use END first to get feedback.)')) return;
  }
  if (cmd === 'NEW GAME') game = freshGame();
  // Clear old error bubbles before a new attempt.
  game.messages = game.messages.filter(m => m.role !== 'error');
  const inGame = game.mode === 'play' && !['PAUSE', 'END'].includes(cmd);
  game.messages.push({ id: uid(), role: 'user', text, counted: inGame, at: Date.now() });
  if (inGame) game.playerWords += words(text);
  persist();
  await ask();
}

async function retry() {
  game.messages = game.messages.filter(m => m.role !== 'error');
  await ask();
}

async function ask() {
  busy = true; render();
  try {
    const system = buildSystemPrompt({ profile, settings, round: { words: game.playerWords + game.simWords } });
    await ensureModelLists();
    const res = await complete({
      settings, state: runtime, system, history: historyForModel(),
      onStatus: c => { $('modelLine').textContent = c.retry ? `${c.m} busy, retrying…` : `asking ${c.m}…`; },
    });
    const reply = parseReply(res.text);
    const prevMode = game.mode;
    if (reply.mode) game.mode = reply.mode;
    else if (prevMode === 'idle') game.mode = 'setup';
    const msg = { id: uid(), role: 'assistant', reply, provider: res.provider, model: res.model, at: Date.now() };
    if (game.mode === 'play' || (prevMode === 'play' && game.mode !== 'ended')) {
      game.simWords += reply.segments.filter(s => s.kind === 'dialogue' || s.kind === 'narration').reduce((n, s) => n + words(s.text), 0);
    }
    if (['play', 'paused'].includes(prevMode)) game.clarifications += reply.clarifications || 0;
    if (game.mode === 'ended') msg.profileText = finishRound(reply.profile_update);
    game.messages.push(msg);
    $('modelLine').textContent = `${res.provider === 'gemini' ? 'Gemini' : 'OpenRouter'} · ${res.model}`;
  } catch (e) {
    game.messages.push({ id: uid(), role: 'error', text: `Couldn't get a reply.\n${e.message}` });
    $('modelLine').textContent = '';
  } finally {
    busy = false;
    persist();
    render();
  }
}

// Comprehension-level update is computed here, not by the model, so it
// follows the rule exactly: requests per 100 simulator words, target 0.3-1.0.
function finishRound(update) {
  const rate = game.simWords ? (game.clarifications / game.simWords) * 100 : 0;
  let step = 0;
  if (game.simWords > 0) step = rate < 0.3 ? 1 : rate > 1.0 ? -1 : 0;
  if (update?.deficiencies && typeof update.deficiencies === 'object') {
    const clean = {};
    for (const [lvl, list] of Object.entries(update.deficiencies)) {
      if (Array.isArray(list) && list.length) clean[lvl] = list.map(String);
    }
    profile.deficiencies = clean;
  }
  let levelNote = '';
  if (!profile.level && update?.comprehension_level && LEVELS.includes(update.comprehension_level)) {
    profile.level = update.comprehension_level; profile.counter = 0;
    levelNote = ` · starting level estimated: ${profile.level}`;
  } else if (profile.level) {
    profile.counter += step;
    const i = LEVELS.indexOf(profile.level);
    if (profile.counter >= 3) { profile.level = LEVELS[Math.min(i + 1, LEVELS.length - 1)]; profile.counter = 0; levelNote = ' (raised)'; }
    if (profile.counter <= -3) { profile.level = LEVELS[Math.max(i - 1, 0)]; profile.counter = 0; levelNote = ' (lowered)'; }
  }
  profile.rounds++;
  profile.log = [...(profile.log || []), {
    at: new Date().toISOString(), words: game.playerWords + game.simWords, simWords: game.simWords,
    clarifications: game.clarifications, rate: +rate.toFixed(2), step, summary: update?.summary || '',
  }].slice(-50);
  persist();
  const stats = `Round: ${game.playerWords + game.simWords} words · ${game.clarifications} clarifications / ${game.simWords} simulator words = ${rate.toFixed(2)} per 100${levelNote.startsWith(' ·') ? '' : ` → ${step > 0 ? 'too easy (+1)' : step < 0 ? 'too hard (−1)' : 'on target (0)'}`}${levelNote}`;
  // (When the level was only just estimated, the counter starts at 0.)
  return `${stats}\n\n${profileText()}`;
}

function profileText() {
  const lines = ['PLAYER PROFILE', `Comprehension level: ${profile.level || 'not set'}`,
    `Easy/hard counter: ${profile.counter > 0 ? '+' : ''}${profile.counter}`, 'Deficiencies:'];
  const d = Object.entries(profile.deficiencies || {});
  if (!d.length) lines.push('  (none recorded)');
  d.forEach(([lvl, a]) => lines.push(`  ${lvl}: ${a.join(', ')}`));
  return lines.join('\n');
}

function parseProfile(txt) {
  if (!/PLAYER PROFILE/i.test(txt)) throw new Error('No "PLAYER PROFILE" block found.');
  const lvl = txt.match(/Comprehension level:\s*([A-C][12]\.[12])/i);
  const ctr = txt.match(/Easy\/hard counter:\s*([+-−]?\d+)/i);
  const defs = {};
  const block = txt.split(/Deficiencies:/i)[1] || '';
  for (const line of block.split('\n')) {
    const m = line.match(/^\s*([^:]{1,30}):\s*(.+)$/);
    if (m && !/none recorded/i.test(m[2])) defs[m[1].trim()] = m[2].split(',').map(s => s.trim()).filter(Boolean);
  }
  return { level: lvl ? lvl[1].toUpperCase() : null, counter: ctr ? parseInt(ctr[1].replace('−', '-'), 10) : 0, deficiencies: defs };
}

async function ensureModelLists() {
  const stale = t => !t || Date.now() - t > 24 * 3600e3;
  const jobs = [];
  if (settings.geminiKey && (stale(runtime.geminiAt) || !runtime.geminiModels?.flash?.length)) {
    jobs.push(listGeminiModels(settings.geminiKey).then(m => { runtime.geminiModels = m; runtime.geminiAt = Date.now(); }).catch(() => {}));
  }
  if (settings.openrouterKey && (stale(runtime.orAt) || !runtime.orModels?.length)) {
    jobs.push(listOpenRouterFree().then(m => { runtime.orModels = m; runtime.orAt = Date.now(); }).catch(() => {}));
  }
  await Promise.all(jobs);
  persist();
}

// ---------- composer ----------
const input = $('input');
const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 136) + 'px'; };
input.addEventListener('input', grow);
input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); $('form').requestSubmit(); }
});
$('form').addEventListener('submit', e => {
  e.preventDefault();
  const t = input.value;
  if (!t.trim() || busy) return;
  input.value = ''; grow();
  send(t);
});

// ---------- settings ----------
function openSettings() {
  $('geminiKey').value = settings.geminiKey;
  $('openrouterKey').value = settings.openrouterKey;
  $('explainLang').value = settings.explainLang;
  for (const k of ['replyHelp', 'etymology', 'markAll', 'tapCounts']) $(k).checked = settings[k];
  const tg = $('typeToggles');
  tg.replaceChildren(...Object.entries(TYPES).map(([t, label]) => {
    const l = el('label', 'check'); const c = el('input'); c.type = 'checkbox'; c.checked = settings.show[t];
    c.onchange = () => { settings.show[t] = c.checked; persist(); render(); };
    const sw = el('span', null, label); sw.style.borderBottom = `2px solid var(--${t === 'missing_word' ? 'missing' : t})`;
    l.append(c, sw); return l;
  }));
  fillModelSelects();
  fillLevels($('levelSelect'));
  $('profileText').textContent = profileText();
  $('version').textContent = VERSION;
  $('settings').showModal();
}

function fillModelSelects() {
  const g = $('geminiModel'), o = $('openrouterModel');
  g.replaceChildren(new Option('Automatic (newest Flash, then Flash-Lite)', ''), ...(runtime.geminiModels?.all || []).map(m => new Option(m, m)));
  o.replaceChildren(new Option('Automatic (best free models)', ''), ...(runtime.orModels || []).map(m => new Option(m, m)));
  g.value = settings.geminiModel; o.value = settings.openrouterModel;
}

$('settingsBtn').onclick = openSettings;
for (const k of ['geminiKey', 'openrouterKey']) $(k).onchange = () => { settings[k] = $(k).value.trim(); runtime.geminiAt = runtime.orAt = 0; persist(); };
$('explainLang').onchange = () => { settings.explainLang = $('explainLang').value; persist(); };
for (const k of ['replyHelp', 'etymology', 'markAll', 'tapCounts']) $(k).onchange = () => { settings[k] = $(k).checked; persist(); render(); };
$('geminiModel').onchange = () => { settings.geminiModel = $('geminiModel').value; persist(); };
$('openrouterModel').onchange = () => { settings.openrouterModel = $('openrouterModel').value; persist(); };
$('levelSelect').onchange = () => { profile.level = $('levelSelect').value || null; profile.counter = 0; persist(); $('profileText').textContent = profileText(); render(); };
$('settings').addEventListener('close', () => render());

$('checkKeys').onclick = async () => {
  settings.geminiKey = $('geminiKey').value.trim();
  settings.openrouterKey = $('openrouterKey').value.trim();
  runtime.blocked = {};
  persist();
  const out = $('keyStatus');
  const lines = [];
  out.textContent = 'Checking…';
  if (settings.geminiKey) {
    try {
      const m = await listGeminiModels(settings.geminiKey);
      runtime.geminiModels = m; runtime.geminiAt = Date.now();
      lines.push(`✅ Gemini key works. Using ${m.flash[0] || m.all[0] || '?'}${m.lite[0] ? `, then ${m.lite[0]}` : ''}.`);
    } catch (e) { lines.push(`❌ ${e.message}`); }
  } else lines.push('– No Gemini key.');
  if (settings.openrouterKey) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${settings.openrouterKey}` } });
      if (!r.ok) throw new Error(`OpenRouter key rejected (${r.status})`);
      const m = await listOpenRouterFree();
      runtime.orModels = m; runtime.orAt = Date.now();
      lines.push(`✅ OpenRouter key works. ${m.length} free models; first: ${m.slice(0, 3).join(', ')}.`);
    } catch (e) { lines.push(`❌ ${e.message}`); }
  } else lines.push('– No OpenRouter key (optional backup).');
  out.textContent = lines.join('\n');
  persist(); fillModelSelects(); render();
};

async function copy(text, btn) {
  try { await navigator.clipboard.writeText(text); const o = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => btn.textContent = o, 1200); }
  catch { prompt('Copy:', text); }
}
$('copyProfile').onclick = e => copy(profileText(), e.target);
$('downloadProfile').onclick = () => {
  const a = el('a'); a.href = URL.createObjectURL(new Blob([profileText() + '\n'], { type: 'text/plain' }));
  a.download = 'german-player-profile.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('importProfileBtn').onclick = () => { $('importBox').hidden = !$('importBox').hidden; };
$('importFile').onchange = async e => { const f = e.target.files[0]; if (f) $('importText').value = await f.text(); };
$('importApply').onclick = () => {
  try {
    Object.assign(profile, parseProfile($('importText').value));
    persist(); $('profileText').textContent = profileText(); fillLevels($('levelSelect')); $('importBox').hidden = true; render();
  } catch (e) { alert(e.message); }
};
$('resetProfile').onclick = () => {
  if (!confirm('Reset the player profile? Export it first if you want to keep it.')) return;
  Object.assign(profile, { level: null, counter: 0, deficiencies: {}, rounds: 0, log: [] });
  persist(); $('profileText').textContent = profileText(); fillLevels($('levelSelect')); render();
};
$('clearRound').onclick = () => {
  if (!confirm('Discard the current round without feedback?')) return;
  game = freshGame(); persist(); $('settings').close(); render();
};

// ---------- install / offline ----------
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('installBtn').hidden = false; });
$('installBtn').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('installBtn').hidden = true; };
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) $('installSection').hidden = true;
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- notes ----------
function renderNotes() {
  const name = getName();
  $('notesName').value = name;
  $('writeSection').hidden = !name;
  const list = listNotes();
  $('noteList').replaceChildren(...(list.length ? list.map(n => {
    const d = el('div', 'note', n.text);
    const meta = el('div', 'note-meta');
    meta.append(el('span', null, `${n.name} · ${new Date(n.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`),
      el('span', n.sent ? 'ok' : null, n.sent ? '✓✓ delivered' : '🕓 waiting to send'));
    d.append(meta);
    return d;
  }) : [el('p', 'small muted', 'No notes yet.')]));
  $('notesDot').hidden = !list.some(n => !n.sent);
  const waiting = list.some(n => !n.sent);
  $('noteStatus').textContent = !notes.connected() ? 'Saved on this phone. Connect your Mac below to deliver notes.'
    : waiting && notes.lastError ? `Waiting: ${notes.lastError}. Retrying automatically.` : '';
  $('connState').textContent = notes.connected() ? (notes.lastError ? '· ⚠︎ ' + notes.lastError : '· connected') : '· not set up';
}
async function flushNotes() { if (await flush()) renderNotes(); else $('notesDot').hidden = !listNotes().some(n => !n.sent); }
$('connSave').onclick = async () => {
  notes.setConn($('connUrl').value, $('connPass').value);
  $('connState').textContent = '· testing…';
  try {
    const r = await fetch(notes.getConn().url + '/');
    if (!r.ok) throw new Error();
    $('connState').textContent = '· server found';
  } catch { $('connState').textContent = '· ⚠︎ Mac not reachable'; return; }
  await flush(); renderNotes();
};
$('notesBtn').onclick = () => { const c = notes.getConn(); $('connUrl').value = c.url; $('connPass').value = c.password; $('connBox').open = !notes.connected(); renderNotes(); $('notes').showModal(); if (!getName()) $('notesName').focus(); flushNotes(); };
$('saveName').onclick = () => { const v = $('notesName').value.trim(); if (!v) return $('notesName').focus(); setName(v); renderNotes(); $('noteText').focus(); };
$('notesName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('saveName').click(); } });
$('sendNote').onclick = async () => {
  const t = $('noteText').value.trim();
  if (!t) return $('noteText').focus();
  addNote(t); $('noteText').value = ''; renderNotes();
  if (notes.connected()) $('noteStatus').textContent = 'Sending…';
  await flush(); renderNotes();
};
window.addEventListener('online', flushNotes);
document.addEventListener('visibilitychange', () => { if (!document.hidden) flushNotes(); });
// While the app is open, keep retrying notes that are still waiting.
setInterval(() => { if (listNotes().some(n => !n.sent)) flushNotes(); }, 60e3);
flushNotes();

// Testing hook (no effect on normal use).
window.__rp = { parseProfile, profileText, finishRound, get game() { return game; }, profile, settings };

render();
