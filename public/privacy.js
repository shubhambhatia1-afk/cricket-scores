// Student-name privacy rules — shared by the browser (classic script) and the Worker (imported for side effect).
// The website only ever stores and shows the *public* version of each name.
(function (root) {
  "use strict";

  const MODES = {
    initial: "First name + surname initial (Sam J.)",
    first: "First name only (Sam)",
    initials: "Initials only (S.J.)",
    full: "Full names (only with media consent for every student)",
  };

  const isInitials = (n) => /^([A-Z]\.)+$/.test(n);
  const hiddenLabel = (i) => `Player ${i + 1}`;

  const isPlaceholder = (n) => /\d/.test(n);
  function firstPlusInitial(n) {
    if (isPlaceholder(n)) return n;
    const p = n.split(/\s+/).filter(Boolean);
    if (p.length < 2) return p[0] || "";
    return `${p.slice(0, -1).join(" ")} ${p[p.length - 1][0].toUpperCase()}.`;
  }
  function initials(n) {
    if (isInitials(n) || isPlaceholder(n)) return n;
    return n.split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase() + ".").join("");
  }

  /** Public names for one team. players: string[]; hidden: index[]; mode: key of MODES. */
  function publicNames(players, mode, hidden) {
    const hide = new Set(hidden || []);
    const clean = (players || []).map((n) => String(n ?? "").trim().replace(/\s+/g, " "));
    let out;
    if (mode === "full") out = clean.slice();
    else if (mode === "first") {
      const firsts = clean.map((n) => n.split(" ")[0]);
      const count = {}; firsts.forEach((f, i) => { if (!hide.has(i)) count[f] = (count[f] || 0) + 1; });
      // two "Sam"s in a team -> "Sam J." / "Sam K." so the scorecard still makes sense
      out = clean.map((n, i) => (isPlaceholder(n) ? n : count[firsts[i]] > 1 ? firstPlusInitial(n) : firsts[i]));
    } else if (mode === "initials") out = clean.map(initials);
    else out = clean.map(firstPlusInitial); // "initial" (default)
    // duplicates after shortening: add a number so batters stay distinguishable
    const seen = {};
    out = out.map((n, i) => {
      if (hide.has(i)) return hiddenLabel(i);
      seen[n] = (seen[n] || 0) + 1;
      return seen[n] > 1 ? `${n} (${seen[n]})` : n;
    });
    return out;
  }

  /** Settings for a match, with a safe default for matches created before this feature. */
  function settings(data) {
    const p = data && data.privacy;
    const mode = p && MODES[p.mode] ? p.mode : data && data.shortNames === false ? "full" : "initial";
    const hidden = [0, 1].map((t) => ((p && p.hidden && p.hidden[t]) || []).filter((i) => Number.isInteger(i) && i >= 0));
    return { mode, hidden };
  }

  /** Deep-enough copy of match data with every player name replaced by its public version. */
  function publicData(data) {
    if (!data || !Array.isArray(data.teams)) return data;
    const s = settings(data);
    return Object.assign({}, data, {
      privacy: s,
      teams: data.teams.map((t, ti) => Object.assign({}, t, { players: publicNames(t.players, s.mode, s.hidden[ti]) })),
    });
  }

  root.CricketPrivacy = { MODES, publicNames, publicData, settings };
})(typeof globalThis !== "undefined" ? globalThis : this);
