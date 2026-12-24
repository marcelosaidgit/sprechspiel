# Notes sheet setup (about 5 minutes)

Notes from the app land as rows in a private Google Sheet. Only you can open it (Google login), and the app can only add notes, never read them.

1. Open https://sheets.new and name the sheet, e.g. **Imaginary friend notes**.
2. In the sheet: **Extensions → Apps Script**. Delete the sample code, paste all of `Code.gs`, click 💾 Save.
3. **Deploy → New deployment** → gear icon → **Web app**. Set *Execute as*: **Me**, *Who has access*: **Anyone**. Click **Deploy**.
4. **Authorize access** → choose your account → Google says the app isn't verified (you wrote it yourself): **Advanced → Go to … (unsafe) → Allow**.
5. Copy the **Web app URL** (ends in `/exec`) and put it in `js/notes.js` as `RECEIVER` (or send it to Claude).

"Anyone" only means anyone can *send* a note to the script. The sheet itself stays private.

To stop accepting notes: Deploy → Manage deployments → Archive.
