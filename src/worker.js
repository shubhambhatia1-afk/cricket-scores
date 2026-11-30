// Cricket Scorer — Worker + Durable Object for live sync and push notifications.
// Each match lives in its own Durable Object; all connected browsers get pushes over WebSocket,
// and subscribed devices (incl. iPhones with the app on the home screen) get Web Push alerts.
import { generateVapidKeys, sendPush } from "./webpush.js";

const KEYS_NAME = "vapid:keys"; // reserved DO name (colon can't appear in a match id)
const BATCH = 40;               // pushes per invocation (free plan allows 50 subrequests)

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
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
    name: "Cricket Scorer",
    short_name: "Cricket",
    start_url: m ? `/?m=${m}` : "/",
    scope: "/",
    display: "standalone",
    background_color: "#f4f6f3",
    theme_color: "#1f7a4d",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}

const keysStub = (env) => env.MATCH.get(env.MATCH.idFromName(KEYS_NAME));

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
    return { data: data ?? null, pinHash: pinHash ?? null };
  }

  async write(pin, data, notify, origin) {
    const { pinHash } = await this.load();
    const h = await sha(String(pin ?? ""));
    if (pinHash && pinHash !== h) return { ok: false, error: "Wrong scorer PIN" };
    if (!pinHash) await this.state.storage.put("pin", h);
    data.updatedAt = Date.now();
    await this.state.storage.put("data", data);
    this.broadcast(JSON.stringify({ type: "state", data }));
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
    if (req.method === "PUT") {
      const body = await req.json().catch(() => null);
      if (!body || typeof body.data !== "object") return new Response("Bad request", { status: 400 });
      const r = await this.write(body.pin, body.data, body.notify, url.origin);
      return Response.json(r, { status: r.ok ? 200 : 403 });
    }
    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const { pinHash } = await this.load();
      const ok = !pinHash || pinHash === (await sha(String(body.pin ?? "")));
      return Response.json({ ok, locked: !!pinHash });
    }
    return new Response("Method not allowed", { status: 405 });
  }

  async webSocketMessage(ws, msg) { if (msg === "ping") ws.send("pong"); }
  async webSocketClose(ws, code) { try { ws.close(code, "bye"); } catch {} }
}
