// Cricket Scorer — charts, big-screen mode and ball editing.
// Loaded before app.js; functions here use app.js globals only when called.
"use strict";

// ======================= QR CODES =======================
function qrSvg(text) {
  if (typeof qrcode !== "function") return "";
  const q = qrcode(0, "M"); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
function qrPngDataUrl(text, px = 1024) {
  const q = qrcode(0, "M"); q.addData(text); q.make();
  const n = q.getModuleCount(), m = 4, cell = Math.floor(px / (n + m * 2));
  const c = document.createElement("canvas"); c.width = c.height = cell * (n + m * 2);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + m) * cell, (r + m) * cell, cell, cell);
  return c.toDataURL("image/png");
}
/** Printable poster: /?view=qr (whole site) or /?m=CODE&view=qr (one match) */
function renderQrPoster() {
  document.body.classList.add("poster");
  const url = MID ? `${location.origin}/?m=${MID}` : `${location.origin}/`;
  const what = MID && M ? M.title : "Live cricket scores";
  app.innerHTML = `<div class="poster-card">
    ${BR.logo ? `<img class="poster-logo" src="${esc(BR.logo)}" alt="${esc(BR.schoolName)} logo">` : ""}
    <h1>${esc(BR.appName)}</h1>
    <p class="poster-what">${esc(what)}</p>
    <div class="poster-qr">${qrSvg(url)}</div>
    <p class="poster-cta">Scan to follow live on your phone</p>
    <p class="poster-url">${esc(url.replace(/^https?:\/\//, ""))}</p>
    <div class="row no-print" style="justify-content:center;margin-top:16px"><button class="primary" id="qrPrint">🖨 Print</button><a class="btn" id="qrDl" download="melonba-cricket-qr.png">⬇ Download QR (PNG)</a><a class="btn" href="${esc(url)}">Back</a></div>
  </div>`;
  $("#qrPrint").onclick = () => print();
  $("#qrDl").href = qrPngDataUrl(url);
}

// ======================= CHARTS =======================
const CHART_DATA = {}; // id -> data used by hover handlers

/** Chart width in CSS px, so SVG text renders at its real size on every screen. */
function chartWidth() { return Math.round(Math.max(300, Math.min(940, app.clientWidth - 66))); }
let _rz; window.addEventListener("resize", () => { clearTimeout(_rz); _rz = setTimeout(() => { if (VIEW === "tv" || tab === "charts") render(); }, 200); });

function niceMax(v) {
  if (v <= 10) return 10;
  const step = v <= 50 ? 10 : v <= 120 ? 20 : v <= 250 ? 50 : 100;
  return Math.ceil(v / step) * step;
}

/** Per-innings series: cumulative runs at the end of each over, wicket positions, runs per over. */
function inningsSeries() {
  return M.innings.map((inn, k) => {
    const S = computeInnings(inn);
    const pts = [{ x: 0, y: 0 }];
    const wk = [];
    let legal = 0, total = 0;
    for (const b of inn.balls) {
      total += ballTotal(b);
      if (isLegal(b)) legal++;
      if (b.w) wk.push({ x: legal / 6, y: total, who: M.teams[inn.bat].players[b.w.out], how: howOut(b.w, M, inn) });
      if (isLegal(b) && legal % 6 === 0) pts.push({ x: legal / 6, y: total });
    }
    if (legal % 6 !== 0 || (inn.balls.length && pts[pts.length - 1].y !== total)) pts.push({ x: legal / 6, y: total });
    return { k, name: M.teams[inn.bat].name, S, pts, wk, overs: S.overs.map((o) => ({ n: o.n, runs: o.runs, wk: o.wk })) };
  });
}

function chartLegend(series) {
  return `<div class="viz-legend">${series.map((s) => `<span><i class="sw s${s.k + 1}"></i>${esc(s.name)} <b>${s.S.total}/${s.S.wkts}</b> <span class="muted">(${oversStr(s.S.legal)} ov)</span></span>`).join("")}</div>`;
}

