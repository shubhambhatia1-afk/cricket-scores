// Cricket Scorer — client. Plain JS, no build step.
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const app = $("#app");
const params = new URLSearchParams(location.search);
const MID = (params.get("m") || "").toUpperCase();
const VIEW = params.get("view");

let M = null;            // match data
let isScorer = false;
let pin = null;
let tab = "live";
let mod = "";            // pending extra modifier: wd | nb | b | lb
let saving = 0;
let ws = null;
let pendingNotify = null; // notifications to send with the next save
const BR = Object.assign({ appName: "Cricket Scorer", schoolName: "", tagline: "", logo: "", motto: "", shortenSurnamesByDefault: true }, window.BRAND || {});
(function applyBrand() {
  if (BR.logo) { const l = $("#brandLogo"); l.src = BR.logo; l.hidden = false; $("#brandName").textContent = BR.appName; }
  else $("#brandName").textContent = "🏏 " + BR.appName;
  if (VIEW === "embed") document.body.classList.add("embed");
})();
/** "Sam Jones" -> "Sam J." (keeps single names and already-short names as they are) */
function shortName(n) { const p = n.trim().split(/\s+/); return p.length < 2 ? n.trim() : `${p.slice(0, -1).join(" ")} ${p[p.length - 1][0].toUpperCase()}.`; }
// ---------- student-name privacy ----------
// Full names live only in this browser (the scorer's device). Everything sent to the server is the public version.
const P = window.CricketPrivacy;
function localNames() { try { return JSON.parse(localStorage.getItem("names_" + MID) || "null"); } catch { return null; } }
function setLocalNames(teams) { try { localStorage.setItem("names_" + MID, JSON.stringify(teams.map((t) => t.players.slice()))); } catch {} }
/** On the scorer's own screen, swap the public names back for the full ones kept on this device. */
function overlayLocalNames(d) {
  const L = localNames();
  if (!d || !L || VIEW || !isScorer) return d;
  d.teams.forEach((t, i) => { if (L[i]) t.players = t.players.map((n, k) => L[i][k] ?? n); });
  return d;
}
/** Run fn while M shows public names (used for anything that leaves the device, e.g. notifications). */
function withPublicNames(fn) {
  const keep = M.teams.map((t) => t.players);
  const pub = P.publicData(M);
  M.teams.forEach((t, i) => (t.players = pub.teams[i].players));
  try { return fn(); } finally { M.teams.forEach((t, i) => (t.players = keep[i])); }
}
function timeAgo(t) { const s = (Date.now() - t) / 1000; if (s < 90) return "just now"; if (s < 3600) return Math.round(s / 60) + " min ago"; if (s < 86400) return Math.round(s / 3600) + " h ago"; return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" }); }

// ---------- utils ----------
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), 2200);
}
function oversStr(balls) { return Math.floor(balls / 6) + "." + (balls % 6); }
function rate(runs, balls) { return balls ? ((runs * 6) / balls).toFixed(2) : "0.00"; }
function genId() { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s = ""; for (let i = 0; i < 6; i++) s += a[Math.floor(Math.random() * a.length)]; return s; }
function recent() { try { return JSON.parse(localStorage.getItem("recent") || "[]"); } catch { return []; } }
function addRecent(id, title) {
  try { const r = recent().filter((x) => x.id !== id); r.unshift({ id, title }); localStorage.setItem("recent", JSON.stringify(r.slice(0, 15))); } catch {}
}
function getPin(id) { try { return localStorage.getItem("pin_" + id); } catch { return null; } }
function setPin(id, p) { try { localStorage.setItem("pin_" + id, p); } catch {} }

function modal(html, onMount) {
  $("#modalCard").innerHTML = html; $("#modal").classList.remove("hidden");
  onMount && onMount($("#modalCard"));
}
function closeModal() { $("#modal").classList.add("hidden"); }
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

// ---------- stats engine ----------
const isLegal = (b) => b.x !== "wd" && b.x !== "nb";
const ballTotal = (b) => b.r + (b.x === "wd" || b.x === "nb" ? 1 : 0) + (b.xr || 0);
const bowlerRuns = (b) => b.r + (b.x === "wd" || b.x === "nb" ? 1 + (b.x === "wd" ? b.xr || 0 : 0) : 0);
const bowlerWicket = (b) => b.w && !["Run out", "Retired"].includes(b.w.how);

function ballLabel(b) {
  let t;
  if (b.x === "wd") t = (1 + (b.xr || 0) > 1 ? 1 + b.xr : "") + "Wd";
  else if (b.x === "nb") t = "Nb" + (b.r ? "+" + b.r : "");
  else if (b.x === "b") t = b.xr + "B";
  else if (b.x === "lb") t = b.xr + "Lb";
  else t = b.r === 0 ? "•" : String(b.r);
  if (b.w) t = "W" + (ballTotal(b) ? "+" + ballTotal(b) : "");
  return t;
}
function ballClass(b) {
  if (b.w) return "w";
  if (b.x) return "x";
  if (b.r === 4) return "b4";
  if (b.r === 6) return "b6";
  if (b.r === 0) return "dot";
  return "";
}

function computeInnings(inn) {
  const S = { total: 0, wkts: 0, legal: 0, ext: { wd: 0, nb: 0, b: 0, lb: 0 }, bat: {}, bowl: {}, bowlOrder: [], overs: [], fow: [], pship: { r: 0, b: 0 } };
  const batter = (i) => (S.bat[i] ||= { r: 0, b: 0, f: 0, s: 0, out: null });
  const bowler = (i) => { if (!S.bowl[i]) { S.bowl[i] = { balls: 0, r: 0, w: 0, m: 0, wd: 0, nb: 0, dots: 0 }; S.bowlOrder.push(i); } return S.bowl[i]; };
  for (const i of inn.order) batter(i);
  let over = null;
  for (const b of inn.balls) {
    const ov = Math.floor(S.legal / 6);
    if (!over || over.n !== ov) { over = { n: ov, bowler: b.b, balls: [], runs: 0, wk: 0, conceded: 0 }; S.overs.push(over); }
    over.balls.push(b);
    const tot = ballTotal(b);
    S.total += tot; over.runs += tot;
    S.pship.r += tot;
    const bt = batter(b.s), bw = bowler(b.b);
    if (b.x !== "wd") { bt.b++; S.pship.b++; }
    bt.r += b.r;
    if (b.r === 4 && !b.x?.match(/^(b|lb)$/)) bt.f++;
    if (b.r === 6) bt.s++;
    if (b.x === "wd") S.ext.wd += 1 + (b.xr || 0);
    else if (b.x === "nb") S.ext.nb += 1;
    else if (b.x === "b") S.ext.b += b.xr;
    else if (b.x === "lb") S.ext.lb += b.xr;
    if (b.x === "wd") bw.wd += 1 + (b.xr || 0);
    if (b.x === "nb") bw.nb += 1;
    const br = bowlerRuns(b);
    bw.r += br; over.conceded += br;
    if (isLegal(b)) { S.legal++; bw.balls++; if (tot === 0) bw.dots++; }
    if (b.w) {
      S.wkts++; over.wk++;
      if (bowlerWicket(b)) bw.w++;
      batter(b.w.out).out = b.w;
      S.fow.push({ n: S.wkts, score: S.total, out: b.w.out, over: oversStr(S.legal) });
      S.pship = { r: 0, b: 0 };
    }
    if (isLegal(b) && S.legal % 6 === 0 && over.balls.filter(isLegal).length === 6 && over.conceded === 0) bowler(over.bowler).m++;
  }
  S.extras = S.ext.wd + S.ext.nb + S.ext.b + S.ext.lb;
  return S;
}

