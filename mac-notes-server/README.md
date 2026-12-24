# Notes server for your Mac

A tiny server that runs on your Mac whenever you're logged in, and saves every note from the app as a file in **~/Documents/Imaginary friend notes**. Notes written while the Mac is off or asleep wait on the phone and are sent automatically the next time the app is opened and the Mac is reachable.

## Setup (once, about 10 minutes)
1. Install **Tailscale** from https://tailscale.com/download/mac (the standalone download) and sign in. It's free for personal use and gives your Mac a fixed public HTTPS address.
2. Allow Funnel for your account: the first time, the install script prints a link, open it and click **Enable**. Then run the script again.
3. Download this folder (`mac-notes-server`), open **Terminal**, and run:
   ```
   bash ~/Downloads/mac-notes-server/install.sh
   ```
4. The script prints a **server address** and a **password**. In the app, open 📝 Notes → Connection and paste both.

## Safety
- The address is public, but the server only accepts notes. It has no way to list or read them.
- Without the password it refuses every note. Limits: 5,000 characters per note, 30 notes per minute, 50 MB for the whole folder.
- Only the notes server is reachable from outside, through the Tailscale tunnel. No router ports are opened and nothing else on the Mac is exposed.
- Notes are saved as plain text. File names keep only letters, digits, spaces, - and _ from the writer's name, so a name can't point outside the notes folder.
- The password sits in `~/.imaginary-friend/token`. To change it, delete that file, run the install script again, and paste the new password into the app.

## Switch it off and on
- `bash ~/Downloads/mac-notes-server/install.sh --off` takes the public address down. Notes then wait on the phone.
- `bash ~/Downloads/mac-notes-server/install.sh --on` brings it back.

## Uninstall
`bash ~/Downloads/mac-notes-server/install.sh --uninstall`