function wormChart(id, opts = {}) {
  const series = inningsSeries();
  const W = opts.width || chartWidth(), H = opts.height || Math.round(Math.min(300, Math.max(200, W * 0.45))), L = 38, R = 78, T = 14, B = 30;
  const T2 = target();
  const yMax = niceMax(Math.max(10, T2 || 0, ...series.map((s) => s.S.total)));
  const xMax = M.overs;
  const X = (x) => L + (x / xMax) * (W - L - R);
  const Y = (y) => T + (1 - y / yMax) * (H - T - B);
  const yTicks = [0, 1, 2, 3, 4].map((i) => (yMax / 4) * i);
  const xStep = Math.max(1, Math.ceil(xMax / 10));
  const xTicks = []; for (let o = 0; o <= xMax; o += xStep) xTicks.push(o);
  let g = "";
  g += yTicks.map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}"/><text class="ax" x="${L - 6}" y="${Y(t) + 4}" text-anchor="end">${Math.round(t)}</text>`).join("");
  g += xTicks.map((t) => `<text class="ax" x="${X(t)}" y="${H - 10}" text-anchor="middle">${t}</text>`).join("");
  g += `<line class="base" x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}"/>`;
  if (T2 && M.innings.length > 1) g += `<line class="target" x1="${L}" x2="${W - R}" y1="${Y(T2)}" y2="${Y(T2)}"/><text class="ax" x="${L + 4}" y="${Y(T2) - 5}">Target ${T2}</text>`;
  for (const s of series) {
    if (s.pts.length < 2) continue;
    g += `<polyline class="line s${s.k + 1}" points="${s.pts.map((p) => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ")}"/>`;
    g += s.wk.map((w) => `<circle class="wk s${s.k + 1}" cx="${X(w.x).toFixed(1)}" cy="${Y(w.y).toFixed(1)}" r="4.5"/>`).join("");
  }
  // direct end labels (text ink, not series colour), nudged apart if they collide
  const ends = series.filter((s) => s.pts.length > 1).map((s) => { const p = s.pts[s.pts.length - 1]; return { s, x: X(p.x), y: Y(p.y) }; });
  if (ends.length === 2 && Math.abs(ends[0].y - ends[1].y) < 14) { const [a, b] = ends[0].y < ends[1].y ? ends : [ends[1], ends[0]]; const mid = (a.y + b.y) / 2; a.y = mid - 7; b.y = mid + 7; }
  g += ends.map((e) => `<text class="lbl" x="${e.x + 8}" y="${e.y + 4}">${esc(e.s.name.length > 10 ? e.s.name.slice(0, 9) + "…" : e.s.name)} ${e.s.S.total}</text>`).join("");
  g += `<line class="cross hidden" x1="0" x2="0" y1="${T}" y2="${H - B}"/>`;
  g += `<rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/>`;
  CHART_DATA[id] = { type: "worm", series, X, xMax, L, R, W };
  return `<div class="viz" id="${id}">${opts.legend === false ? "" : chartLegend(series)}<div class="viz-plot"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Worm chart: cumulative runs by over">${g}</svg><div class="viz-tip hidden"></div></div></div>`;
}

function barPath(x, y, w, h, r) {
  if (h <= 0) return "";
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function manhattanChart(id) {
  const series = inningsSeries();
  const W = chartWidth(), H = Math.round(Math.min(280, Math.max(190, W * 0.4))), L = 32, R = 10, T = 18, B = 30;
  const nOvers = Math.max(1, ...series.map((s) => s.overs.length));
  const cols = Math.max(nOvers, Math.min(M.overs, 10));
  const yMax = Math.max(8, Math.ceil((Math.max(0, ...series.flatMap((s) => s.overs.map((o) => o.runs))) + 3) / 4) * 4);
  const band = (W - L - R) / cols;
  const nS = series.length;
  const gap = 2;
  const bw = Math.max(2, Math.min(18, (band * 0.75 - gap * (nS - 1)) / nS));
  const Y = (y) => T + (1 - y / yMax) * (H - T - B);
  let g = "";
  const yTicks = [0, yMax / 2, yMax].map(Math.round);
  g += yTicks.map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}"/><text class="ax" x="${L - 6}" y="${Y(t) + 4}" text-anchor="end">${t}</text>`).join("");
  const lblStep = Math.max(1, Math.ceil(cols / 12));
  for (let i = 0; i < cols; i++) {
    const cx = L + band * i + band / 2;
    if ((i + 1) % lblStep === 0 || i === 0) g += `<text class="ax" x="${cx}" y="${H - 10}" text-anchor="middle">${i + 1}</text>`;
    const groupW = nS * bw + (nS - 1) * gap;
    series.forEach((s, j) => {
      const o = s.overs[i]; if (!o) return;
      const x = cx - groupW / 2 + j * (bw + gap);
      g += `<path class="bar s${s.k + 1}" d="${barPath(x, Y(o.runs), bw, Y(0) - Y(o.runs), 3)}"/>`;
      for (let w = 0; w < o.wk; w++) g += `<circle class="wk s${s.k + 1}" cx="${x + bw / 2}" cy="${Y(o.runs) - 7 - w * 9}" r="3.5"/>`;
    });
    g += `<rect class="hit" data-over="${i}" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}"/>`;
  }
  g += `<line class="base" x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}"/>`;
  CHART_DATA[id] = { type: "bars", series };
  return `<div class="viz" id="${id}">${chartLegend(series)}<div class="viz-plot"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Runs per over">${g}</svg><div class="viz-tip hidden"></div></div><p class="muted" style="font-size:12px;margin:4px 0 0">Dots above a bar = wickets in that over.</p></div>`;
}