function howOut(w, M, inn) {
  if (!w) return "not out";
  const bowlName = M.teams[inn.bowl].players[w.bowler] ?? "";
  const f = w.fielder != null && w.fielder !== "" ? M.teams[inn.bowl].players[w.fielder] : "";
  switch (w.how) {
    case "Bowled": return "b " + bowlName;
    case "Caught": return (f && f !== bowlName ? "c " + f + " " : "c & ") + "b " + bowlName;
    case "LBW": return "lbw b " + bowlName;
    case "Stumped": return "st " + (f || "wk") + " b " + bowlName;
    case "Hit wicket": return "hit wicket b " + bowlName;
    case "Run out": return "run out" + (f ? " (" + f + ")" : "");
    default: return w.how.toLowerCase();
  }
}

function target() { return M.innings.length > 1 ? computeInnings(M.innings[0]).total + 1 : null; }
function maxWkts(inn) { return Math.min(M.perSide, M.teams[inn.bat].players.length) - 1; }

function inningsOver(inn, S) {
  if (S.wkts >= maxWkts(inn)) return "All out";
  if (S.legal >= M.overs * 6) return "Overs complete";
  const idx = M.innings.indexOf(inn);
  if (idx === 1 && S.total >= target()) return "Target reached";
  return null;
}

function resultText() {
  if (M.innings.length < 2) return "";
  const A = computeInnings(M.innings[0]), B = computeInnings(M.innings[1]);
  const i2 = M.innings[1];
  if (B.total >= A.total + 1) { const w = maxWkts(i2) - B.wkts; return `${M.teams[i2.bat].name} won by ${w} wicket${w === 1 ? "" : "s"}`; }
  if (!i2.closed) return "";
  if (B.total === A.total) return "Match tied";
  const r = A.total - B.total; return `${M.teams[i2.bowl].name} won by ${r} run${r === 1 ? "" : "s"}`;
}

// ---------- persistence / sync ----------
async function save() {
  if (!isScorer) return;
  saving++;
  const notify = pendingNotify; pendingNotify = null;
  try {
    const res = await fetch("/api/match/" + MID, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin, data: P.publicData(M), notify }) });
    if (!res.ok) { const j = await res.json().catch(() => ({})); toast(j.error || "Save failed"); }
  } catch { toast("Offline — will retry on next change"); }
  finally { saving--; }
}
function commit() { render(); save(); }

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/api/match/${MID}/ws`);
  const sync = $("#sync");
  ws.onopen = () => { sync.textContent = "● live"; sync.className = "sync on"; };
  ws.onclose = () => { sync.textContent = "● reconnecting"; sync.className = "sync off"; setTimeout(connect, 2000); };
  ws.onmessage = (e) => {
    if (e.data === "pong") return;
    const msg = JSON.parse(e.data);
    if (msg.type === "deleted") {
      M = null; isScorer = false; ws.onclose = null;
      try { localStorage.removeItem("pin_" + MID); localStorage.removeItem("names_" + MID); localStorage.setItem("recent", JSON.stringify(recent().filter((x) => x.id !== MID))); } catch {}
      app.innerHTML = `<div class="card"><h2>This match has been removed</h2><p class="muted">The scorer deleted it.</p><a class="btn" href="/">See all matches</a></div>`;
      return;
    }
    if (msg.type === "state") {
      if (saving && isScorer) return; // our own write is in flight
      if (!msg.data && !M) { M = null; render(); return; }
      if (msg.data && (!M || (msg.data.updatedAt || 0) >= (M.updatedAt || 0))) { M = overlayLocalNames(msg.data); render(); }
    }
  };
  clearInterval(connect._p); connect._p = setInterval(() => ws.readyState === 1 && ws.send("ping"), 25000);
}

// ---------- home ----------
function hubItem(x) {
  const badge = x.status === "live" ? `<span class="pill live">● LIVE</span>` : x.status === "result" ? `<span class="pill">Result</span>` : `<span class="pill soon">Upcoming</span>`;
  return `<div class="hub-row"><a class="hub-item" href="/?m=${esc(x.id)}" ${VIEW === "embed" ? 'target="_blank" rel="noopener"' : ""}>
    <div class="hub-top">${badge}<span class="hub-title">${esc(x.title)}</span><span class="muted hub-time">${timeAgo(x.updatedAt)}</span></div>
    <div class="hub-line">${esc(x.line || "")}</div></a>${manageMode ? `<button class="hub-del danger" data-del="${esc(x.id)}" data-title="${esc(x.title)}" title="Delete this match">🗑 Delete</button>` : ""}</div>`;
}
async function loadHub() {
  const el = $("#hubList"); if (!el) return;
  try {
    const { matches } = await fetch("/api/matches").then((r) => r.json());
    el.innerHTML = matches.length ? matches.map(hubItem).join("") : `<p class="muted">No matches yet. Check back on match day!</p>`;
    el.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => deleteMatchModal(b.dataset.del, b.dataset.title, loadHub)));
  } catch { el.innerHTML = `<p class="muted">Couldn't load matches — check your connection.</p>`; }
}
/**
 * PIN box: opens the number pad by default, with a button to switch to a full keyboard (the admin PIN has letters).
 * Auto-capitalise/autocorrect are off so phones don't change what's typed.
 */
