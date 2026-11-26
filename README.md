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
- **Live sync**: every viewer's page updates instantly over WebSockets
- Scorer PIN: anyone with the link can watch; only someone with the PIN can score

## How to use
1. Open the site → **New match** → enter a title and a scorer PIN → *Create match*.
2. Enter teams and players → *Start match* → choose openers and opening bowler.
3. Tap runs for each ball. For extras, tap **Wide / No ball / Bye / Leg bye** first, then the runs.
4. Tap **🔗 Share** to copy the link for viewers. Your colleague can tap **Score** on any device and enter the PIN to take over scoring.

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
- All stats (run rates, figures, extras, FoW) are derived on the client from the ball-by-ball log, so undo is exact.
