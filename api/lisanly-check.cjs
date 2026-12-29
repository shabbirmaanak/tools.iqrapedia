// Lisanly spell check API. The word list lives in Turso and never goes to the browser.
// POST /api/lisanly/check  {text, known?: string[], ignored?: string[]}  ->  {words, issues}
// Env: LISANLY_TURSO_DATABASE_URL (libsql://... or https://...), LISANLY_TURSO_AUTH_TOKEN
// (Lisanly's own database, separate from this site's TURSO_DATABASE_URL/TURSO_AUTH_TOKEN.)
"use strict";
const E = require("../lib/lisanly/engine.cjs");

const MAX_CHARS = 20000;
let checkerPromise = null;
let loadedAt = 0;
const TTL = 60 * 60 * 1000; // reload words hourly so database edits show up

async function query(sql) {
  const base = String(process.env.LISANLY_TURSO_DATABASE_URL || "").replace(/^libsql:\/\//, "https://").replace(/\/$/, "");
  if (!base) throw new Error("LISANLY_TURSO_DATABASE_URL is not set");
  const r = await fetch(base + "/v2/pipeline", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + (process.env.LISANLY_TURSO_AUTH_TOKEN || "") },
    body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql } }, { type: "close" }] })
  });
  if (!r.ok) throw new Error("Turso HTTP " + r.status);
  const j = await r.json();
  const res = j.results && j.results[0];
  if (!res || res.type !== "ok") throw new Error("Turso query failed: " + JSON.stringify(res && res.error));
  return res.response.result.rows.map(row => row.map(c => (c && c.value != null ? c.value : null)));
}

// Runs several statements in ONE Turso pipeline round-trip instead of one per statement.
// getChecker() used to fire 6 separate query() calls via Promise.all -- each its own HTTPS
// round-trip to Turso -- which a 2026-12-29 production trace showed cost ~3.1s of wall time
// on a cold build (the single biggest piece of that endpoint's ~3.9s median CPU cost; see
// the lisanly_timing_build/lisanly_timing_request logging added alongside this fix). Turso's
// /v2/pipeline endpoint already accepts multiple "execute" steps in one request, so this
// batches them into one. A failing statement (e.g. an optional table that doesn't exist)
// does not abort the others -- each result is reported independently, same as before.
async function queryBatch(sqls) {
  const base = String(process.env.LISANLY_TURSO_DATABASE_URL || "").replace(/^libsql:\/\//, "https://").replace(/\/$/, "");
  if (!base) throw new Error("LISANLY_TURSO_DATABASE_URL is not set");
  const requests = sqls.map(sql => ({ type: "execute", stmt: { sql } }));
  requests.push({ type: "close" });
  const r = await fetch(base + "/v2/pipeline", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + (process.env.LISANLY_TURSO_AUTH_TOKEN || "") },
    body: JSON.stringify({ requests })
  });
  if (!r.ok) throw new Error("Turso HTTP " + r.status);
  const j = await r.json();
  const results = j.results || [];
  return sqls.map((sql, i) => {
    const res = results[i];
    if (!res || res.type !== "ok") return { ok: false, error: res && res.error, rows: [] };
    return { ok: true, rows: res.response.result.rows.map(row => row.map(c => (c && c.value != null ? c.value : null))) };
  });
}

// TEMPORARY diagnostic instrumentation (see audit of 2026-12-29): production shows a
// ~3.9s median CPU cost per request on this endpoint, but a local benchmark of this same
// build+check logic at the live dictionary size (size:133790) only costs ~400ms, so
// logging is the only way left to see where the real time goes: Turso network wait, the
// cold dictionary build, or check() itself on every call. Remove once the cause is found and fixed.
let lastWasCold = false; // diagnostic only: set synchronously, read immediately by the caller before any await