function pinInput(id, value = "", extra = "") {
  return `<div class="pinrow"><input id="${id}" class="pin" inputmode="numeric" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" value="${esc(value)}" ${extra}><button type="button" class="kbd-toggle" data-for="${id}">ABC</button></div>`;
}
function bindPinToggles(root) {
  root.querySelectorAll(".kbd-toggle").forEach((b) => (b.onclick = () => {
    const i = root.querySelector("#" + b.dataset.for);
    const toText = i.inputMode !== "text";
    i.blur(); i.inputMode = toText ? "text" : "numeric"; b.textContent = toText ? "123" : "ABC";
    setTimeout(() => i.focus(), 50); // re-focus so the phone swaps keyboards
  }));
}
let manageMode = false;
/** Ask for the PIN, then delete a match for everyone. Used from the home page and from inside a match. */
function deleteMatchModal(id, title, after) {
  const saved = getPin(id) || "";
  modal(`<h2>Delete match?</h2>
    <p><b>${esc(title || id)}</b> will be removed from the website for everyone, including its scorecard, charts and alerts. This can't be undone.</p>
    <label>Scorer PIN for this match${saved ? " (filled in from this device)" : ""}</label>${pinInput("dPin", saved)}
    <p class="muted" style="font-size:13px;margin:6px 0 0">Forgotten it? The site admin PIN also works, if one has been set up.</p>
    <div class="row" style="margin-top:14px"><button id="dCancel">Cancel</button><span class="spacer"></span><button class="primary danger-fill" id="dOk">Delete match</button></div>`, (el) => {
    bindPinToggles(el);
    $("#dCancel", el).onclick = closeModal;
    $("#dOk", el).onclick = async () => {
      const res = await fetch("/api/match/" + id, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: $("#dPin", el).value.trim() }) }).catch(() => null);
      if (!res || !res.ok) return toast(res && res.status === 403 ? "Wrong PIN — match not deleted" : res && res.status === 429 ? "Too many wrong PINs. Try again in 10 minutes." : "Couldn't delete — check your connection");
      try { localStorage.removeItem("pin_" + id); localStorage.removeItem("names_" + id); localStorage.setItem("recent", JSON.stringify(recent().filter((x) => x.id !== id))); } catch {}
      closeModal(); toast("Match deleted"); after && after();
    };
  });
}
function renderHome() {
  $("#matchInfo").textContent = "";
  $("#sync").classList.add("hidden");
  const r = recent();
  const list = `<div class="card"><div class="row" style="margin-bottom:6px"><h2 style="margin:0">Live &amp; recent matches</h2><span class="spacer"></span><button id="hubRefresh" title="Refresh">↻</button></div><div id="hubList" class="hub"><p class="muted">Loading…</p></div>${VIEW === "embed" ? "" : `<div class="row" style="margin-top:10px"><span class="spacer"></span><button id="hubManage" class="small-btn">${manageMode ? "Done" : "🗑 Delete past matches"}</button></div>`}</div>`;
  clearInterval(renderHome._t); renderHome._t = setInterval(loadHub, 20000);
  if (VIEW === "embed") { app.innerHTML = list; loadHub(); $("#hubRefresh").onclick = loadHub; return; }
  app.innerHTML = `
  <div class="hero">
    ${BR.logo ? `<img src="${esc(BR.logo)}" alt="${esc(BR.schoolName)} logo">` : ""}
    <div><h1>${esc(BR.appName)}</h1><p>${esc(BR.tagline)}</p>${BR.motto ? `<span class="motto">${esc(BR.motto)}</span>` : ""}</div>
  </div>
  ${list}
  <details class="card scorer-tools"><summary><b>Scorers:</b> start or open a match</summary>
  <div class="grid2" style="margin-top:12px">
    <div class="card">
      <h2>New match</h2>
      <p class="muted">Create a match, set a scorer PIN, then share the link. Anyone with the link can watch live; only someone with the PIN can score.</p>
      <label>Match title</label><input id="nTitle" placeholder="e.g. Staff XI v Students XI">
      <label>Scorer PIN (keep it private)</label>${pinInput("nPin", "", 'placeholder="e.g. 4821"')}
      <div class="row" style="margin-top:12px"><button class="primary" id="nGo">Create match</button></div>
    </div>
    <div class="card">
      <h2>Open a match</h2>
      <label>Match code</label><input id="jCode" placeholder="6-letter code" style="text-transform:uppercase">
      <div class="row" style="margin-top:12px"><button id="jGo">Open</button></div>
      ${r.length ? `<h3 style="margin-top:18px">Opened on this device</h3><div class="list">${r.map((x) => `<a href="/?m=${esc(x.id)}">${esc(x.title || "Match")} <span class="badge">${esc(x.id)}</span></a>`).join("")}</div>` : ""}
    </div>
  </div></details>
  <div class="card qr-card"><div class="qr-mini">${qrSvg(location.origin + "/")}</div><div><h3>Share with parents</h3><p class="muted" style="margin:0 0 10px">Every match appears at <b>${esc(location.host)}</b> automatically. Scan, print or download the QR code.</p><a class="btn" href="/?view=qr">🖨 Printable QR poster</a></div></div>`;
  loadHub(); $("#hubRefresh").onclick = loadHub;
  $("#hubManage").onclick = () => { manageMode = !manageMode; renderHome(); };
  $("#nGo").onclick = async () => {
    const title = $("#nTitle").value.trim() || "Cricket match";
    const p = $("#nPin").value.trim();
    if (p.length < 3) return toast("Choose a PIN of at least 3 characters");
    const id = genId();
    const data = {
      id, title, status: "setup", overs: 20, perSide: 11,
      teams: [{ name: "Team A", players: [] }, { name: "Team B", players: [] }],
      battingFirst: 0, toss: "", innings: [], createdAt: Date.now(), listed: true, privacy: { mode: BR.shortenSurnamesByDefault === false ? "full" : "initial", hidden: [[], []] },
    };
    const res = await fetch("/api/match/" + id, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: p, data }) });
    if (!res.ok) return toast("Could not create match");
    setPin(id, p); addRecent(id, title);
    location.href = "/?m=" + id;
  };
  bindPinToggles(app);
  $("#jGo").onclick = () => { const c = $("#jCode").value.trim().toUpperCase(); if (c) location.href = "/?m=" + c; };
}

