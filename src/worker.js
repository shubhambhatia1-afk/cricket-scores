// Cricket Scorer — Worker + Durable Object for live sync and push notifications.
// Each match lives in its own Durable Object; all connected browsers get pushes over WebSocket,
// and subscribed devices (incl. iPhones with the app on the home screen) get Web Push alerts.
import { generateVapidKeys, sendPush } from "./webpush.js";
import brand from "../brand.json";
import "../public/privacy.js"; // defines globalThis.CricketPrivacy (same rules the browser uses)
const { publicData } = globalThis.CricketPrivacy;

const KEYS_NAME = "vapid:keys"; // reserved DO names (a colon can't appear in a match id)
const HUB_NAME = "index:hub";
const BATCH = 40;               // pushes per invocation (free plan allows 50 subrequests)

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/" ) return serveHtml(req, env, url);
    if (url.pathname === "/api/matches") {
      return hubStub(env).fetch("https://internal/hub");
    }
    if (url.pathname === "/api/brand") return Response.json(publicBrand());
    if (url.pathname === "/api/vapid") {
      return keysStub(env).fetch("https://internal/keys");
    }
    if (url.pathname === "/api/manifest") {
      const m = (url.searchParams.get("m") || "").toUpperCase().replace(/[^A-Z0-9_-]/g, "");
      return new Response(JSON.stringify(manifest(m)), { headers: { "content-type": "application/manifest+json" } });
    }
    const m = url.pathname.match(/^\/api\/match\/([A-Za-z0-9_-]{3,40})(\/(ws|subscribe|test))?$/);
    if (m) {
      const stub = env.MATCH.get(env.MATCH.idFromName(m[1].toUpperCase()));
      return stub.fetch(req);
    }
    if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(req);
  },
};

function manifest(m) {
  return {
    name: brand.appName || "Cricket Scorer",
    short_name: (brand.appName || "Cricket").slice(0, 12),
    start_url: m ? `/?m=${m}` : "/",
    scope: "/",
    display: "standalone",
    background_color: "#f4f6f3",
    theme_color: brand.colors?.primary || "#1f7a4d",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}

const keysStub = (env) => env.MATCH.get(env.MATCH.idFromName(KEYS_NAME));
const hubStub = (env) => env.MATCH.get(env.MATCH.idFromName(HUB_NAME));

// ---------- branding ----------
const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function inkFor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return "#ffffff";
  const n = parseInt(m[1], 16), ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  return (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.05) ? "#ffffff" : "#111111";
}
function publicBrand() {
  const c = brand.colors || {};
  const primary = c.primary || "#1f7a4d", secondary = c.secondary || primary, accent = c.accent || secondary;
  return {
    schoolName: brand.schoolName || "", appName: brand.appName || "Cricket Scorer", tagline: brand.tagline || "",
    logo: brand.logo || "", website: brand.website || "", shortenSurnamesByDefault: brand.shortenSurnamesByDefault !== false,
    motto: brand.motto || "", primary, primaryInk: inkFor(primary), secondary, secondaryInk: inkFor(secondary), accent, accentInk: inkFor(accent),
  };
}

/** Plain-language score summary, used for link previews and the match list. */
function summarize(d) {
  if (!d) return { line: "", status: "unknown" };
  const parts = (d.innings || []).map((inn) => {
    let t = 0, w = 0, legal = 0;
    for (const b of inn.balls || []) {
      t += (b.r || 0) + (b.x === "wd" || b.x === "nb" ? 1 : 0) + (b.xr || 0);
      if (b.w && b.w.how !== "Retired") w++;
      if (b.x !== "wd" && b.x !== "nb") legal++;
    }
    return `${d.teams?.[inn.bat]?.name ?? ""} ${t}/${w} (${Math.floor(legal / 6)}.${legal % 6} ov)`;
  });
  const status = d.status === "done" ? "result" : d.status === "setup" ? "upcoming" : "live";
  let line = parts.join(" · ");
  if (d.status === "done" && d.result) line = `${d.result} — ${line}`;
  if (status === "upcoming") line = `${d.teams?.[0]?.name ?? ""} v ${d.teams?.[1]?.name ?? ""} — starting soon`;
  return { line, status };
}