function getChecker() {
  lastWasCold = !checkerPromise || Date.now() - loadedAt > TTL;
  if (lastWasCold) {
    loadedAt = Date.now();
    const queriesStartedAt = Date.now();
    // Diagnostic only (see the TEMPORARY instrumentation note above): just
    // the hostname, never the auth token, to check Turso's region against
    // this function's own Vercel region (seen in production logs/headers).
    let dbHost = "";
    try { dbHost = new URL(String(process.env.LISANLY_TURSO_DATABASE_URL || "").replace(/^libsql:\/\//, "https://")).hostname; } catch (_) {}
    const p = queryBatch([
      "SELECT word, freq FROM words",
      "SELECT old_form, new_form FROM house_style",
      // English words typed in Latin letters -> Lisan spelling. Optional table: the checker still works without it.
      "SELECT en, lisan FROM english ORDER BY en, rank",
      // Arabic words from classical dictionaries (Lisan al-Arab, al-Qamus). Optional table.
      "SELECT word, near FROM arabic",
      // Raudat e Hadiyah kalam: their Arabic words are correct. Optional table.
      "SELECT arabic FROM rozat",
      // Al-Bayan qasaid and hadith: their Arabic spellings are correct too. Optional tables.
      "SELECT band_text FROM qasaid",
      "SELECT arabic_text FROM hadith"
    ]).then(([wordsR, styleR, englishR, arabicR, rozatR, qasaidR, hadithR]) => {
      const queriesWallMs = Date.now() - queriesStartedAt;
      const cpu0 = process.cpuUsage();
      // words/house_style are required: a failure here throws, same as the old query() calls
      // did without a .catch -- Promise rejection propagates up and resets checkerPromise below.
      if (!wordsR.ok) throw new Error("Turso query failed (words): " + JSON.stringify(wordsR.error));
      if (!styleR.ok) throw new Error("Turso query failed (house_style): " + JSON.stringify(styleR.error));
      const words = wordsR.rows, style = styleR.rows;
      // The rest are optional tables: degrade to [] with a logged error, same as the old .catch() did.
      const optional = (label, res) => { if (!res.ok) { console.error("Turso query failed (" + label + "): " + JSON.stringify(res.error)); return []; } return res.rows; };
      const english = optional("english", englishR);
      const arabic = optional("arabic", arabicR);
      const rozat = optional("rozat", rozatR);
      const qasaid = optional("qasaid", qasaidR);
      const hadith = optional("hadith", hadithR);
      const prefer = {};
      for (const [o, n] of style) prefer[E.bare(o)] = n;
      // words of the Quran (Tanzil text, also without joined prefixes) and Raudat e Hadiyah count as correct Arabic words
      const QW = require("../lib/lisanly/quranwords.cjs");
      const quoted = new Set(QW.words());
      const add = t => { for (const w of String(t).match(/[ء-ٰٟ-ۓۖ-ۭ]+/g) || []) quoted.add(E.bare(w.replace(/[ً-ٰٟـۖ-ۭ]/g, ""))); };
      rozat.forEach(r => add(r[0]));
      qasaid.forEach(r => add(r[0]));
      hadith.forEach(r => add(r[0]));
      const cpuAfterQuran = process.cpuUsage(cpu0);
      const ar = arabic.concat(Array.from(quoted, w => [w, ""]));
      // names of Ambiya, surahs, days and months: correct, and offered as suggestions (lowest rank)
      const known = new Set(words.map(r => r[0]));
      QW.names().forEach(n => { if (!known.has(n)) words.push([n, 1]); });
      const checker = new E.Checker(words.map(([w, f]) => [w, +f]), prefer, english, ar);
      const cpuTotal = process.cpuUsage(cpu0);
      console.log(JSON.stringify({
        tag: "lisanly_timing_build",
        db_host: dbHost,
        queries_wall_ms: queriesWallMs,
        quran_corpus_cpu_ms: Math.round((cpuAfterQuran.user + cpuAfterQuran.system) / 1000),
        build_total_cpu_ms: Math.round((cpuTotal.user + cpuTotal.system) / 1000),
        rows: { words: words.length, style: style.length, english: english.length, arabic: arabic.length, rozat: rozat.length, qasaid: qasaid.length, hadith: hadith.length },
        checker_size: checker.size()
      }));
      return checker;
    });
    p.catch(() => { if (checkerPromise === p) checkerPromise = null; });
    checkerPromise = p;
  }
  return checkerPromise;
}

const list = v => new Set((Array.isArray(v) ? v : []).slice(0, 5000).map(w => E.bare(String(w))));

// This function runs separately from backend/app.py and has no access to
// db.log_usage or this site's geo/hash helpers, so it asks the Python side to
// record the usage instead, forwarding the real visitor's IP header (not this
// function's own) so the admin stats attribute it correctly, and the real
// visitor's X-Anon-Id header (see frontend/js/anon-id.js) so the Python
// side's admin-device check (deliberately anon-id-only, never IP - see
// _device_hash in app.py) can actually match a registered admin device for
// this tool. Confirmed in production that dropping this header meant no
// Lisanly usage, ever, could be excluded as the site owner's own testing,
// for this tool's entire history - registering a device had no effect here
// no matter how many times it ran. Awaited (with a short timeout) rather
// than fire-and-forget: Vercel can freeze this function right after the
// response is sent, before an un-awaited call completes, which silently
// drops the log. A logging failure or timeout never affects the actual
// check response.
async function logUsage(req, units) {
  try {
    const proto = (req.headers["x-forwarded-proto"] || "https").split(",")[0];
    const host = req.headers.host;
    if (!host) return;
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 2000);
    await fetch(`${proto}://${host}/api/internal/log-usage`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "",
        "x-anon-id": req.headers["x-anon-id"] || ""
      },
      body: JSON.stringify({ tool: "lisanly", units, unit_label: "words" }),
      signal: controller.signal
    }).catch(() => {});
    clearTimeout(t);
  } catch (e) { /* non-fatal */ }
}

