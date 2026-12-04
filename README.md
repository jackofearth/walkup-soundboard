# Walk-ups soundboard

Offline-capable phone app (PWA) for walk-up songs. Tap a pad, the clip plays instantly. Works with no signal once opened once.

## Adding or changing players

1. Put full songs in one folder. The file name is the player:
   - `Dean.mp3` → player "Dean", clip starts at 0:00
   - `Dean @1:05.mp3` → clip starts at 1:05 (`@45` means 45 seconds)
   - `3 Mark.mp3` → a leading number (not 0) sets the default batting order; everyone else is A–Z
2. Run `bash publish.sh` from this folder (it reads songs from `~/Downloads/walkup songs`; give it another folder as an argument if you move them). It trims the songs (needs `ffmpeg`: `brew install ffmpeg`), commits and pushes in one go. The first run links the folder to GitHub itself, so no cloning is ever needed. Clips default to 30 seconds with a 1.5 second fade (`node tools/build.mjs "<folder>" --len 20` for shorter).
3. GitHub Pages updates in a minute or two.
4. On the DJ's phone: open the app **twice** (the first open fetches the update in the background, the second shows it). Check the header says "All N ready · offline OK".

Renaming a file changes the player's id, so a renamed player drops out of saved lineups and shows on the Bench. Add them back with one tap.

## Using it

- **Game**: tap a pad to play. The next batter is outlined. STOP is instant, Fade out takes 1.5 seconds. Tapping another pad cuts the current song.
- **Order**: drag the handle on the left of a player to reorder (or focus it and use the arrow keys), remove to bench, add from bench, pencil icon to rename a card (display name only, saved on that device, travels in the share code). Songs named "EXTRA …" are spares and start on the bench. Changes save automatically on that phone. "Save as new…" copies a lineup, "Reset to default" restores everyone in standard order.
- **Share code**: copy a lineup on your phone, paste it into "Import code" on the DJ's phone.
- **Music**: one big button that opens the playlist in the Spotify app. Start it there and come back; a walk-up cuts in over it.

## First-time setup on the DJ's phone

Open the site, then iPhone: Share → Add to Home Screen. Android: menu → Install app. Open it from the home screen, wait for "All N ready", tap **Tap to start**, turn the volume up.

## Game-day setup

On the iPad/phone: Airplane mode on, Auto-Lock set to Never, volume up, plugged in. Open the app, wait for "All N ready", tap **Tap to start**. If a red "Audio paused" bar ever appears (after a call, lock or app switch), tap it to turn the sound back on. Spotify needs a data connection unless the playlist is downloaded for offline use (Premium).

## Tweaks

- Spotify playlist: change the link on the big button in `index.html`.
- If a service-worker change is needed, bump `SHELL`/`CLIPS` in `sw.js`.