// ---------- setup ----------
function renderSetup() {
  if (!isScorer) {
    app.innerHTML = `<div class="card"><h2>${esc(M.title)}</h2><p class="muted">The scorer is still setting up teams. This page will update automatically.</p></div>${teamsCard()}`;
    return;
  }
  const t = M.teams;
  app.innerHTML = `
  <div class="card">
    <h2>Match setup</h2>
    <div class="grid2">
      <div><label>Title</label><input id="sTitle" value="${esc(M.title)}"></div>
      <div class="row" style="gap:10px">
        <div style="flex:1"><label>Overs per innings</label><input id="sOvers" type="number" min="1" max="100" value="${M.overs}"></div>
        <div style="flex:1"><label>Players per side</label><input id="sPer" type="number" min="2" max="15" value="${M.perSide}"></div>
      </div>
    </div>
  </div>
  <div class="grid2">
    ${[0, 1].map((i) => `
    <div class="card">
      <label>Team ${i + 1} name</label><input id="tName${i}" value="${esc(t[i].name)}">
      <label>Players — one per line, in batting order</label>
      <textarea id="tPlayers${i}" placeholder="Player 1&#10;Player 2&#10;...">${esc(t[i].players.join("\n"))}</textarea>
    </div>`).join("")}
  </div>
  <div class="card privacy-box">
    <h3>🔒 Student privacy</h3>
    <p class="muted" style="margin:0 0 4px;font-size:14px">Full names stay on <b>this device only</b> so you can score with them. The website, Facebook previews, the big screen and notifications only ever get the version below.</p>
    <label>Names shown to parents and the public</label>
    <select id="sNameMode">${Object.entries(P.MODES).map(([k, l]) => `<option value="${k}" ${k === P.settings(M).mode ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
    <div id="fullWarn" class="warn hidden">⚠️ Full names will be visible to anyone with the link, including on Facebook. Only use this if every student has media consent.</div>
    <label>Don't publish a student's name at all (e.g. not on the media-consent list) — tap to hide. They'll show as "Player 3".</label>
    <div id="hideList"></div>
    <div id="pubPreview" class="pub-preview"></div>
  </div>
  <div class="card">
    <div class="grid2">
      <div><label>Batting first</label><select id="sBat"><option value="0">Team 1</option><option value="1">Team 2</option></select></div>
      <div><label>Toss / notes (optional)</label><input id="sToss" value="${esc(M.toss)}" placeholder="e.g. Team 1 won the toss and elected to bat"></div>
    </div>
    <label class="check"><input type="checkbox" id="sListed" ${M.listed !== false ? "checked" : ""}> Show this match on the public home page</label>
    <div class="row" style="margin-top:14px"><button id="sSave">Save draft</button><span class="spacer"></span><button class="primary" id="sStart">Start match ▸</button></div>
  </div>`;
  $("#sBat").value = String(M.battingFirst);
  // privacy panel: hidden students tracked by team + name so editing the list keeps the right people hidden
  const ps = P.settings(M);
  const hiddenSet = new Set();
  M.teams.forEach((t, ti) => (ps.hidden[ti] || []).forEach((i) => t.players[i] != null && hiddenSet.add(ti + "|" + t.players[i])));
  const listFor = (i) => $("#tPlayers" + i).value.split("\n").map((s) => s.trim()).filter(Boolean);
  const hiddenIdx = (ti, names) => names.map((n, i) => (hiddenSet.has(ti + "|" + n) ? i : -1)).filter((i) => i >= 0);
  const drawPrivacy = () => {
    const mode = $("#sNameMode").value;
    $("#fullWarn").classList.toggle("hidden", mode !== "full");
    $("#hideList").innerHTML = [0, 1].map((ti) => {
      const names = listFor(ti);
      const tn = $("#tName" + ti).value.trim() || "Team " + (ti + 1);
      return names.length ? `<div class="hide-team"><b>${esc(tn)}</b><div class="chips">${names.map((n) => `<button type="button" class="chip ${hiddenSet.has(ti + "|" + n) ? "on" : ""}" data-hide="${ti}|${esc(n)}">${hiddenSet.has(ti + "|" + n) ? "🙈 " : ""}${esc(n)}</button>`).join("")}</div></div>` : "";
    }).join("") || `<p class="muted" style="font-size:13px">Add players above to choose who to hide.</p>`;
    $("#pubPreview").innerHTML = [0, 1].map((ti) => { const names = listFor(ti); if (!names.length) return ""; return `<div><span class="muted">Public will see (${esc($("#tName" + ti).value.trim() || "Team " + (ti + 1))}):</span> ${esc(P.publicNames(names, mode, hiddenIdx(ti, names)).join(", "))}</div>`; }).join("");
    $("#hideList").querySelectorAll("[data-hide]").forEach((b) => (b.onclick = () => { const k = b.dataset.hide; hiddenSet.has(k) ? hiddenSet.delete(k) : hiddenSet.add(k); drawPrivacy(); }));
  };
  [0, 1].forEach((i) => { $("#tPlayers" + i).addEventListener("input", drawPrivacy); $("#tName" + i).addEventListener("input", drawPrivacy); });
  $("#sNameMode").onchange = drawPrivacy;
  drawPrivacy();
  const read = () => {
    M.title = $("#sTitle").value.trim() || M.title;
    M.overs = Math.max(1, parseInt($("#sOvers").value) || 20);
    M.perSide = Math.max(2, parseInt($("#sPer").value) || 11);
    for (const i of [0, 1]) {
      M.teams[i].name = $("#tName" + i).value.trim() || "Team " + (i + 1);
      M.teams[i].players = $("#tPlayers" + i).value.split("\n").map((s) => s.trim()).filter(Boolean);
    }
    M.battingFirst = +$("#sBat").value; M.toss = $("#sToss").value.trim();
    M.listed = $("#sListed").checked;
    M.privacy = { mode: $("#sNameMode").value, hidden: [0, 1].map((ti) => hiddenIdx(ti, M.teams[ti].players)) };
    delete M.shortNames;
    setLocalNames(M.teams);
    addRecent(MID, M.title);
  };
  $("#sSave").onclick = () => { read(); save(); toast("Saved"); };
  $("#sStart").onclick = () => {
    read();
    for (const i of [0, 1]) {
      const need = M.perSide;
      // pad with placeholder names so a quick game can start fast
      while (M.teams[i].players.length < need) M.teams[i].players.push(`Player ${M.teams[i].players.length + 1}`);
    }
    M.status = "live";
    M.innings = [newInnings(M.battingFirst)];
    commit();
  };
}
function newInnings(bat) { return { bat, bowl: 1 - bat, balls: [], order: [], cur: { s: null, ns: null, b: null }, closed: false }; }

// ---------- scoring actions ----------
function curInn() { return M.innings[M.innings.length - 1]; }

function addBall(r, x = "", xr = 0, w = null) {
  const inn = curInn();
  const { s, ns, b } = inn.cur;
  const ball = { s, ns, b, r, x, xr, w, t: Date.now() };
  const before = computeInnings(inn);
  inn.balls.push(ball);
  const S = computeInnings(inn);
  const c = creaseAfter(ball, S.legal);
  if (c.b == null) inn.lastBowler = b;
  inn.cur = c;
  const end = inningsOver(inn, S);
  if (end) { inn.closed = true; inn.endReason = end; finishCheck(); }
  pendingNotify = withPublicNames(() => buildNotes(inn, ball, before, S, end));
  mod = "";
  commit();
}

function finishCheck() {
  if (M.innings.length === 2 && curInn().closed) { M.status = "done"; M.result = resultText(); }
}

function undo() {
  const inn = curInn();
  if (!inn.balls.length) {
    if (M.innings.length === 2 && !inn.order.length) { M.innings.pop(); curInn().closed = false; delete curInn().endReason; M.status = "live"; commit(); }
    return;
  }
  const b = inn.balls.pop();
  inn.cur = { s: b.s, ns: b.ns, b: b.b };
  // remove batters that came in after this ball and have faced nothing
  const used = new Set(inn.balls.flatMap((x) => [x.s, x.ns]).concat([b.s, b.ns]));
  inn.order = inn.order.filter((i) => used.has(i));
  inn.closed = false; delete inn.endReason;
  M.status = "live"; delete M.result;
  commit();
}

function startSecond() {
  M.innings.push(newInnings(1 - M.innings[0].bat));
  commit();
}

function endInningsManually() {
  if (!confirm("End this innings now?")) return;
  const inn = curInn(), S = computeInnings(inn);
  inn.closed = true; inn.endReason = "Declared / ended";
  finishCheck();
  pendingNotify = withPublicNames(() => buildNotes(inn, null, S, S, inn.endReason));
  commit();
}

function wicketModal() {
  const inn = curInn();
  const bat = M.teams[inn.bat].players, fld = M.teams[inn.bowl].players;
  const hows = ["Bowled", "Caught", "LBW", "Run out", "Stumped", "Hit wicket", "Retired"];
  let how = "Bowled", out = inn.cur.s;
  modal(`
    <h2>Wicket</h2>
    <label>How out</label><div class="opts" id="wHow">${hows.map((h) => `<button data-h="${h}" class="${h === how ? "sel" : ""}">${h}</button>`).join("")}</div>
    <label>Batter out</label>
    <div class="opts" id="wOut">${[inn.cur.s, inn.cur.ns].map((i) => `<button data-o="${i}" class="${i === out ? "sel" : ""}">${esc(bat[i])}${i === inn.cur.s ? " *" : ""}</button>`).join("")}</div>
    <div id="wFieldWrap"><label>Fielder (optional)</label><select id="wField"><option value="">—</option>${fld.map((p, i) => `<option value="${i}">${esc(p)}</option>`).join("")}</select></div>
    <div id="wRunsWrap" class="hidden"><label>Runs completed before run out</label><select id="wRuns">${[0, 1, 2, 3].map((n) => `<option>${n}</option>`).join("")}</select></div>
    <div class="row" style="margin-top:14px"><button id="wCancel">Cancel</button><span class="spacer"></span><button class="primary" id="wOk">Confirm wicket</button></div>
  `, (el) => {
    const refresh = () => {
      el.querySelectorAll("#wHow button").forEach((b) => b.classList.toggle("sel", b.dataset.h === how));
      el.querySelectorAll("#wOut button").forEach((b) => b.classList.toggle("sel", +b.dataset.o === out));
      $("#wRunsWrap", el).classList.toggle("hidden", how !== "Run out");
      $("#wFieldWrap", el).classList.toggle("hidden", !["Caught", "Run out", "Stumped"].includes(how));
      if (how !== "Run out" && how !== "Retired") out = inn.cur.s;
    };
    el.querySelectorAll("#wHow button").forEach((b) => (b.onclick = () => { how = b.dataset.h; refresh(); }));
    el.querySelectorAll("#wOut button").forEach((b) => (b.onclick = () => { out = +b.dataset.o; if (!["Run out", "Retired"].includes(how)) how = "Run out"; refresh(); }));
    $("#wCancel", el).onclick = closeModal;
    $("#wOk", el).onclick = () => {
      const w = { how, out, bowler: inn.cur.b, fielder: $("#wField", el).value === "" ? null : +$("#wField", el).value };
      const runs = how === "Run out" ? +$("#wRuns", el).value : 0;
      closeModal();
      if (mod === "wd") addBall(0, "wd", runs, w);
      else if (mod === "nb") addBall(runs, "nb", 0, w);
      else if (mod === "b" || mod === "lb") addBall(0, mod, runs, w);
      else addBall(runs, "", 0, w);
    };
    refresh();
  });
}

function pressRun(n) {
  if (mod === "wd") addBall(0, "wd", n);
  else if (mod === "nb") addBall(n, "nb", 0);
  else if (mod === "b" || mod === "lb") { if (n === 0) return toast("Byes need at least 1 run"); addBall(0, mod, n); }
  else addBall(n);
}

// ---------- push notification content ----------
function buildNotes(inn, ball, before, S, end) {
  const idx = M.innings.indexOf(inn);
  const bat = M.teams[inn.bat], bP = bat.players, wP = M.teams[inn.bowl].players;
  const url = `/?m=${MID}`;
  const score = `${bat.name} ${S.total}/${S.wkts} (${oversStr(S.legal)} ov)`;
  const batters = [inn.cur.s, inn.cur.ns].filter((i) => i != null).map((i) => `${bP[i]} ${S.bat[i]?.r ?? 0}(${S.bat[i]?.b ?? 0})`).join(", ");
  let chase = "";
  if (idx === 1 && !end) { const need = target() - S.total, left = M.overs * 6 - S.legal; chase = `Need ${need} from ${left} ball${left === 1 ? "" : "s"} (RRR ${rate(need, left)}).`; }
  const notes = [];
  if (end) {
    if (M.status === "done") {
      const A = computeInnings(M.innings[0]);
      notes.push({ type: "innings", title: `🏆 ${M.result || resultText()}`, body: `${M.teams[M.innings[0].bat].name} ${A.total}/${A.wkts} · ${score}`, url });
    } else {
      notes.push({ type: "innings", title: `Innings over: ${score}`, body: `${end}. ${M.teams[inn.bowl].name} need ${S.total + 1} to win.`, url });
    }
  }
  if (!ball) return notes;
  const overDone = isLegal(ball) && S.legal % 6 === 0 && !end;
  const over = S.overs[S.overs.length - 1];
  const overLine = overDone ? ` End of over ${over.n + 1}: ${over.runs} off it.` : "";
  if (ball.w) {
    const o = S.bat[ball.w.out] || { r: 0, b: 0 };
    notes.push({ type: "wicket", title: `☝️ WICKET! ${bP[ball.w.out]} ${o.r}(${o.b})`, body: `${howOut(ball.w, M, inn)}. ${score}.${overLine} ${chase}`.trim(), url });
  }
  for (const m of [100, 50]) {
    const b0 = before.bat[ball.s]?.r ?? 0, b1 = S.bat[ball.s]?.r ?? 0;
    if (b0 < m && b1 >= m) { notes.push({ type: "milestone", title: `🎉 ${m === 100 ? "HUNDRED" : "FIFTY"} for ${bP[ball.s]}!`, body: `${b1} off ${S.bat[ball.s].b} balls. ${score}.`, url }); break; }
  }
  if (overDone) {
    const bw = S.bowl[over.bowler];
    notes.push({ type: "over", title: `End of over ${over.n + 1}: ${bat.name} ${S.total}/${S.wkts}`,
      body: `${over.runs} run${over.runs === 1 ? "" : "s"}${over.wk ? `, ${over.wk} wkt` : ""} off the over (${wP[over.bowler]} ${oversStr(bw.balls)}-${bw.m}-${bw.r}-${bw.w}). CRR ${rate(S.total, S.legal)}. ${batters}. ${chase}`.trim(), url });
  }
  return notes;
}

// ---------- alerts (Web Push) ----------
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
function b64uToBytes(str) { const s = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4); return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
function alertPrefs() { try { return JSON.parse(localStorage.getItem("alerts_" + MID) || "null"); } catch { return null; } }
function setAlertPrefs(p) { try { p ? localStorage.setItem("alerts_" + MID, JSON.stringify(p)) : localStorage.removeItem("alerts_" + MID); } catch {} }

async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

async function alertsModal() {
  if (!pushSupported()) {
    if (isIOS && !isStandalone()) {
      return modal(`<h2>🔔 Get alerts on your iPhone</h2>
        <p>iPhones only allow notifications from apps on the home screen. It takes 10 seconds:</p>
        <ol style="padding-left:20px;line-height:1.8">
          <li>Tap the <b>Share</b> button <span style="font-size:18px">⎋</span> (square with an arrow) in Safari</li>
          <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b></li>
          <li>Open <b>Cricket</b> from your home screen</li>
          <li>Tap <b>🔔 Alerts</b> again and allow notifications</li>
        </ol>
        <p class="muted" style="font-size:13px">Needs iOS 16.4 or later.</p>
        <div class="row"><span class="spacer"></span><button class="primary" id="aClose">Got it</button></div>`, (el) => ($("#aClose", el).onclick = closeModal));
    }
    return modal(`<h2>Notifications not available</h2><p class="muted">This browser doesn't support push notifications. Try Chrome, Edge, Firefox or Safari.</p><div class="row"><span class="spacer"></span><button id="aClose">Close</button></div>`, (el) => ($("#aClose", el).onclick = closeModal));
  }
  const sub = await currentSub();
  const saved = sub && alertPrefs();
  const prefs = saved || { over: true, wicket: true, milestone: true, innings: true };
  const labels = { over: "End of every over", wicket: "Wickets", milestone: "50s and 100s", innings: "End of innings & result" };
  const denied = Notification.permission === "denied";
  modal(`<h2>🔔 Match alerts</h2>
    <p class="muted">Get a notification on this device as the match happens, even when the app is closed.</p>
    ${Object.entries(labels).map(([k, l]) => `<label style="display:flex;gap:10px;align-items:center;color:var(--ink);font-size:15px;margin:10px 0"><input type="checkbox" data-pref="${k}" ${prefs[k] ? "checked" : ""} style="width:20px;height:20px">${l}</label>`).join("")}
    ${denied ? `<p style="color:var(--red);font-size:14px">Notifications are blocked for this site. Enable them in your device/browser settings, then try again.</p>` : ""}
    <div class="row" style="margin-top:14px">
      ${saved ? `<button class="danger" id="aOff">Turn off</button><button id="aTest">Send test</button>` : `<button id="aCancel">Cancel</button>`}
      <span class="spacer"></span>
      <button class="primary" id="aOn" ${denied ? "disabled" : ""}>${saved ? "Save" : "Turn on alerts"}</button>
    </div>`, (el) => {
    const readPrefs = () => Object.fromEntries([...el.querySelectorAll("[data-pref]")].map((c) => [c.dataset.pref, c.checked]));
    const c = $("#aCancel", el); if (c) c.onclick = closeModal;
    $("#aOn", el).onclick = async () => {
      try {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") return toast("Notifications weren't allowed");
        const reg = (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.register("/sw.js"));
        await navigator.serviceWorker.ready;
        let s = await reg.pushManager.getSubscription();
        if (!s) {
          const { pub } = await fetch("/api/vapid").then((r) => r.json());
          s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(pub) });
        }
        const p = readPrefs();
        const res = await fetch(`/api/match/${MID}/subscribe`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subscription: s.toJSON(), prefs: p }) });
        if (!res.ok) throw new Error("subscribe failed");
        setAlertPrefs(p); closeModal(); render();
        toast(saved ? "Alert settings saved" : "Alerts on — sending a test…");
        if (!saved) fetch(`/api/match/${MID}/test`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: s.endpoint }) });
      } catch (e) { console.error(e); toast("Couldn't turn on alerts: " + (e.message || e)); }
    };
    const off = $("#aOff", el);
    if (off) off.onclick = async () => {
      const s = await currentSub();
      if (s) await fetch(`/api/match/${MID}/subscribe`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: s.endpoint }) });
      setAlertPrefs(null); closeModal(); render(); toast("Alerts off for this match");
    };
    const t = $("#aTest", el);
    if (t) t.onclick = async () => {
      const s = await currentSub(); if (!s) return toast("Not subscribed");
      await fetch(`/api/match/${MID}/test`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: s.endpoint }) });
      toast("Test sent");
    };
  });
}