function scoringTable() {
  const rows = M.innings.map((inn) => {
    const c = { dot: 0, 1: 0, 2: 0, 3: 0, 4: 0, 6: 0 };
    let bRuns = 0, legal = 0;
    for (const b of inn.balls) {
      if (isLegal(b)) { legal++; if (ballTotal(b) === 0) c.dot++; }
      if (b.r && c[b.r] != null) c[b.r]++;
      if (b.r === 4 || b.r === 6) bRuns += b.r;
    }
    const S = computeInnings(inn);
    return `<tr><td>${esc(M.teams[inn.bat].name)}</td><td>${c.dot}</td><td>${c[1]}</td><td>${c[2]}</td><td>${c[3]}</td><td>${c[4]}</td><td>${c[6]}</td><td>${S.extras}</td><td>${S.total ? Math.round((bRuns / S.total) * 100) : 0}%</td><td>${legal ? Math.round((c.dot / legal) * 100) : 0}%</td></tr>`;
  }).join("");
  return `<table><thead><tr><th>Innings</th><th>Dots</th><th>1s</th><th>2s</th><th>3s</th><th>4s</th><th>6s</th><th>Extras</th><th>Bdry runs</th><th>Dot %</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function overTable() {
  const series = inningsSeries();
  const n = Math.max(0, ...series.map((s) => s.overs.length));
  if (!n) return "";
  let rows = "";
  const cum = series.map(() => 0);
  for (let i = 0; i < n; i++) {
    rows += `<tr><td>${i + 1}</td>${series.map((s, j) => { const o = s.overs[i]; if (!o) return `<td>-</td><td>-</td>`; cum[j] += o.runs; return `<td>${o.runs}${o.wk ? ` <span class="muted">(${o.wk}w)</span>` : ""}</td><td>${cum[j]}</td>`; }).join("")}</tr>`;
  }
  return `<details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Show chart data as a table</summary><table style="margin-top:8px"><thead><tr><th>Over</th>${series.map((s) => `<th>${esc(s.name)}</th><th>Total</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></details>`;
}

function chartsTab() {
  if (!M.innings.length || !M.innings.some((i) => i.balls.length)) return `<div class="card"><p class="muted">Charts appear once the first ball is bowled.</p></div>`;
  return `
    <div class="card"><h3>Worm — runs by over</h3>${wormChart("worm")}</div>
    <div class="card"><h3>Manhattan — runs per over</h3>${manhattanChart("manhattan")}${overTable()}</div>
    <div class="card"><h3>Scoring breakdown</h3><div style="overflow-x:auto">${scoringTable()}</div></div>`;
}

function bindCharts(root = document) {
  root.querySelectorAll(".viz").forEach((el) => {
    const d = CHART_DATA[el.id]; if (!d) return;
    const svg = el.querySelector("svg"), tip = el.querySelector(".viz-tip");
    const show = (html, clientX, clientY) => {
      tip.innerHTML = html; tip.classList.remove("hidden");
      const box = el.querySelector(".viz-plot").getBoundingClientRect();
      let x = clientX - box.left + 12, y = clientY - box.top - 10;
      if (x + tip.offsetWidth > box.width) x = clientX - box.left - tip.offsetWidth - 12;
      tip.style.left = Math.max(0, x) + "px"; tip.style.top = Math.max(0, y) + "px";
    };
    const hide = () => { tip.classList.add("hidden"); const c = svg.querySelector(".cross"); if (c) c.classList.add("hidden"); };
    if (d.type === "worm") {
      const hit = svg.querySelector(".hit"), cross = svg.querySelector(".cross");
      const move = (e) => {
        const pt = e.touches ? e.touches[0] : e;
        const r = svg.getBoundingClientRect();
        const vx = ((pt.clientX - r.left) / r.width) * d.W;
        const over = Math.max(0, Math.min(d.xMax, Math.round(((vx - d.L) / (d.W - d.L - d.R)) * d.xMax)));
        cross.setAttribute("x1", d.X(over)); cross.setAttribute("x2", d.X(over)); cross.classList.remove("hidden");
        const lines = d.series.map((s) => { const p = s.pts.find((p) => Math.abs(p.x - over) < 1e-6); if (!p) return ""; const w = s.wk.filter((w) => w.x <= over).length; return `<div><i class="sw s${s.k + 1}"></i>${esc(s.name)}: <b>${p.y}/${w}</b></div>`; }).join("");
        if (!lines) return hide();
        show(`<div class="muted">After ${over} over${over === 1 ? "" : "s"}</div>${lines}`, pt.clientX, pt.clientY);
      };
      hit.addEventListener("mousemove", move); hit.addEventListener("touchmove", move, { passive: true }); hit.addEventListener("touchstart", move, { passive: true });
      hit.addEventListener("mouseleave", hide);
    } else {
      svg.querySelectorAll(".hit").forEach((h) => {
        const i = +h.dataset.over;
        const fn = (e) => {
          const pt = e.touches ? e.touches[0] : e;
          const lines = d.series.map((s) => { const o = s.overs[i]; return o ? `<div><i class="sw s${s.k + 1}"></i>${esc(s.name)}: <b>${o.runs}</b> run${o.runs === 1 ? "" : "s"}${o.wk ? `, ${o.wk} wkt` : ""}</div>` : ""; }).join("");
          if (!lines) return hide();
          show(`<div class="muted">Over ${i + 1}</div>${lines}`, pt.clientX, pt.clientY);
        };
        h.addEventListener("mousemove", fn); h.addEventListener("touchstart", fn, { passive: true });
        h.addEventListener("mouseleave", hide);
      });
    }
  });
}

// ======================= BIG SCREEN (TV) MODE =======================
function renderTV() {
  document.body.classList.add("tv");
  if (!M) { app.innerHTML = `<div class="tv-wait">Loading match ${esc(MID)}…</div>`; return; }
  document.title = M.title + " — Big screen";
  if (M.status === "setup" || !M.innings.length) { app.innerHTML = `<div class="tv-wait"><div class="tv-title">${esc(M.title)}</div><div>${esc(M.teams[0].name)} v ${esc(M.teams[1].name)}</div><div class="muted">Waiting for the match to start…</div></div>`; return; }
  const inn = curInn(), S = computeInnings(inn), idx = M.innings.length - 1, T2 = target();
  const bat = M.teams[inn.bat], bP = bat.players, wP = M.teams[inn.bowl].players;
  let banner = "";
  if (M.status === "done") banner = `🏆 ${esc(M.result || resultText())}`;
  else if (inn.closed) banner = `Innings complete — ${esc(M.teams[inn.bowl].name)} need ${S.total + 1} to win`;
  else if (idx === 1) { const need = T2 - S.total, left = M.overs * 6 - S.legal; banner = `Need <b>${need}</b> from <b>${left}</b> ball${left === 1 ? "" : "s"}`; }
  else if (M.toss) banner = esc(M.toss);
  const prev = idx === 1 ? (() => { const A = computeInnings(M.innings[0]); return `${esc(M.teams[M.innings[0].bat].name)} ${A.total}/${A.wkts} (${oversStr(A.legal)})`; })() : "";
  const batRows = [inn.cur.s, inn.cur.ns].map((i, k) => {
    if (i == null) return `<tr><td class="muted">—</td><td></td><td></td><td></td><td></td></tr>`;
    const b = S.bat[i] || { r: 0, b: 0, f: 0, s: 0 };
    return `<tr class="${k === 0 && !inn.closed ? "on" : ""}"><td>${esc(bP[i])}${k === 0 && !inn.closed ? " <span class='bat-ic'>🏏</span>" : ""}</td><td class="r">${b.r}</td><td class="b">${b.b}</td><td>${b.f}</td><td>${b.s}</td></tr>`;
  }).join("");
  const bw = inn.cur.b != null ? inn.cur.b : inn.lastBowler;
  const bws = bw != null ? S.bowl[bw] : null;
  const lastOver = S.overs[S.overs.length - 1];
  const thisOver = lastOver && (lastOver.balls.filter(isLegal).length < 6 || inn.cur.b == null) ? lastOver : null;
  const recent = S.overs.slice(-6).reverse().map((o) => `<span class="tv-ov"><small>Ov ${o.n + 1}</small><b>${o.runs}</b>${o.wk ? `<em>${o.wk}w</em>` : ""}</span>`).join("");
  const lastW = S.fow[S.fow.length - 1];
  const lastWkt = lastW ? (() => { const st = S.bat[lastW.out]; return `${esc(bP[lastW.out])} ${st.r} (${st.b}) — ${esc(howOut(st.out, M, inn))}`; })() : "";
  app.innerHTML = `
  <div class="tv-wrap">
    <div class="tv-head">
      ${BR.logo ? `<img class="tv-logo" src="${esc(BR.logo)}" alt="">` : ""}
      <div class="tv-title">${esc(M.title)}<small>${esc(BR.schoolName)}</small></div>
      <div class="tv-qr" title="Scan to follow on your phone">${qrSvg(`${location.origin}/?m=${MID}`)}<span>Scan to follow<br>on your phone</span></div>
      <div class="tv-actions"><button id="fsBtn" title="Full screen">⛶ Full screen</button><a href="/?m=${esc(MID)}">Exit</a></div>
    </div>
    <div class="tv-main">
      <section class="tv-score">
        <div class="tv-team">${esc(bat.name)} <span>${idx ? "2nd" : "1st"} innings</span></div>
        <div class="tv-big">${S.total}<span>/${S.wkts}</span></div>
        <div class="tv-overs">${oversStr(S.legal)} <span>of ${M.overs} overs</span></div>
        <div class="tv-stats">
          <div><small>Run rate</small><b>${rate(S.total, S.legal)}</b></div>
          ${idx === 1 && !inn.closed && M.status !== "done" ? `<div><small>Req. rate</small><b>${rate(T2 - S.total, M.overs * 6 - S.legal)}</b></div><div><small>Target</small><b>${T2}</b></div>` : `<div><small>Extras</small><b>${S.extras}</b></div>`}
          <div><small>Partnership</small><b>${S.pship.r}<span>(${S.pship.b})</span></b></div>
        </div>
        ${banner ? `<div class="tv-banner">${banner}</div>` : ""}
        ${prev ? `<div class="tv-prev">${prev}</div>` : ""}
      </section>
      <section class="tv-side">
        <table class="tv-bat"><thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th></tr></thead><tbody>${batRows}</tbody></table>
        ${bws ? `<div class="tv-bowl"><span>⚾ ${esc(wP[bw])}</span><b>${oversStr(bws.balls)}-${bws.m}-${bws.r}-${bws.w}</b><small>Econ ${rate(bws.r, bws.balls)}</small></div>` : ""}
        <div class="tv-label">${thisOver ? `This over (${thisOver.n + 1})` : "Last over"}</div>
        <div class="balls tv-balls">${(thisOver || lastOver)?.balls.map((b) => `<span class="ball ${ballClass(b)}">${ballLabel(b)}</span>`).join("") || `<span class="muted">—</span>`}</div>
        ${recent ? `<div class="tv-label">Recent overs</div><div class="tv-recent">${recent}</div>` : ""}
        ${lastWkt ? `<div class="tv-label">Last wicket</div><div class="tv-lastw">${lastWkt}</div>` : ""}
      </section>
    </div>
    <section class="tv-chart">${wormChart("tvworm", { width: Math.max(320, app.clientWidth - 70), height: Math.round(Math.max(150, Math.min(260, innerHeight * 0.2))) })}</section>
  </div>`;
  $("#fsBtn").onclick = async () => {
    try { document.fullscreenElement ? await document.exitFullscreen() : await document.documentElement.requestFullscreen(); } catch {}
    try { await navigator.wakeLock?.request("screen"); } catch {}
  };
  bindCharts(app);
}

// ======================= EDIT ANY BALL =======================
/** Crease state after a ball, given the legal-ball count once it was bowled. */
function creaseAfter(ball, legalAfter) {
  const c = { s: ball.s, ns: ball.ns, b: ball.b };
  const ran = ball.x === "wd" || ball.x === "b" || ball.x === "lb" ? ball.xr || 0 : ball.r;
  if (ran % 2 === 1) [c.s, c.ns] = [c.ns, c.s];
  if (ball.w) { if (c.s === ball.w.out) c.s = null; else if (c.ns === ball.w.out) c.ns = null; }
  if (isLegal(ball) && legalAfter % 6 === 0) { [c.s, c.ns] = [c.ns, c.s]; c.b = null; }
  return c;
}

function reconcileInnings(ii, touchedLast, removedBall) {
  const inn = M.innings[ii];
  // keep batting order consistent with the log
  for (const b of inn.balls) for (const p of [b.s, b.ns]) if (p != null && !inn.order.includes(p)) inn.order.push(p);
  if (touchedLast) {
    const prev = inn.cur;
    let nc;
    if (inn.balls.length) {
      const last = inn.balls[inn.balls.length - 1];
      nc = creaseAfter(last, inn.balls.filter(isLegal).length);
      if (nc.b == null) inn.lastBowler = last.b;
    } else nc = { s: removedBall.s, ns: removedBall.ns, b: removedBall.b };
    const S = computeInnings(inn);
    const gone = (p) => S.bat[p] && S.bat[p].out;
    for (const k of ["s", "ns"]) { const o = k === "s" ? "ns" : "s"; if (nc[k] == null && prev[k] != null && !gone(prev[k]) && prev[k] !== nc[o]) nc[k] = prev[k]; }
    if (nc.b == null && prev.b != null && prev.b !== inn.lastBowler) nc.b = prev.b;
    inn.cur = nc;
  }
  // re-evaluate the innings that is still in play, and the result
  const live = curInn();
  const S = computeInnings(live);
  const end = inningsOver(live, S);
  if (end) { live.closed = true; live.endReason = end; }
  else if (live.closed && live.endReason !== "Declared / ended") { live.closed = false; delete live.endReason; }
  if (M.innings.length === 2 && M.innings[1].closed) { M.status = "done"; M.result = resultText(); }
  else { M.status = "live"; delete M.result; }
}

function editBallModal(ii, bi) {
  const inn = M.innings[ii];
  const ball = inn.balls[bi];
  const bP = M.teams[inn.bat].players, wP = M.teams[inn.bowl].players;
  let legalBefore = inn.balls.slice(0, bi).filter(isLegal).length;
  const label = `${Math.floor(legalBefore / 6)}.${(legalBefore % 6) + (isLegal(ball) ? 1 : 0)}`;
  const st = {
    s: ball.s, ns: ball.ns, b: ball.b, x: ball.x || "",
    n: ball.x === "wd" || ball.x === "b" || ball.x === "lb" ? ball.xr || 0 : ball.r,
    how: ball.w ? ball.w.how : "", out: ball.w ? ball.w.out : ball.s, fielder: ball.w?.fielder ?? "",
  };
  const hows = ["Bowled", "Caught", "LBW", "Run out", "Stumped", "Hit wicket", "Retired"];
  const opt = (list, names, sel) => list.map((i) => `<option value="${i}" ${i === sel ? "selected" : ""}>${esc(names[i])}</option>`).join("");
  const all = (arr) => arr.map((_, i) => i);
  const extras = [["", "None"], ["wd", "Wide"], ["nb", "No ball"], ["b", "Bye"], ["lb", "Leg bye"]];
  modal(`
    <h2>Edit ball ${label} <span class="muted" style="font-weight:400;font-size:14px">· ${esc(M.teams[inn.bat].name)} innings</span></h2>
    <div class="grid2" style="gap:8px">
      <div><label>Striker (faced)</label><select id="eS">${opt(all(bP), bP, st.s)}</select></div>
      <div><label>Non-striker</label><select id="eNS">${opt(all(bP), bP, st.ns)}</select></div>
    </div>
    <label>Bowler</label><select id="eB">${opt(all(wP), wP, st.b)}</select>
    <label>Extra</label><div class="opts opts5" id="eX">${extras.map(([k, l]) => `<button data-x="${k}">${l}</button>`).join("")}</div>
    <label id="eNLabel">Runs</label><div class="opts opts7" id="eN">${[0, 1, 2, 3, 4, 5, 6].map((n) => `<button data-n="${n}">${n}</button>`).join("")}</div>
    <label>Wicket</label><select id="eHow"><option value="">No wicket</option>${hows.map((h) => `<option ${h === st.how ? "selected" : ""}>${h}</option>`).join("")}</select>
    <div id="eWkMore" class="grid2" style="gap:8px">
      <div><label>Batter out</label><select id="eOut"></select></div>
      <div><label>Fielder</label><select id="eF"><option value="">—</option>${opt(all(wP), wP, st.fielder === "" ? -1 : st.fielder)}</select></div>
    </div>
    <p class="muted" style="font-size:12px;margin:10px 0 0">Stats, overs and the result recalculate automatically. Batters recorded on later balls are not changed.</p>
    <div class="row" style="margin-top:14px"><button class="danger" id="eDel">Delete ball</button><span class="spacer"></span><button id="eCancel">Cancel</button><button class="primary" id="eSave">Save</button></div>
  `, (el) => {
    const refresh = () => {
      el.querySelectorAll("#eX button").forEach((b) => b.classList.toggle("sel", b.dataset.x === st.x));
      el.querySelectorAll("#eN button").forEach((b) => b.classList.toggle("sel", +b.dataset.n === st.n));
      $("#eNLabel", el).textContent = { "": "Runs off the bat", wd: "Extra runs ran (on top of the 1 wide)", nb: "Runs off the bat (on top of the 1 no-ball)", b: "Byes ran", lb: "Leg byes ran" }[st.x];
      $("#eWkMore", el).classList.toggle("hidden", !st.how);
      const s = +$("#eS", el).value, ns = +$("#eNS", el).value;
      if (st.out !== s && st.out !== ns) st.out = s;
      $("#eOut", el).innerHTML = [s, ns].map((i) => `<option value="${i}" ${i === st.out ? "selected" : ""}>${esc(bP[i])}</option>`).join("");
    };
    el.querySelectorAll("#eX button").forEach((b) => (b.onclick = () => { st.x = b.dataset.x; refresh(); }));
    el.querySelectorAll("#eN button").forEach((b) => (b.onclick = () => { st.n = +b.dataset.n; refresh(); }));
    $("#eHow", el).onchange = (e) => { st.how = e.target.value; refresh(); };
    $("#eS", el).onchange = refresh; $("#eNS", el).onchange = refresh;
    $("#eOut", el).onchange = (e) => (st.out = +e.target.value);
    $("#eCancel", el).onclick = closeModal;
    $("#eSave", el).onclick = () => {
      const s = +$("#eS", el).value, ns = +$("#eNS", el).value, b = +$("#eB", el).value;
      if (s === ns) return toast("Striker and non-striker must be different");
      if ((st.x === "b" || st.x === "lb") && st.n === 0) return toast("Byes need at least 1 run");
      const nb = { s, ns, b, x: st.x, r: 0, xr: 0, w: null, t: ball.t, edited: Date.now() };
      if (st.x === "wd" || st.x === "b" || st.x === "lb") nb.xr = st.n; else nb.r = st.n;
      if (st.how) nb.w = { how: st.how, out: +$("#eOut", el).value, bowler: b, fielder: $("#eF", el).value === "" ? null : +$("#eF", el).value };
      inn.balls[bi] = nb;
      reconcileInnings(ii, bi === inn.balls.length - 1);
      closeModal(); commit(); toast("Ball updated");
    };
    $("#eDel", el).onclick = () => {
      if (!confirm(`Delete ball ${label}? This cannot be undone.`)) return;
      const wasLast = bi === inn.balls.length - 1;
      const [removed] = inn.balls.splice(bi, 1);
      reconcileInnings(ii, wasLast, removed);
      closeModal(); commit(); toast("Ball deleted");
    };
    refresh();
  });
}

// ======================= EDIT MATCH (during a live match) =======================
/** Scorer-only panel to change match details, players, overs and who is at the crease. */
function editMatchModal() {
  const live = curInn();
  const S = live ? computeInnings(live) : null;
  const ps = P.settings(M);
  const hidden = [0, 1].map((t) => new Set(ps.hidden[t] || []));
  const crease = live && !live.closed && M.status !== "done";

  const playerRows = (t) => M.teams[t].players.map((n, i) => `
    <div class="ed-player"><span class="muted ed-num">${i + 1}</span><input data-p="${t}:${i}" value="${esc(n)}" autocapitalize="words">
      <button type="button" class="chip ${hidden[t].has(i) ? "on" : ""}" data-hidep="${t}:${i}" title="Hide this name publicly">${hidden[t].has(i) ? "🙈 Hidden" : "Hide"}</button></div>`).join("");
  const sel = (id, list, names, cur) => `<select id="${id}">${list.map((i) => `<option value="${i}" ${i === cur ? "selected" : ""}>${esc(names[i])}</option>`).join("")}</select>`;

  let creaseHtml = "";
  if (crease) {
    const bP = M.teams[live.bat].players, wP = M.teams[live.bowl].players;
    const gone = (i) => S.bat[i]?.out && S.bat[i].out.how !== "Retired";
    const canBat = bP.map((_, i) => i).filter((i) => !gone(i));
    creaseHtml = `<h3 style="margin-top:16px">At the crease now</h3>
      <div class="grid2" style="gap:8px">
        <div><label>Striker</label>${sel("edS", canBat, bP, live.cur.s)}</div>
        <div><label>Non-striker</label>${sel("edNS", canBat, bP, live.cur.ns)}</div>
      </div>
      <label>Bowler</label>${sel("edB", wP.map((_, i) => i), wP, live.cur.b ?? live.lastBowler)}`;
  }

  modal(`<h2>✏️ Edit match</h2>
    <p class="muted" style="font-size:13px;margin:0">Changes go live for everyone when you tap Save. To change the runs or wicket on a ball, use <b>Ball by ball</b> and tap the ball.</p>
    <label>Match title</label><input id="edTitle" value="${esc(M.title)}">
    <div class="grid2" style="gap:8px">
      <div><label>Overs per innings</label><input id="edOvers" type="number" min="1" max="100" value="${M.overs}"></div>
      <div><label>Players per side</label><input id="edPer" type="number" min="2" max="20" value="${M.perSide}"></div>
    </div>
    <label>Toss / notes</label><input id="edToss" value="${esc(M.toss || "")}">
    ${creaseHtml}
    ${[0, 1].map((t) => `<h3 style="margin-top:16px">Team ${t + 1}</h3>
      <label>Team name</label><input id="edTeam${t}" value="${esc(M.teams[t].name)}">
      <label>Players (batting order)</label><div id="edPlayers${t}">${playerRows(t)}</div>
      <button type="button" class="small-btn" data-add="${t}" style="margin-top:6px">+ Add player</button>`).join("")}
    <h3 style="margin-top:16px">🔒 Privacy</h3>
    <label>Names shown to the public</label>
    <select id="edMode">${Object.entries(P.MODES).map(([k, l]) => `<option value="${k}" ${k === ps.mode ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
    <label class="check"><input type="checkbox" id="edListed" ${M.listed !== false ? "checked" : ""}> Show this match on the public home page</label>
    <div class="row" style="margin-top:16px;position:sticky;bottom:-18px;background:var(--card);padding:10px 0"><button id="edCancel">Cancel</button><span class="spacer"></span><button class="primary" id="edSave">Save changes</button></div>
  `, (el) => {
    const bindHide = () => el.querySelectorAll("[data-hidep]").forEach((b) => (b.onclick = () => {
      const [t, i] = b.dataset.hidep.split(":").map(Number);
      hidden[t].has(i) ? hidden[t].delete(i) : hidden[t].add(i);
      b.classList.toggle("on", hidden[t].has(i)); b.textContent = hidden[t].has(i) ? "🙈 Hidden" : "Hide";
    }));
    bindHide();
    el.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => {
      const t = +b.dataset.add, box = $("#edPlayers" + t, el), i = box.querySelectorAll("[data-p]").length;
      box.insertAdjacentHTML("beforeend", `<div class="ed-player"><span class="muted ed-num">${i + 1}</span><input data-p="${t}:${i}" value="" placeholder="New player" autocapitalize="words"><button type="button" class="chip" data-hidep="${t}:${i}">Hide</button></div>`);
      bindHide(); box.querySelector(`[data-p="${t}:${i}"]`).focus();
    }));
    $("#edCancel", el).onclick = closeModal;
    $("#edSave", el).onclick = () => {
      const overs = parseInt($("#edOvers", el).value), per = parseInt($("#edPer", el).value);
      if (!(overs >= 1)) return toast("Overs must be at least 1");
      if (!(per >= 2)) return toast("Players per side must be at least 2");
      // collect player names; blank existing names fall back to "Player N", blank new rows are dropped
      const teams = [0, 1].map((t) => {
        const vals = [...el.querySelectorAll(`[data-p^="${t}:"]`)].map((i) => i.value.trim());
        const out = [];
        vals.forEach((v, i) => { if (i < M.teams[t].players.length) out.push(v || `Player ${i + 1}`); else if (v) out.push(v); });
        return out;
      });
      if (crease) {
        const s = +$("#edS", el).value, ns = +$("#edNS", el).value;
        if (s === ns) return toast("Striker and non-striker must be different");
      }
      const legal = live ? S.legal : 0;
      if (live && !live.closed && overs * 6 <= legal && !confirm(`${oversStr(legal)} overs have already been bowled, so ${overs} overs will end this innings now. Continue?`)) return;

      M.title = $("#edTitle", el).value.trim() || M.title;
      M.toss = $("#edToss", el).value.trim();
      M.overs = overs; M.perSide = per;
      [0, 1].forEach((t) => { M.teams[t].name = $("#edTeam" + t, el).value.trim() || M.teams[t].name; M.teams[t].players = teams[t]; });
      M.privacy = { mode: $("#edMode", el).value, hidden: [0, 1].map((t) => [...hidden[t]].filter((i) => i < teams[t].length).sort((a, b) => a - b)) };
      M.listed = $("#edListed", el).checked;
      if (crease) {
        live.cur.s = +$("#edS", el).value; live.cur.ns = +$("#edNS", el).value; live.cur.b = +$("#edB", el).value;
        for (const p of [live.cur.s, live.cur.ns]) if (!live.order.includes(p)) live.order.push(p);
      }
      setLocalNames(M.teams);
      if (M.innings.length) reconcileInnings(M.innings.length - 1, false); // re-check innings end, target and result
      addRecent(MID, M.title);
      closeModal(); commit(); toast("Match updated");
    };
  });
}
