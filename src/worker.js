// Cricket Scorer — Worker + Durable Object for live sync.
// Each match lives in its own Durable Object; all connected browsers get pushes over WebSocket.

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/api\/match\/([A-Za-z0-9_-]{3,40})(\/ws)?$/);
    if (m) {
      const stub = env.MATCH.get(env.MATCH.idFromName(m[1].toUpperCase()));
      return stub.fetch(req);
    }
    if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(req);
  },
};

async function sha(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class MatchRoom {
  constructor(state) {
    this.state = state;
  }

  async load() {
    const [data, pinHash] = await Promise.all([
      this.state.storage.get("data"),
      this.state.storage.get("pin"),
    ]);
    return { data: data ?? null, pinHash: pinHash ?? null };
  }

  async write(pin, data) {
    const { pinHash } = await this.load();
    const h = await sha(String(pin ?? ""));
    if (pinHash && pinHash !== h) return { ok: false, error: "Wrong scorer PIN" };
    if (!pinHash) await this.state.storage.put("pin", h);
    data.updatedAt = Date.now();
    await this.state.storage.put("data", data);
    this.broadcast(JSON.stringify({ type: "state", data }));
    return { ok: true, updatedAt: data.updatedAt };
  }

  broadcast(msg) {
    for (const ws of this.state.getWebSockets()) {
      try { ws.send(msg); } catch {}
    }
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/ws")) {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1]);
      const { data } = await this.load();
      pair[1].send(JSON.stringify({ type: "state", data }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (req.method === "GET") {
      const { data, pinHash } = await this.load();
      return Response.json({ data, locked: !!pinHash });
    }
    if (req.method === "PUT") {
      const body = await req.json().catch(() => null);
      if (!body || typeof body.data !== "object") return new Response("Bad request", { status: 400 });
      const r = await this.write(body.pin, body.data);
      return Response.json(r, { status: r.ok ? 200 : 403 });
    }
    if (req.method === "POST") {
      // verify a PIN without writing
      const body = await req.json().catch(() => ({}));
      const { pinHash } = await this.load();
      const ok = !pinHash || pinHash === (await sha(String(body.pin ?? "")));
      return Response.json({ ok, locked: !!pinHash });
    }
    return new Response("Method not allowed", { status: 405 });
  }

  async webSocketMessage(ws, msg) {
    if (msg === "ping") ws.send("pong");
  }
  async webSocketClose(ws, code) {
    try { ws.close(code, "bye"); } catch {}
  }
}