async function serveHtml(req, env, url) {
  const asset = await env.ASSETS.fetch(new Request(new URL("/", url), { headers: req.headers }));
  const B = publicBrand();
  const mid = (url.searchParams.get("m") || "").toUpperCase();
  let title = B.appName, desc = B.tagline || "Live cricket scores";
  if (/^[A-Z0-9_-]{3,40}$/.test(mid)) {
    try {
      const r = await env.MATCH.get(env.MATCH.idFromName(mid)).fetch(new Request(new URL(`/api/match/${mid}`, url)));
      const { data } = await r.json();
      if (data) {
        const s = summarize(data);
        title = `${s.status === "live" ? "LIVE: " : ""}${data.title} — ${B.appName}`;
        desc = s.line || desc;
      }
    } catch {}
  }
  const img = new URL(B.logo || "/icon-512.png", url).href;
  const head = `
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="${escHtml(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${escHtml(B.appName)}">
<meta property="og:title" content="${escHtml(title)}">
<meta property="og:description" content="${escHtml(desc)}">
<meta property="og:url" content="${escHtml(url.href)}">
<meta property="og:image" content="${escHtml(img)}">
<meta name="twitter:card" content="summary">
<link rel="icon" type="image/png" href="${escHtml(B.logo ? "/brand/favicon.png" : "/icon-192.png")}">
<style>:root{--brand:${B.primary};--brand-ink:${B.primaryInk};--brand-2:${B.secondary};--brand-2-ink:${B.secondaryInk};--brand-3:${B.accent};--brand-3-ink:${B.accentInk}}</style>
<script>window.BRAND=${JSON.stringify(B).replace(/</g, "\\u003c")};</script>`;
  const out = new HTMLRewriter()
    .on("title", { element(e) { e.setInnerContent(title); } })
    .on('meta[name="theme-color"]', { element(e) { e.setAttribute("content", B.primary); } })
    .on('meta[name="apple-mobile-web-app-title"]', { element(e) { e.setAttribute("content", B.appName.slice(0, 12)); } })
    .on("head", { element(e) { e.append(head, { html: true }); } })
    .transform(asset);
  const res = new Response(out.body, out);
  res.headers.set("content-type", "text/html; charset=utf-8");
  res.headers.set("cache-control", "no-cache");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

async function sha(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class MatchRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.vapid = null;
  }

  // ----- VAPID keys (only used by the reserved "vapid:keys" instance) -----
  async ownKeys() {
    let k = await this.state.storage.get("vapidKeys");
    if (!k) { k = await generateVapidKeys(); await this.state.storage.put("vapidKeys", k); }
    return k;
  }
  async getVapid() {
    if (!this.vapid) {
      const r = await keysStub(this.env).fetch("https://internal/keys?private=1");
      this.vapid = await r.json();
    }
    return this.vapid;
  }

  // ----- match data -----
  async load() {
    const [data, pinHash] = await Promise.all([this.state.storage.get("data"), this.state.storage.get("pin")]);
    // names are cleaned on the way out too, so older matches stored before this rule are covered
    return { data: data ? publicData(data) : null, pinHash: pinHash ?? null };
  }

  /**
   * One place for every PIN check. Accepts this match's scorer PIN or the site admin PIN
   * (ADMIN_PIN secret in Cloudflare, honoured only if 8+ characters). 10 wrong tries lock the match for 10 minutes.
   */
  async checkPin(given) {
    given = String(given ?? "");
    const pinHash = await this.state.storage.get("pin");
    const fails = (await this.state.storage.get("fails")) || { n: 0, until: 0 };
    if (fails.until > Date.now()) return { ok: false, throttled: true, pinHash };
    const h = await sha(given);
    const adminPin = String(this.env.ADMIN_PIN ?? "");
    const admin = adminPin.length >= 8 && h === (await sha(adminPin));
    if (!pinHash) return { ok: true, admin, fresh: true, pinHash: null, h };
    if (admin || h === pinHash) { if (fails.n) await this.state.storage.delete("fails"); return { ok: true, admin, pinHash, h }; }
    fails.n++;
    if (fails.n >= 10) { fails.until = Date.now() + 10 * 60 * 1000; fails.n = 0; }
    await this.state.storage.put("fails", fails);
    return { ok: false, pinHash };
  }

  async write(pin, data, notify, origin) {
    const c = await this.checkPin(pin);
    if (!c.ok) return { ok: false, error: c.throttled ? "Too many wrong PINs. Try again in 10 minutes." : "Wrong scorer PIN" };
    if (c.fresh) await this.state.storage.put("pin", c.h);
    data = publicData(data); // never store a name the privacy settings don't allow
    data.updatedAt = Date.now();
    await this.state.storage.put("data", data);
    this.broadcast(JSON.stringify({ type: "state", data }));
    try {
      const s = summarize(data);
      const entry = data.listed === false || !data.id
        ? { id: data.id, remove: true }
        : { id: data.id, title: data.title, teams: (data.teams || []).map((t) => t.name), status: s.status, line: s.line, updatedAt: data.updatedAt };
      if (entry.id) await hubStub(this.env).fetch("https://internal/hub", { method: "POST", body: JSON.stringify(entry) });
    } catch {}
    if (Array.isArray(notify) && notify.length) await this.queueNotify(notify.slice(0, 5), origin);
    return { ok: true, updatedAt: data.updatedAt };
  }

  broadcast(msg) {
    for (const ws of this.state.getWebSockets()) { try { ws.send(msg); } catch {} }
  }

  // ----- push notifications -----
  async queueNotify(notes, origin, onlyKey) {
    const subs = onlyKey ? [onlyKey] : [...(await this.state.storage.list({ prefix: "sub:" })).keys()];
    if (!subs.length) return;
    const id = "job:" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await this.state.storage.put(id, { notes, origin, remaining: subs, created: Date.now() });
    const a = await this.state.storage.getAlarm();
    if (!a) await this.state.storage.setAlarm(Date.now());
  }

  async alarm() {
    const jobs = await this.state.storage.list({ prefix: "job:", limit: 5 });
    let budget = BATCH;
    for (const [id, job] of jobs) {
      if (Date.now() - job.created > 15 * 60 * 1000) { await this.state.storage.delete(id); continue; } // stale
      const take = job.remaining.splice(0, budget);
      budget -= take.length;
      await this.sendTo(take, job);
      if (job.remaining.length) await this.state.storage.put(id, job);
      else await this.state.storage.delete(id);
      if (budget <= 0) break;
    }
    const left = await this.state.storage.list({ prefix: "job:", limit: 1 });
    if (left.size) await this.state.storage.setAlarm(Date.now() + 200);
  }

  async sendTo(keys, job) {
    if (!keys.length) return;
    const vapid = await this.getVapid();
    const records = await this.state.storage.get(keys);
    await Promise.allSettled([...records].map(async ([key, rec]) => {
      const prefs = rec.prefs || {};
      const note = job.notes.find((n) => n.type === "test" || prefs[n.type] !== false);
      if (!note) return;
      const payload = JSON.stringify({ title: note.title, body: note.body, url: note.url, tag: note.tag });
      try {
        const res = await sendPush(rec.sub, payload, vapid, job.origin || "https://cricket-scorer.workers.dev");
        if (res.status === 404 || res.status === 410) await this.state.storage.delete(key); // expired
      } catch {}
    }));
  }

  async fetch(req) {
    const url = new URL(req.url);

    if (url.hostname === "internal" && url.pathname === "/hub") {
      if (req.method === "POST") {
        const e = await req.json();
        const all = (await this.state.storage.get("hub")) || {};
        if (e.remove) delete all[e.id]; else all[e.id] = e;
        const keep = Object.values(all).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 100);
        await this.state.storage.put("hub", Object.fromEntries(keep.map((x) => [x.id, x])));
        return Response.json({ ok: true });
      }
      const all = Object.values((await this.state.storage.get("hub")) || {});
      const rank = { live: 0, upcoming: 1, result: 2 };
      const list = all.filter((x) => Date.now() - x.updatedAt < 60 * 86400000)
        .sort((a, b) => (rank[a.status] - rank[b.status]) || (b.updatedAt - a.updatedAt)).slice(0, 30);
      return Response.json({ matches: list }, { headers: { "cache-control": "no-store" } });
    }
    if (url.hostname === "internal" && url.pathname === "/keys") {
      const k = await this.ownKeys();
      return Response.json(url.searchParams.get("private") ? k : { pub: k.pub });
    }

    if (url.pathname.endsWith("/ws")) {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1]);
      const { data } = await this.load();
      pair[1].send(JSON.stringify({ type: "state", data }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    if (url.pathname.endsWith("/subscribe")) {
      const body = await req.json().catch(() => null);
      const ep = body?.subscription?.endpoint || body?.endpoint;
      if (!ep || !/^https:\/\//.test(ep)) return new Response("Bad request", { status: 400 });
      const key = "sub:" + (await sha(ep));
      if (req.method === "DELETE") { await this.state.storage.delete(key); return Response.json({ ok: true }); }
      const s = body.subscription;
      if (!s?.keys?.p256dh || !s?.keys?.auth) return new Response("Bad subscription", { status: 400 });
      const prefs = {};
      for (const t of ["over", "wicket", "milestone", "innings"]) prefs[t] = body.prefs?.[t] !== false;
      await this.state.storage.put(key, { sub: { endpoint: ep, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, prefs, at: Date.now() });
      return Response.json({ ok: true });
    }

    if (url.pathname.endsWith("/test") && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      if (!body.endpoint) return new Response("Bad request", { status: 400 });
      const key = "sub:" + (await sha(body.endpoint));
      if (!(await this.state.storage.get(key))) return Response.json({ ok: false, error: "Not subscribed" }, { status: 404 });
      const { data } = await this.load();
      await this.queueNotify([{ type: "test", title: "🏏 Alerts are on", body: `You'll get updates for ${data?.title || "this match"}.`, url: `/?m=${data?.id || ""}` }], url.origin, key);
      return Response.json({ ok: true });
    }

    if (req.method === "GET") {
      const { data, pinHash } = await this.load();
      return Response.json({ data, locked: !!pinHash });
    }
    if (req.method === "DELETE") {
      // needs this match's scorer PIN, or the site-wide ADMIN_PIN secret if one is set in Cloudflare
      const body = await req.json().catch(() => ({}));
      const { data, pinHash } = await this.load();
      const c = await this.checkPin(body.pin);
      if (c.throttled) return Response.json({ ok: false, error: "Too many wrong PINs. Try again in 10 minutes." }, { status: 429 });
      if (!c.ok || (!pinHash && !c.admin)) return Response.json({ ok: false, error: "Wrong PIN" }, { status: 403 });
      const id = data?.id || url.pathname.split("/")[3]?.toUpperCase();
      this.broadcast(JSON.stringify({ type: "deleted" }));
      for (const ws of this.state.getWebSockets()) { try { ws.close(1000, "deleted"); } catch {} }
      await this.state.storage.deleteAlarm();
      await this.state.storage.deleteAll();
      try { await hubStub(this.env).fetch("https://internal/hub", { method: "POST", body: JSON.stringify({ id, remove: true }) }); } catch {}
      return Response.json({ ok: true });
    }
    if (req.method === "PUT") {
      const body = await req.json().catch(() => null);
      if (!body || typeof body.data !== "object") return new Response("Bad request", { status: 400 });
      const r = await this.write(body.pin, body.data, body.notify, url.origin);
      return Response.json(r, { status: r.ok ? 200 : 403 });
    }
    if (req.method === "POST") {
      // verify a PIN (optionally setting a new scorer PIN, e.g. after unlocking with the admin PIN)
      const body = await req.json().catch(() => ({}));
      const c = await this.checkPin(body.pin);
      if (c.throttled) return Response.json({ ok: false, locked: true, error: "Too many wrong PINs. Try again in 10 minutes." }, { status: 429 });
      if (c.ok && body.newPin != null) {
        const np = String(body.newPin).trim();
        if (np.length < 3) return Response.json({ ok: false, error: "New PIN must be at least 3 characters" }, { status: 400 });
        await this.state.storage.put("pin", await sha(np));
        return Response.json({ ok: true, locked: true, changed: true });
      }
      return Response.json({ ok: c.ok, admin: !!(c.ok && c.admin), locked: !!c.pinHash });
    }
    return new Response("Method not allowed", { status: 405 });
  }

  async webSocketMessage(ws, msg) { if (msg === "ping") ws.send("pong"); }
  async webSocketClose(ws, code) { try { ws.close(code, "bye"); } catch {} }
}
