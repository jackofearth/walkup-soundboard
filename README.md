# Walk-ups soundboard

Offline-capable phone app (PWA) for walk-up songs. Tap a pad, the clip plays instantly. Works with no signal once opened once.

## Adding or changing players

1. Put full songs in one folder. The file name is the player:
   - `Dean.mp3` → player "Dean", clip starts at 0:00
   - `Dean @1:05.mp3` → clip starts at 1:05 (`@45` means 45 seconds)
   - `3 Mark.mp3` → a leading number (not 0) sets the default batting order; everyone else is A–Z
2. Run `node tools/build.mjs "<that folder>"` (needs `ffmpeg`: `brew install ffmpeg`). Clips default to 30 seconds with a 1.5 second fade; use `--len 20` for shorter.
3. Commit `clips/` and `clips.json`, push. GitHub Pages updates in a minute or two.
4. On the DJ's phone: open the app **twice** (the first open fetches the update in the background, the second shows it). Check the header says "All N ready · offline OK".

Renaming a file changes the player's id, so a renamed player drops out of saved lineups and shows on the Bench. Add them back with one tap.

## Using it

- **Game**: tap a pad to play. The next batter is outlined. STOP is instant, Fade out takes 1.5 seconds. Tapping another pad cuts the current song.
- **Order**: up/down arrows, remove to bench, add from bench. Changes save automatically on that phone. "Save as new…" copies a lineup, "Reset to default" restores everyone in standard order.
- **Share code**: copy a lineup on your phone, paste it into "Import code" on the DJ's phone.
- **Music**: Spotify playlist for between innings. Needs signal and a Spotify login. Walk-ups pause it automatically. "Open in Spotify app" is the fallback.

## First-time setup on the DJ's phone

Open the site, then iPhone: Share → Add to Home Screen. Android: menu → Install app. Open it from the home screen, wait for "All N ready", tap **Tap to start**, turn the ringer/silent switch off and volume up.

## Tweaks

- Spotify playlist: change `SPOTIFY_ID` at the top of `app.js` and the link in `index.html`.
- If a service-worker change is needed, bump `SHELL`/`CLIPS` in `sw.js`.