// ---------- rendering ----------
function teamsCard() {
  return `<div class="grid2">${M.teams.map((t) => `<div class="card"><h3>${esc(t.name)}</h3>${t.players.length ? `<ol style="margin:0;padding-left:20px">${t.players.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>` : `<p class="muted">No players yet</p>`}</div>`).join("")}</div>`;
}

function heroCard() {
  const inn = curInn(), S = computeInnings(inn), T = target();
  const idx = M.innings.length - 1;
  const bat = M.teams[inn.bat];
  let chase = "";
  if (idx === 1 && T) {
    const need = T - S.total, left = M.overs * 6 - S.legal;
    if (need > 0 && !inn.closed) chase = `<div class="target">${esc(bat.name)} need ${need} run${need === 1 ? "" : "s"} from ${left} ball${left === 1 ? "" : "s"} · RRR ${rate(need, left)}</div>`;
  }
  const res = M.status === "done" ? `<div class="target">🏆 ${esc(M.result || resultText())}</div>` : "";
  const prev = idx === 1 ? (() => { const A = computeInnings(M.innings[0]); return `<div class="muted" style="margin-bottom:6px">${esc(M.teams[M.innings[0].bat].name)} ${A.total}/${A.wkts} (${oversStr(A.legal)} ov)</div>`; })() : "";
  const lastOver = S.overs[S.overs.length - 1];
  const bP = M.teams[inn.bat].players, wP = M.teams[inn.bowl].players;
  const crease = [inn.cur.s, inn.cur.ns].map((i, k) => {
    if (i == null) return `<div class="p muted">${k ? "Non-striker" : "Striker"}: —</div>`;
    const st = S.bat[i] || { r: 0, b: 0 };
    return `<div class="p ${k === 0 ? "on" : ""}">${k === 0 ? "🏏 " : ""}<b>${esc(bP[i])}</b> ${st.r} (${st.b})</div>`;
  }).join("");
  const bw = inn.cur.b != null ? inn.cur.b : inn.lastBowler;
  const bws = bw != null ? S.bowl[bw] : null;
  return `
  <div class="card">
    ${prev}
    <div class="score-hero">
      <div><div class="muted">${esc(bat.name)} · ${idx === 0 ? "1st" : "2nd"} innings</div>
      <div class="score-big">${S.total}/${S.wkts}</div></div>
      <div class="score-sub">${oversStr(S.legal)} / ${M.overs} ov</div>
    </div>
    <div class="stats">
      <span>CRR <b>${rate(S.total, S.legal)}</b></span>
      <span>Extras <b>${S.extras}</b> <span class="muted">(wd ${S.ext.wd}, nb ${S.ext.nb}, b ${S.ext.b}, lb ${S.ext.lb})</span></span>
      <span>Partnership <b>${S.pship.r}</b> <span class="muted">(${S.pship.b})</span></span>
      ${idx === 0 && !inn.closed ? `<span class="muted">Projected <b>${Math.round(S.legal ? (S.total / S.legal) * M.overs * 6 : 0)}</b></span>` : ""}
    </div>
    ${chase}${res}
    ${inn.closed && M.status !== "done" ? `<div class="target">Innings complete — ${esc(inn.endReason || "")}. Target ${T ?? S.total + 1}</div>` : ""}
    <div style="margin-top:12px" class="crease">${crease}</div>
    ${bws ? `<div class="muted" style="font-size:14px">⚾ <b style="color:var(--ink)">${esc(wP[bw])}</b> ${oversStr(bws.balls)}-${bws.m}-${bws.r}-${bws.w}</div>` : ""}
    ${lastOver ? `<div style="margin-top:8px"><span class="muted" style="font-size:13px">Over ${lastOver.n + 1}:</span><div class="balls">${lastOver.balls.map((b) => `<span class="ball ${ballClass(b)}">${ballLabel(b)}</span>`).join("")}</div></div>` : ""}
  </div>`;
}

