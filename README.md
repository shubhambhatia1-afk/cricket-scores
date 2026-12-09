# 🏏 Melonba Cricket

Live cricket scoring for Melonba High School — built so parents can follow matches from the school website or Facebook.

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
- **✏️ Edit match** (scorer, any time during a match): title, team names, toss notes, overs per innings, players per side, rename or add players, hide names, privacy mode, and who is batting/bowling. Cutting the overs below what's been bowled ends the innings; adding overs reopens it.
- **Edit any ball**: in *Ball by ball*, the scorer taps any delivery to change runs, extras, wicket, batter or bowler — or delete it. All stats, overs, target and result recalculate.
- **Charts**: worm (cumulative runs vs overs, with wickets and target line), Manhattan (runs per over, wickets marked), scoring breakdown — all with hover/tap tooltips and a table view
- **📺 Big-screen mode** (`/?m=CODE&view=tv`): a high-contrast scoreboard for a TV or projector — huge score, run rates, batters, bowler, this over, recent overs, last wicket and a live worm chart. Full-screen button keeps the screen awake.
- **Live sync**: every viewer's page updates instantly over WebSockets
- Scorer PIN: anyone with the link can watch; only someone with the PIN can score
- **Push notifications** (iPhone, Android, desktop): end of every over, wickets, 50s/100s, end of innings & result — even with the app closed. Each viewer picks which alerts they want.

## School branding & sharing with parents
- **Branding lives in `brand.json`** (school name, app name, tagline, motto, colours) and `public/brand/logo.png`.
  Change those two files to rebrand — header, home page, big screen, app icon and Facebook previews all follow.
- **One link for parents:** the home page lists every live, upcoming and recent match automatically. Post that link on the school website.
- **Facebook:** each match link shows the school logo and the live score in the post preview. Use *Share → Share on Facebook*.
- **School website embed:** *Share* gives two `<iframe>` snippets — a single live match, or a box listing all live & recent matches.
- **Student privacy** (setup → 🔒 Student privacy):
  - Choose how names appear publicly: *First name + initial* (default, "Sam J."), *First name only*, *Initials only* ("S.J."), or *Full names* (only with consent for every student).
  - Tap any student to hide them completely — they appear as "Player 3" everywhere public (for students not on the media-consent list).
  - A live preview shows exactly what parents will see.
  - **Full names never leave the scorer's device.** The browser sends only public names, and the server re-applies the rules on every save and every read
    (`public/privacy.js` is shared by both), so the website, API, Facebook previews, big screen, website embed and push notifications can't show a full name.
  - Pages are marked `noindex` and `robots.txt` blocks search engines (Facebook's link-preview crawler is still allowed).
  - Untick *Show this match on the public home page* for matches that shouldn't be listed.
- **Deleting matches:** on the home page tap *🗑 Delete past matches*, or the 🗑 button inside a match. It needs that match's scorer PIN.

## Site admin PIN (for forgotten scorer PINs)
Set once in Cloudflare: **Workers & Pages → cricket-scores → Settings → Variables and Secrets → Add → type *Secret***,
name `ADMIN_PIN`, value at least 8 characters (shorter values are ignored). Secrets survive redeploys and are never in this repo.

The admin PIN works anywhere a scorer PIN is asked for:
- **Score** on any match: unlocks scoring, then offers to set a new scorer PIN to hand back to the scorer (the old one stops working).
- **Delete** any match.

Ten wrong PINs on a match lock it for 10 minutes.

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
