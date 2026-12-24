// Notes: written under a name of your choice and delivered to the notes
// server on the owner's Mac (see mac-notes-server/). Notes wait on the phone
// until delivery succeeds, so the Mac may be off when they are written.

const CONN_KEY = 'rp.notesConn';
export const getConn = () => { try { return JSON.parse(localStorage.getItem(CONN_KEY)) || { url: '', password: '' }; } catch { return { url: '', password: '' }; } };
export const setConn = (url, password) => localStorage.setItem(CONN_KEY, JSON.stringify({ url: url.trim().replace(/\/+$/, ''), password: password.trim() }));
export const connected = () => !!(getConn().url && getConn().password);

const KEY = 'rp.notes';
const NAME_KEY = 'rp.notesName';

export const getName = () => localStorage.getItem(NAME_KEY) || '';
export const setName = n => localStorage.setItem(NAME_KEY, n.trim().slice(0, 40));
export const listNotes = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const saveNotes = l => localStorage.setItem(KEY, JSON.stringify(l));

export function addNote(text) {
  const note = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: getName(), text: text.trim().slice(0, 5000), at: new Date().toISOString(), sent: false,
  };
  saveNotes([note, ...listNotes()]);
  return note;
}

let flushing = null;
export let lastError = '';
// Send every note that hasn't been delivered yet. Safe to call often: the
// server ignores a note id it has already saved.
export function flush() {
  const { url, password } = getConn();
  if (!url || !password || flushing) return flushing || Promise.resolve(0);
  flushing = (async () => {
    let sent = 0;
    for (const n of listNotes().filter(n => !n.sent).reverse()) {
      try {
        const r = await fetch(`${url}/notes`, {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${password}` },
          body: JSON.stringify({ id: n.id, name: n.name, text: n.text, at: n.at }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.ok === false) { lastError = j.error || `HTTP ${r.status}`; break; }
        lastError = '';
      } catch { lastError = 'Mac not reachable'; break; } // offline or Mac asleep: try again later
      saveNotes(listNotes().map(x => x.id === n.id ? { ...x, sent: true } : x));
      sent++;
    }
    return sent;
  })().finally(() => { flushing = null; });
  return flushing;
}