function scorerCard() {
  const inn = curInn();
  if (M.status === "done") return `<div class="card"><div class="row"><b>Match complete.</b><span class="spacer"></span><button id="uUndo">↶ Undo last ball</button></div></div>`;
  if (inn.closed) return `<div class="card"><div class="row"><b>Innings over.</b><span class="spacer"></span><button id="uUndo">↶ Undo</button>${M.innings.length === 1 ? `<button class="primary" id="uSecond">Start 2nd innings ▸</button>` : ""}</div></div>`;
  const bP = M.teams[inn.bat].players, wP = M.teams[inn.bowl].players;
  const S = computeInnings(inn);
  const outSet = new Set(Object.entries(S.bat).filter(([, v]) => v.out && v.out.how !== "Retired").map(([k]) => +k));
  const avail = bP.map((p, i) => i).filter((i) => !outSet.has(i) && i !== inn.cur.s && i !== inn.cur.ns && !(S.bat[i] && S.bat[i].out));
  const needs = [];
  if (inn.cur.s == null) needs.push(["s", inn.balls.length ? "New batter (striker end)" : "Opening striker", avail, bP]);
  if (inn.cur.ns == null) needs.push(["ns", inn.balls.length ? "New batter (non-striker end)" : "Opening non-striker", avail.filter((i) => !needs.length || true), bP]);
  if (inn.cur.b == null) needs.push(["b", inn.balls.length ? "Bowler for next over" : "Opening bowler", wP.map((p, i) => i).filter((i) => i !== inn.lastBowler), wP]);
  if (needs.length) {
    return `<div class="card"><h3>Select players</h3>
      ${needs.map(([k, lbl, list, names]) => `<label>${lbl}</label><select data-need="${k}"><option value="">Choose…</option>${list.map((i) => `<option value="${i}">${esc(names[i])}${k === "b" && S.bowl[i] ? ` (${oversStr(S.bowl[i].balls)}-${S.bowl[i].r}-${S.bowl[i].w})` : ""}</option>`).join("")}</select>`).join("")}
      <div class="row" style="margin-top:12px"><button id="uUndo">↶ Undo</button><span class="spacer"></span><button class="primary" id="needOk">Continue</button></div></div>`;
  }
  return `<div class="card">
    <div class="row" style="margin-bottom:10px"><h3 style="margin:0">Score this ball</h3><span class="spacer"></span>
      <button id="uSwap" title="Swap striker">⇄ Swap ends</button><button id="uBowler">Change bowler</button></div>
    ${mod ? `<div class="target" style="margin:0 0 10px">${{ wd: "Wide", nb: "No ball", b: "Byes", lb: "Leg byes" }[mod]} selected — now tap runs ${mod === "wd" ? "(extra runs ran, 0 = just the wide)" : mod === "nb" ? "(off the bat)" : "(runs ran)"}</div>` : ""}
    <div class="pad">
      ${[0, 1, 2, 3, 4, 6].map((n) => `<button data-run="${n}">${n === 0 ? "•" : n}</button>`).join("")}
      <button data-run="5" style="font-size:15px">5</button>
      <button class="wk" id="uWk">Wicket</button>
      ${["wd", "nb", "b", "lb"].map((m) => `<button class="mod ${mod === m ? "on" : ""}" data-mod="${m}">${{ wd: "Wide", nb: "No ball", b: "Bye", lb: "Leg bye" }[m]}</button>`).join("")}
    </div>
    <div class="row" style="margin-top:12px"><button id="uUndo">↶ Undo last ball</button><span class="spacer"></span><button class="danger" id="uEnd">End innings</button></div>
  </div>`;
}

