# 🏏 Cricket Scorer

A simple, mobile-friendly cricket scoring app with **live sync** across devices.
Runs entirely on Cloudflare (Workers + Durable Objects), free-tier friendly. No build step.

## Features
- Match setup: team names, player lists (batting order), overs, players per side, toss notes
- Ball-by-ball scoring pad: 0–6, wides, no-balls, byes, leg byes, wickets (bowled, caught, LBW, run out, stumped, hit wicket, retired)
- Automatic strike rotation, end-of-over swap, prompts for new batter / next bowler
- Live summary: score, overs, current & required run rate, target, projected score, partnership, current over
- Full scorecard: batting (R, B, 4s, 6s, SR, dismissal), extras breakdown, fall of wickets, bowling (O-M-R-W, economy, dots, wides, no-balls)
- Ball-by-ball over history for each innings
- Undo last ball, swap ends, change bowler, end innings, automatic result
- **Edit any ball**: in *Ball by ball*, the scorer taps any delivery to change runs, extras, wicket, batter or bowler — or delete it. All stats, overs, target and result recalculate.
- **Charts**: worm (cumulative runs vs overs, with wickets and target line), Manhattan (runs per over, wickets marked), scoring breakdown — all with hover/tap tooltips and a table view
- **📺 Big-screen mode** (`/?m=CODE&view=tv`): a high-contrast scoreboard for a TV or projector — huge score, run rates, batters, bowler, this over, recent overs, last wicket and a live worm chart. Full-screen button keeps the screen awake.
- **Live sync**: every viewer's page updates instantly over WebSockets
- Scorer PIN: anyone with the link can watch; only someone with the PIN can score
- **Push notifications** (iPhone, Android, desktop): end of every over, wickets, 50s/100s, end of innings & result — even with the app closed. Each viewer picks which alerts they want.

## How to use
1. Open the site → **New match** → enter a title and a scorer PIN → *Create match*.
2. Enter teams and players → *Start match* → choose openers and opening bowler.
3. Tap runs for each ball. For extras, tap **Wide / No ball / Bye / Leg bye** first, then the runs.
4. Tap **🔗 Share** to copy the link for viewers. Your colleague can tap **Score** on any device and enter the PIN to take over scoring.

## Turning on alerts
**iPhone / iPad** (iOS 16.4+): open the match link in Safari → Share → **Add to Home Screen** → open *Cricket* from the home screen → tap **🔔 Alerts** → allow. (Apple only allows web notifications from home-screen apps; the app shows these steps automatically.)

**Android / desktop**: open the match link → **🔔 Alerts** → allow.

A test notification is sent straight away so you know it's working. No setup is needed on Cloudflare — the push signing keys are generated and stored automatically on first use.

## Deploy to Cloudflare

### Option A — Cloudflare dashboard (no terminal)
1. Push this repo to GitHub.
2. Cloudflare dashboard → **Workers & Pages → Create → Import a repository** → pick this repo.
3. Leave the build command empty; deploy command `npx wrangler deploy`. Deploy.
4. You'll get a URL like `https://cricket-scorer.<your-subdomain>.workers.dev`. Every push to `main` redeploys.

### Option B — command line
```bash
npm install
npx wrangler login
npm run deploy
```

### Local development
```bash
npm install
npm run dev   # http://localhost:8787
```

## Architecture
- `public/` – static front end (`index.html`, `style.css`, `app.js`) served by Workers Static Assets
- `src/worker.js` – routes `/api/match/:id` to a Durable Object per match. The DO stores the match JSON,
  checks the scorer PIN (stored hashed), and broadcasts each update to all connected WebSocket clients.
- `src/webpush.js` – dependency-free Web Push (VAPID + aes128gcm encryption) using Web Crypto. Notifications are queued and sent
  in batches via Durable Object alarms, so the free plan's 50-subrequest limit doesn't cap the number of subscribers.
- `public/features.js` – charts (hand-built SVG), big-screen mode and the ball editor.
- `public/sw.js` – service worker that displays notifications and opens the match when tapped.
- All stats (run rates, figures, extras, FoW) are derived on the client from the ball-by-ball log, so undo is exact.
