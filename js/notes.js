// Notes: written under a name of your choice and added to the owner's
// private Google Sheet through an Apps Script web app (see notes-sheet/).
// The web app only accepts notes; reading them needs the owner's Google login.
// Notes wait on the phone until delivery succeeds.

// The Apps Script web app URL (ends in /exec). Empty = notes stay on the phone.
const RECEIVER = '';
// (A URL saved under rp.notesUrl in this browser overrides it, for testing.)
const url = () => localStorage.getItem('rp.notesUrl') || RECEIVER;
export const connected = () => !!url();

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
  if (!url() || flushing) return flushing || Promise.resolve(0);
  flushing = (async () => {
    let sent = 0;
    for (const n of listNotes().filter(n => !n.sent).reverse()) {
      try {
        // text/plain keeps this a "simple" request without a CORS preflight,
        // which Apps Script web apps can't answer.
        const r = await fetch(url(), {
          method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ id: n.id, name: n.name, text: n.text, at: n.at }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.ok === false) { lastError = j.error || `HTTP ${r.status}`; break; }
        lastError = '';
      } catch { lastError = 'no connection'; break; } // offline or receiver down: try again later
      saveNotes(listNotes().map(x => x.id === n.id ? { ...x, sent: true } : x));
      sent++;
    }
    return sent;
  })().finally(() => { flushing = null; });
  return flushing;
}