function battingTable(inn, S) {
  const P = M.teams[inn.bat].players;
  const rows = inn.order.map((i) => {
    const b = S.bat[i] || { r: 0, b: 0, f: 0, s: 0 };
    const at = !inn.closed && (i === inn.cur.s || i === inn.cur.ns);
    return `<tr class="${at ? "atcrease" : ""}"><td>${esc(P[i])}${i === inn.cur.s && !inn.closed ? " *" : ""}<span class="how">${esc(howOut(b.out, M, inn))}</span></td><td><b>${b.r}</b></td><td>${b.b}</td><td>${b.f}</td><td>${b.s}</td><td>${b.b ? ((b.r * 100) / b.b).toFixed(1) : "-"}</td></tr>`;
  }).join("");
  const dnb = P.map((p, i) => i).filter((i) => !inn.order.includes(i)).map((i) => esc(P[i]));
  return `<table><thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="muted">No batters yet</td></tr>`}
    <tr><td>Extras <span class="how">wd ${S.ext.wd}, nb ${S.ext.nb}, b ${S.ext.b}, lb ${S.ext.lb}</span></td><td><b>${S.extras}</b></td><td colspan="4"></td></tr>
    <tr><td><b>Total</b> <span class="how">${S.wkts} wkts, ${oversStr(S.legal)} ov, RR ${rate(S.total, S.legal)}</span></td><td><b>${S.total}</b></td><td colspan="4"></td></tr></tbody></table>
    ${dnb.length && inn.order.length ? `<p class="muted" style="font-size:13px">Yet to bat: ${dnb.join(", ")}</p>` : ""}
    ${S.fow.length ? `<p class="muted" style="font-size:13px"><b>Fall of wickets:</b> ${S.fow.map((f) => `${f.score}-${f.n} (${esc(P[f.out])}, ${f.over})`).join(", ")}</p>` : ""}`;
}

function bowlingTable(inn, S) {
  const P = M.teams[inn.bowl].players;
  const rows = S.bowlOrder.map((i) => { const b = S.bowl[i]; return `<tr class="${i === inn.cur.b && !inn.closed ? "atcrease" : ""}"><td>${esc(P[i])}</td><td>${oversStr(b.balls)}</td><td>${b.m}</td><td>${b.r}</td><td><b>${b.w}</b></td><td>${rate(b.r, b.balls)}</td><td>${b.dots}</td><td>${b.wd}</td><td>${b.nb}</td></tr>`; }).join("");
  return `<table><thead><tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th><th>0s</th><th>Wd</th><th>Nb</th></tr></thead><tbody>${rows || `<tr><td colspan="9" class="muted">No overs bowled yet</td></tr>`}</tbody></table>`;
}

function oversList(inn, S) {
  const P = M.teams[inn.bowl].players;
  const ii = M.innings.indexOf(inn);
  const pos = new Map(inn.balls.map((b, i) => [b, i]));
  let cum = 0;
  const items = S.overs.map((o) => { cum += o.runs; return { o, cum }; }).reverse();
  return `<div class="overlist">${items.map(({ o, cum }) => `<div class="ov"><div class="n">Over ${o.n + 1}<br><span style="font-size:11px">${esc(P[o.bowler])}</span></div><div class="balls">${o.balls.map((b) => isScorer ? `<button class="ball ${ballClass(b)}${b.edited ? " edited" : ""}" data-edit="${ii}:${pos.get(b)}" title="Edit — ${esc(M.teams[inn.bat].players[b.s])}">${ballLabel(b)}</button>` : `<span class="ball ${ballClass(b)}" title="${esc(M.teams[inn.bat].players[b.s])}">${ballLabel(b)}</span>`).join("")}</div><div class="t">${o.runs} run${o.runs === 1 ? "" : "s"}${o.wk ? ", " + o.wk + "w" : ""}<br><span class="muted">${cum}</span></div></div>`).join("") || `<p class="muted">No balls bowled yet</p>`}</div>`;
}

function renderMatch() {
  $("#matchInfo").textContent = `${M.title} · ${M.teams[0].name} v ${M.teams[1].name} · code ${MID}`;
  document.title = M.title + " — " + BR.appName;
  if (M.status === "setup") return renderSetup();
  const tabs = [["live", "Live"], ["card", "Scorecard"], ["overs", "Ball by ball"], ["charts", "Charts"], ["teams", "Teams"]];
  let body = "";
  if (tab === "live") {
    const inn = curInn(), S = computeInnings(inn);
    body = heroCard() + (isScorer ? scorerCard() : "") +
      `<div class="grid2"><div class="card"><h3>Batting</h3>${battingTable(inn, S)}</div><div class="card"><h3>Bowling</h3>${bowlingTable(inn, S)}</div></div>`;
  } else if (tab === "card") {
    body = (isScorer ? `<p class="muted" style="margin:0 0 10px;font-size:14px">✏️ To fix a score, go to <b>Ball by ball</b> and tap the ball. For names, overs or teams use <b>Edit match</b>.</p>` : "") +
      (M.status === "done" ? `<div class="card target">🏆 ${esc(M.result || resultText())}</div>` : "") +
      M.innings.map((inn, k) => { const S = computeInnings(inn); return `<div class="card"><h2>${esc(M.teams[inn.bat].name)} — ${k ? "2nd" : "1st"} innings <span class="muted" style="font-weight:400">${S.total}/${S.wkts} (${oversStr(S.legal)} ov)</span></h2>${battingTable(inn, S)}<h3 style="margin-top:16px">Bowling — ${esc(M.teams[inn.bowl].name)}</h3>${bowlingTable(inn, S)}</div>`; }).join("");
  } else if (tab === "charts") {
    body = chartsTab();
  } else if (tab === "overs") {
    body = (isScorer ? `<p class="muted" style="margin:0 0 10px">✏️ Tap any ball to correct it.</p>` : "") + M.innings.slice().reverse().map((inn) => { const S = computeInnings(inn); return `<div class="card"><h3>${esc(M.teams[inn.bat].name)} innings</h3>${oversList(inn, S)}</div>`; }).join("");
  } else body = teamsCard();
  const share = `${location.origin}/?m=${MID}`;
  app.innerHTML = `
    <div class="row" style="margin-bottom:12px">
      <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "active" : ""}">${l}</button>`).join("")}</div>
      <span class="spacer"></span>
      <a class="btn" href="/?m=${esc(MID)}&view=tv" target="_blank" rel="noopener" title="Big-screen scoreboard for a TV or projector">📺 Big screen</a>
      <button id="alertBtn">${alertPrefs() ? "🔔 On" : "🔔 Alerts"}</button>
      <button id="shareBtn" title="${esc(share)}">🔗 Share</button>
      ${isScorer ? `<span class="badge">Scorer</span><button id="editMatchBtn" title="Edit match details, players and overs">✏️ Edit match</button><button id="delMatchBtn" class="danger" title="Delete this match">🗑</button>` : `<button id="scoreBtn">Score</button>`}
    </div>${body}`;
  bindMatch(share);
}

function bindMatch(share) {
  app.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); }));
  $("#shareBtn").onclick = () => shareModal(share);
  const sb = $("#scoreBtn"); if (sb) sb.onclick = askPin;
  $("#alertBtn").onclick = alertsModal;
  const em = $("#editMatchBtn"); if (em) em.onclick = editMatchModal;
  const dm = $("#delMatchBtn"); if (dm) dm.onclick = () => deleteMatchModal(MID, M.title, () => (location.href = "/"));
  bindCharts(app);
  if (!isScorer) return;
  app.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => { const [i, j] = b.dataset.edit.split(":").map(Number); editBallModal(i, j); }));
  app.querySelectorAll("[data-run]").forEach((b) => (b.onclick = () => pressRun(+b.dataset.run)));
  app.querySelectorAll("[data-mod]").forEach((b) => (b.onclick = () => { mod = mod === b.dataset.mod ? "" : b.dataset.mod; render(); }));
  const on = (id, fn) => { const el = $("#" + id); if (el) el.onclick = fn; };
  on("uWk", wicketModal);
  on("uUndo", undo);
  on("uSecond", startSecond);
  on("uEnd", endInningsManually);
  on("uSwap", () => { const c = curInn().cur; [c.s, c.ns] = [c.ns, c.s]; commit(); });
  on("uBowler", () => { const inn = curInn(); inn.cur.b = null; commit(); });
  on("needOk", () => {
    const inn = curInn(); const picks = {};
    for (const sel of app.querySelectorAll("[data-need]")) { if (sel.value === "") return toast("Please choose all players"); picks[sel.dataset.need] = +sel.value; }
    if (picks.s != null && picks.s === picks.ns) return toast("Striker and non-striker must differ");
    for (const k of ["s", "ns"]) if (picks[k] != null) { inn.cur[k] = picks[k]; if (!inn.order.includes(picks[k])) inn.order.push(picks[k]); }
    if (picks.b != null) inn.cur.b = picks.b;
    commit();
  });
}

function shareModal(share) {
  const home = location.origin + "/";
  const embedMatch = `<iframe src="${share}&view=embed" width="100%" height="420" style="border:0;max-width:560px" title="${esc(M.title)} live score"></iframe>`;
  const embedHub = `<iframe src="${home}?view=embed" width="100%" height="520" style="border:0;max-width:560px" title="${esc(BR.appName)} live scores"></iframe>`;
  const fb = "https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(share);
  const row = (label, val, id) => `<label>${label}</label><div class="copyrow"><input readonly id="${id}" value="${esc(val)}"><button data-copy="${id}">Copy</button></div>`;
  modal(`<h2>Share with parents</h2>
    ${row("Link to this match", share, "shLink")}
    <div class="row" style="margin-top:10px"><a class="btn fb" href="${fb}" target="_blank" rel="noopener">Share on Facebook</a><a class="btn" href="/?m=${MID}&view=qr" target="_blank" rel="noopener">QR code</a>${navigator.share ? `<button id="shNative">More…</button>` : ""}</div>
    ${row("Link to all matches (good for the school website)", home, "shHome")}
    <h3 style="margin-top:16px">Embed on the school website</h3>
    <p class="muted" style="font-size:13px;margin:0">Paste into the website's HTML / embed block. It updates live.</p>
    ${row("This match only", embedMatch, "shEmbed")}
    ${row("All live &amp; recent matches", embedHub, "shEmbedHub")}
    <div class="row" style="margin-top:14px"><span class="spacer"></span><button class="primary" id="shClose">Done</button></div>`, (el) => {
    el.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => { const v = $("#" + b.dataset.copy, el).value; try { await navigator.clipboard.writeText(v); toast("Copied"); } catch { $("#" + b.dataset.copy, el).select(); } }));
    const n = $("#shNative", el); if (n) n.onclick = () => navigator.share({ title: M.title, text: `Follow ${M.title} live`, url: share }).catch(() => {});
    $("#shClose", el).onclick = closeModal;
  });
}

// ---------- compact embed for school website ----------
function renderEmbed() {
  if (!M) { app.innerHTML = `<div class="card"><p class="muted">Loading…</p></div>`; return; }
  const full = `/?m=${MID}`;
  const head = `<div class="emb-head">${BR.logo ? `<img src="${esc(BR.logo)}" alt="">` : ""}<div><b>${esc(M.title)}</b>${M.title.includes(M.teams[0].name) && M.title.includes(M.teams[1].name) ? `<div class="muted">${esc(BR.schoolName)}</div>` : `<div class="muted">${esc(M.teams[0].name)} v ${esc(M.teams[1].name)}</div>`}</div><span class="spacer"></span><span id="embSync"></span></div>`;
  if (M.status === "setup" || !M.innings.length) { app.innerHTML = `<div class="card emb">${head}<p class="muted">Starting soon — this updates automatically.</p><a class="btn" href="${full}" target="_blank" rel="noopener">Open live page ↗</a></div>`; return; }
  const inn = curInn(), S = computeInnings(inn), idx = M.innings.length - 1;
  const bP = M.teams[inn.bat].players, wP = M.teams[inn.bowl].players;
  let line = "";
  if (M.status === "done") line = `🏆 ${esc(M.result || resultText())}`;
  else if (idx === 1 && !inn.closed) { const need = target() - S.total, left = M.overs * 6 - S.legal; line = `Need ${need} from ${left} ball${left === 1 ? "" : "s"}`; }
  else if (inn.closed) line = `Innings break — target ${S.total + 1}`;
  const prev = idx === 1 ? (() => { const A = computeInnings(M.innings[0]); return `<div class="muted">${esc(M.teams[M.innings[0].bat].name)} ${A.total}/${A.wkts} (${oversStr(A.legal)})</div>`; })() : "";
  const bats = [inn.cur.s, inn.cur.ns].filter((i) => i != null && !inn.closed).map((i, k) => `<span>${k === 0 ? "🏏 " : ""}${esc(bP[i])} <b>${S.bat[i]?.r ?? 0}</b>(${S.bat[i]?.b ?? 0})</span>`).join("");
  const bw = inn.cur.b ?? inn.lastBowler, bws = bw != null ? S.bowl[bw] : null;
  const last = S.overs[S.overs.length - 1];
  app.innerHTML = `<div class="card emb">${head}
    ${prev}
    <div class="emb-score"><span class="emb-team">${esc(M.teams[inn.bat].name)}</span><span class="emb-big">${S.total}/${S.wkts}</span><span class="muted">(${oversStr(S.legal)}/${M.overs} ov) · RR ${rate(S.total, S.legal)}</span></div>
    ${line ? `<div class="target">${line}</div>` : ""}
    ${bats ? `<div class="emb-bats">${bats}</div>` : ""}
    ${bws && !inn.closed ? `<div class="muted" style="font-size:14px">⚾ ${esc(wP[bw])} ${oversStr(bws.balls)}-${bws.m}-${bws.r}-${bws.w}</div>` : ""}
    ${last && M.status !== "done" ? `<div class="balls">${last.balls.map((b) => `<span class="ball ${ballClass(b)}">${ballLabel(b)}</span>`).join("")}</div>` : ""}
    <a class="btn primary-link" href="${full}" target="_blank" rel="noopener">Full scorecard &amp; charts ↗</a>
  </div>`;
}

/** After unlocking with the admin PIN: optionally give the match a new scorer PIN to hand back to the scorer. */
function newPinModal() {
  modal(`<h2>Unlocked with the admin PIN</h2>
    <p>You can score now. To hand this match back to the scorer, set a new scorer PIN for it (the old one stops working).</p>
    <label>New scorer PIN</label>${pinInput("npIn")}
    <div class="row" style="margin-top:12px"><button id="npSkip">Not now</button><span class="spacer"></span><button class="primary" id="npOk">Set new PIN</button></div>`, (el) => {
    bindPinToggles(el);
    $("#npSkip", el).onclick = closeModal;
    $("#npOk", el).onclick = async () => {
      const np = $("#npIn", el).value.trim();
      if (np.length < 3) return toast("Choose a PIN of at least 3 characters");
      const r = await fetch("/api/match/" + MID, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin, newPin: np }) }).then((r) => r.json()).catch(() => ({}));
      if (!r.ok) return toast(r.error || "Couldn't change the PIN");
      pin = np; setPin(MID, np); closeModal(); toast("New scorer PIN set. Pass it to the scorer.");
    };
  });
}

function askPin() {
  modal(`<h2>Scorer access</h2><p class="muted">Enter the scorer PIN for this match. Forgotten it? Ask the site admin to enter the admin PIN.</p>${pinInput("pIn", "", "autofocus")}<p class="muted" style="font-size:12px;margin:6px 0 0">PIN has letters? Tap <b>ABC</b> for the full keyboard.</p>
    <div class="row" style="margin-top:12px"><button id="pCancel">Cancel</button><span class="spacer"></span><button class="primary" id="pOk">Unlock</button></div>`, (el) => {
    bindPinToggles(el);
    $("#pCancel", el).onclick = closeModal;
    const go = async () => {
      const p = $("#pIn", el).value.trim();
      const r = await fetch("/api/match/" + MID, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: p }) }).then((r) => r.json()).catch(() => ({}));
      if (!r.ok) return toast(r.error || "Wrong PIN");
      pin = p; setPin(MID, p); isScorer = true; closeModal(); render();
      if (r.admin) newPinModal();
    };
    $("#pOk", el).onclick = go;
    // only react to Enter; never return false here, or the browser cancels every other keypress (iPhone PIN bug)
    $("#pIn", el).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
  });
}

function render() {
  if (!MID) return VIEW === "qr" ? renderQrPoster() : renderHome();
  if (VIEW === "qr") return renderQrPoster();
  if (VIEW === "tv") return renderTV();
  if (VIEW === "embed") return renderEmbed();
  if (!M) { app.innerHTML = `<div class="card"><h2>Match ${esc(MID)}</h2><p class="muted">Loading… If this persists, the match code may not exist.</p><a href="/">← Home</a></div>`; return; }
  renderMatch();
}

// ---------- boot ----------
(async function boot() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  if (!MID) return render();
  pin = getPin(MID);
  if (pin) {
    const r = await fetch("/api/match/" + MID, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin }) }).then((r) => r.json()).catch(() => ({}));
    isScorer = !!r.ok && r.locked;
  }
  render();
  connect();
  if (M) addRecent(MID, M.title);
})();