// Reports which words this check() call flagged (word + why: spelling,
// house-style, letter-form or Arabic hint) and how many times each one came
// up in this one paste, so the admin "Lisanly Words" report can show which
// words people most often get flagged on - never the pasted text itself,
// never anything about who pasted it, and never whether they clicked a
// suggestion (that is deliberately not tracked). Same best-effort,
// awaited-with-timeout reasoning as logUsage/logError above.
async function logFlaggedWords(req, issues) {
  if (!issues || !issues.length) return;
  const counts = new Map();
  for (const x of issues) {
    const key = x.word + "\u0001" + x.type;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const entries = Array.from(counts, ([key, count]) => {
    const i = key.indexOf("\u0001");
    return { word: key.slice(0, i), issue_type: key.slice(i + 1), count };
  }).slice(0, 300);
  try {
    const proto = (req.headers["x-forwarded-proto"] || "https").split(",")[0];
    const host = req.headers.host;
    if (!host) return;
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 2000);
    await fetch(`${proto}://${host}/api/internal/log-lisanly-words`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries }),
      signal: controller.signal
    }).catch(() => {});
    clearTimeout(t);
  } catch (e) { /* non-fatal */ }
}

// Forwards a genuine failure (not reachable here, as above with logUsage - a
// different runtime) to the same error_log table every other tool's failures
// land in, so the admin "Tool Health" panel shows Lisanly's problems too.
// Non-fatal and best-effort, same reasoning as logUsage: never let logging
// itself turn into a second failure on top of the real one.
async function logError(req, message) {
  try {
    const proto = (req.headers["x-forwarded-proto"] || "https").split(",")[0];
    const host = req.headers.host;
    if (!host) return;
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 2000);
    await fetch(`${proto}://${host}/api/internal/log-error`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "lisanly", message: String(message).slice(0, 2000), path: req.url || "" }),
      signal: controller.signal
    }).catch(() => {});
    clearTimeout(t);
  } catch (e) { /* non-fatal */ }
}

async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") {
    try { const c = await getChecker(); return res.status(200).json({ size: c.size() }); }
    catch (e) { console.error(e); await logError(req, e && e.message || e); return res.status(503).json({ error: "Dictionary unavailable" }); }
  }
  if (req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ error: "Use POST" }); }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const text = String((body && body.text) || "");
  if (text.length > MAX_CHARS) return res.status(413).json({ error: "Text is too long. Check up to " + MAX_CHARS.toLocaleString() + " characters at a time." });
  try {
    // TEMPORARY diagnostic instrumentation (see audit of 2026-12-29): times the two things
    // every request actually pays for -- resolving the (possibly cold-building) dictionary,
    // and check() itself -- to find where the real ~3.9s/call median CPU goes.
    const handlerCpu0 = process.cpuUsage();
    const checkerPromiseNow = getChecker();
    const wasCold = lastWasCold;
    const c = await checkerPromiseNow;
    const getCheckerCpu = process.cpuUsage(handlerCpu0);
    const checkCpu0 = process.cpuUsage();
    const out = c.check(text, { known: list(body.known), ignored: list(body.ignored) });
    const checkCpu = process.cpuUsage(checkCpu0);
    console.log(JSON.stringify({
      tag: "lisanly_timing_request",
      was_cold: wasCold,
      text_len: text.length,
      words: out.words,
      issues: out.issues.length,
      get_checker_cpu_ms: Math.round((getCheckerCpu.user + getCheckerCpu.system) / 1000),
      check_cpu_ms: Math.round((checkCpu.user + checkCpu.system) / 1000)
    }));
    await logUsage(req, out.words);
    await logFlaggedWords(req, out.issues);
    return res.status(200).json({ words: out.words, issues: out.issues, size: c.size() });
  } catch (e) {
    console.error(e);
    await logError(req, e && e.message || e);
    return res.status(503).json({ error: "Dictionary unavailable" });
  }
}

module.exports = handler;
module.exports.getChecker = getChecker;
module.exports.query = query;
module.exports.logError = logError;
