/**
 * Imaginary friend: notes receiver.
 *
 * Lives inside a Google Sheet (Extensions → Apps Script). Every note sent
 * from the app becomes a new row in that sheet. Only people you share the
 * sheet with can open it; by default that's just you. The web app URL only
 * lets people ADD notes: it never returns, changes or deletes any.
 *
 * Setup: notes-sheet/README.md
 */

const MAX_NOTES_PER_HOUR = 120;   // spam protection, all writers together
const MAX_ROWS = 20000;           // stop accepting when the sheet is this full

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const id = String(data.id || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 40);
    // Leading = + - @ would make Sheets treat the text as a formula.
    const clean = s => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/^[=+\-@]/, "'$&");
    const name = clean(String(data.name || 'Anonymous').replace(/\s+/g, ' ').trim().slice(0, 40)) || 'Anonymous';
    const text = clean(String(data.text || '').trim().slice(0, 5000));
    const written = new Date(data.at || Date.now());
    if (!id || !text) return reply({ ok: false, error: 'missing id or text' });

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const sheet = getSheet();
      if (sheet.getLastRow() >= MAX_ROWS) return reply({ ok: false, error: 'notes sheet is full' });
      // Phone resent a note it already delivered? Just confirm it.
      if (sheet.getRange('E:E').createTextFinder(id).matchEntireCell(true).findNext()) return reply({ ok: true, duplicate: true });

      const cache = CacheService.getScriptCache();
      const hourKey = 'n' + Math.floor(Date.now() / 3600000);
      const count = Number(cache.get(hourKey) || 0);
      if (count >= MAX_NOTES_PER_HOUR) return reply({ ok: false, error: 'too many notes, try later' });
      cache.put(hourKey, String(count + 1), 3700);

      sheet.appendRow([isNaN(written) ? new Date() : written, name, text, new Date(), id]);
    } finally {
      lock.releaseLock();
    }
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: 'could not save note' });
  }
}

// Opening the URL in a browser only says it's running. It shows no notes.
function doGet() {
  return reply({ ok: true, app: 'Imaginary friend notes' });
}

function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Notes') || ss.insertSheet('Notes', 0);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Written', 'Name', 'Note', 'Received', 'Id']);
    sheet.setFrozenRows(1);
    sheet.getRange('A1:E1').setFontWeight('bold');
    sheet.setColumnWidth(3, 480);
    sheet.getRange('C:C').setWrap(true);
  }
  return sheet;
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
