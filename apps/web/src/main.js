// Hyrox Coach PoC: Runna-style UI over @hyrox-coach/engine.
// COROS is reached through Claude's connector (claude.use("mcp")); state lives in
// the artifact's per-user db, falling back to localStorage when run standalone.
import * as E from "@hyrox-coach/engine";
import * as C from "@hyrox-coach/coros";

const { fmtPace, fmtRange, fmtDuration, DOW_SHORT, STATIONS, addDays, daysBetween } = E;
const SERVER = "COROS";

/* ================================================================ helpers */
const SVGNS = "http://www.w3.org/2000/svg";
const SVG_TAGS = new Set(["svg", "rect", "path", "line", "circle", "text", "g", "polyline"]);
function h(tag, attrs, ...kids) {
  const el = SVG_TAGS.has(tag) ? document.createElementNS(SVGNS, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const $ = (id) => document.getElementById(id);
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fmtDate = (iso, opts = { weekday: "short", day: "numeric", month: "short" }) => E.parseISO(iso).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
const timeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(undefined), ms))]);
const use = (name) => (window.claude && typeof window.claude.use === "function" ? Promise.resolve(window.claude.use(name)).catch(() => null) : Promise.resolve(null));
const errText = (e) => (!e ? "Unknown error" : `${e.code ? e.code + ": " : ""}${e.message || String(e)}`);
const tickSvg = () => h("svg", { viewBox: "0 0 24 24" }, h("path", { d: "M5 12.5l4.5 4.5L19 7.5" }));

const KIND = {
  threshold: ["Threshold", "var(--k-run)"], compromised: ["Hyrox", "var(--k-hyrox)"], race: ["Race", "var(--k-race)"],
  long: ["Long run", "var(--k-easy)"], easy: ["Easy run", "var(--k-easy)"], shakeout: ["Shakeout", "var(--k-easy)"],
  strengthA: ["Strength", "var(--k-str)"], strengthB: ["Strength", "var(--k-str)"], strengthFull: ["Strength", "var(--k-str)"],
  erg: ["Recovery", "var(--k-erg)"],
};
const PHASE = { base: ["Base", "var(--base)"], build: ["Build", "var(--build)"], specific: ["Race-specific", "var(--specific)"], taper: ["Taper", "var(--taper)"] };
const RACES = [
  { name: "HYROX London Olympia", short: "London Olympia", date: "2027-04-24", when: "24 Apr – 2 May 2027" },
  { name: "HYROX Glasgow", short: "Glasgow", date: "2027-03-13", when: "10–14 Mar 2027" },
  { name: "HYROX Cardiff", short: "Cardiff", date: "2027-05-22", when: "20–29 May 2027" },
  { name: "HYROX Manchester", short: "Manchester", date: "2027-01-30", when: "20–31 Jan 2027" },
];
const PRINCIPLES = [
  ["Threshold first.", "One threshold run a week in the freshest slot. Lousa (Rončević's coach) rates threshold above VO2max for Hyrox."],
  ["Two key sessions, never back to back.", "Threshold run + Hyrox session, with easy days between. True of all seven published Elite 15 weeks."],
  ["Run on tired legs.", "Compromised 1 km work weekly from the build phase; your weakest stations come up twice as often."],
  ["Strength on easy days.", "Two sessions a week through build (Dearden), heavy early, station-specific later."],
  ["Easy means easy.", "Running is ~40–50% of training time (Procter); long runs build towards 90 min."],
  ["Sims are tests.", "Half sims in the specific phase, one full sim ~3 weeks out. Never weekly."],
  ["3:1 loading, 2-week taper.", "Deload every 4th week; sessions shorten into the race (Weersma)."],
];

/* ================================================================== state */
const S = {
  loaded: false, loadError: null, profile: null, done: {}, pushed: {},
  tab: "today", sheet: null, expanded: new Set(), confirm: null, sending: false, draft: null, resetArm: false, showMethod: false,
};
const coros = { mcp: null, status: "idle", error: null, fitness: null, load: [], recovery: null, activities: [], at: null };

/* ================================================================ storage */
const store = {
  db: null, uid: null, mode: "device",
  async init() {
    const [db, user] = await Promise.all([timeout(use("db"), 10000), timeout(use("user"), 10000)]);
    if (db && user) { try { this.uid = await user.id(); this.db = db; this.mode = "account"; } catch { /* device fallback */ } }
  },
  path(key) { return `data/users/${this.uid}/${key}`; },
  async load(key) {
    if (this.db) {
      const snap = await timeout(this.db.doc(this.path(key)).get(), 10000);
      if (snap === undefined) throw new Error("Timed out loading saved data");
      return snap.exists ? snap.data() : null;
    }
    try { return JSON.parse(localStorage.getItem(`hyrox-coach:${key}`) || "null"); } catch { return null; }
  },
  queue: {},
  save(key, value) {
    const plain = JSON.parse(JSON.stringify(value));
    const run = async () => {
      if (this.db) await this.db.doc(this.path(key)).set(plain);
      else { try { localStorage.setItem(`hyrox-coach:${key}`, JSON.stringify(plain)); } catch { /* memory only */ } }
    };
    this.queue[key] = (this.queue[key] || Promise.resolve()).then(run).catch((e) => toast(`Couldn't save: ${errText(e)}`));
    return this.queue[key];
  },
};
const saveProgress = () => store.save("progress", { done: S.done, pushed: S.pushed });

/* =================================================================== plan */
let planCache = { key: null, plan: null, err: null };
function getPlan() {
  if (!S.profile) return null;
  const key = JSON.stringify(S.profile);
  if (planCache.key !== key) {
    try { planCache = { key, plan: E.generatePlan(S.profile), err: null }; }
    catch (e) { planCache = { key, plan: null, err: e.message }; }
  }
  return planCache.plan;
}
const matches = (plan) => (plan && coros.activities.length ? E.matchActivities(plan, coros.activities) : new Map());
const isDone = (s, m) => Boolean(S.done[s.id] || m.has(s.id));
function currentWeek(plan, t = todayISO()) {
  return E.weekForDate(plan, t) || (t < plan.weeks[0].startDate ? plan.weeks[0] : plan.weeks[plan.weeks.length - 1]);
}

/* ================================================================== COROS */
function readCalls() {
  const t = todayISO();
  return [
    ["queryFitnessAssessmentOverview", {}, (x) => { coros.fitness = C.parseFitness(x); }],
    ["queryTrainingLoadAssessment", { days: 28 }, (x) => { coros.load = C.parseTrainingLoad(x); }],
    ["queryRecoveryStatus", {}, (x) => { coros.recovery = C.parseRecovery(x); }],
    ["querySportRecords", { startDate: E.toCorosDate(addDays(t, -28)), endDate: E.toCorosDate(t), limit: 60 }, (x) => { coros.activities = C.parseSportRecords(x); }],
  ];
}
async function initCoros() {
  coros.status = "busy"; renderChip();
  coros.mcp = (await timeout(use("mcp"), 15000)) || null;
  if (!coros.mcp) { coros.status = "off"; renderChip(); render(); return; }
  for (const [tool, input, apply] of readCalls()) {
    const onData = (payload) => { try { apply(payload); coros.status = "ok"; coros.error = null; coros.at = new Date(); } catch (e) { console.warn(tool, e); } afterSync(); };
    const onErr = (err) => { coros.status = "err"; coros.error = errText(err); afterSync(); };
    if (typeof coros.mcp.watchTool === "function") {
      try {
        coros.mcp.watchTool(SERVER, tool, input, (ev) => {
          if (ev && ev.type === "data") onData(ev.result && "payload" in ev.result ? ev.result.payload : ev.result);
          else if (ev && ev.type === "error") onErr(ev.error);
        });
      } catch (e) { onErr(e); }
    } else {
      coros.mcp.callTool(SERVER, tool, input).then((r) => onData(r && "payload" in r ? r.payload : r), onErr);
    }
  }
}
async function refreshCoros() {
  if (!coros.mcp) return initCoros();
  coros.status = "busy"; renderChip();
  try {
    await Promise.all(readCalls().map(([tool, input, apply]) => coros.mcp.callTool(SERVER, tool, input).then((r) => apply(r && "payload" in r ? r.payload : r))));
    coros.status = "ok"; coros.error = null; coros.at = new Date();
  } catch (e) { coros.status = "err"; coros.error = errText(e); }
  afterSync();
}
function afterSync() {
  renderChip();
  if (S.tab === "profile") {
    const typing = document.activeElement && ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName);
    if (!typing && S.draft && !S.draft.touched && !S.profile) { S.draft = defaultDraft(); render(); }
    return;
  }
  render();
}
const gateway = { async call(tool, args) { const r = await coros.mcp.callTool(SERVER, tool, args); return r && "payload" in r ? r.payload : r; } };

async function sendSessions(list) {
  S.sending = true; S.confirm = null; render(); renderSheet();
  const res = await C.pushSessions(gateway, list, new Set(Object.keys(S.pushed)));
  for (const r of res) if (r.status === "sent" || r.message === "Already on COROS calendar") S.pushed[r.sessionId] = todayISO();
  await saveProgress();
  S.sending = false;
  const sent = res.filter((r) => r.status === "sent").length;
  const failed = res.filter((r) => r.status === "failed");
  toast(failed.length ? `Sent ${sent}. ${failed.length} failed: ${failed[0].message}` : `Sent ${sent} to COROS. Sync the COROS app to load them on your watch.`, 5000);
  render(); renderSheet();
}
function sendable(s, t = todayISO()) {
  return s.watch === "coros-run" && !S.pushed[s.id] && s.date >= t && daysBetween(t, s.date) <= 90;
}

/* ================================================================== chrome */
function renderChip() {
  const el = $("sync");
  const map = {
    idle: ["", "COROS"], busy: ["busy", "Syncing…"], off: ["", "COROS offline"],
    ok: ["ok", coros.at ? `COROS ${coros.at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "COROS"],
    err: ["err", "COROS error"],
  };
  const [cls, label] = map[coros.status] || map.idle;
  el.className = `sync-chip ${cls}`;
  el.replaceChildren(h("span", { class: "dot" }), label);
  el.onclick = () => refreshCoros();
  el.title = coros.error || "Tap to sync";
}
let toastTimer;
function toast(msg, ms = 3200) {
  const el = $("toast"); el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}
function bindTabs() {
  $("tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]"); if (!b) return;
    if (!S.profile && b.dataset.tab !== "profile") { toast("Build your plan first"); return; }
    S.tab = b.dataset.tab; S.confirm = null; render(); window.scrollTo(0, 0);
  });
}

/* =================================================================== render */
function render() {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === S.tab));
  const view = $("view");
  if (!S.loaded) { view.replaceChildren(h("div", { class: "loading" }, "Loading your plan…")); return; }
  const plan = getPlan();
  let content;
  if (S.tab === "profile" || !plan) content = viewSetup();
  else if (S.tab === "plan") content = viewPlan(plan);
  else if (S.tab === "stats") content = viewStats(plan);
  else content = viewToday(plan);
  view.replaceChildren(content);
}

function kindTag(s) {
  const [label, c] = KIND[s.kind];
  return h("span", { class: "chip", style: `color:${c}` }, h("span", { class: "kdot", style: `--kc:${c}` }), label);
}
function phaseChip(id) { return h("span", { class: `chip ${id}` }, PHASE[id][0]); }

function dayRow(s, m, t, onTick = true) {
  const done = isDone(s, m);
  const fromCoros = m.has(s.id);
  return h("button", { class: `day${s.date < t ? " past" : ""}${s.date === t ? " today-row" : ""}`, onclick: () => openSheet(s.id) },
    h("div", { class: "d" }, h("span", {}, DOW_SHORT[s.dow]), h("b", { class: "num" }, E.parseISO(s.date).getUTCDate())),
    h("div", { class: "grow" },
      h("div", { class: "t" }, s.title),
      h("div", { class: "s" }, h("span", { class: "kdot", style: `--kc:${KIND[s.kind][1]}` }),
        s.runKm ? `${s.estMinutes} min · ${s.runKm} km` : `${s.estMinutes} min`, s.key ? h("span", { class: "chip key" }, "Key") : null,
        S.pushed[s.id] ? h("span", { class: "chip watch" }, "On watch") : null,
        fromCoros ? h("span", { class: "chip done" }, "COROS ✓") : null)),
    onTick ? h("span", {
      class: `tick${done ? " on" : ""}`, role: "checkbox", "aria-checked": String(done), title: fromCoros ? "Matched from COROS" : "Mark done",
      onclick: (e) => { e.stopPropagation(); if (fromCoros) return; toggleDone(s.id); },
    }, tickSvg()) : h("span"));
}
function toggleDone(id) {
  if (S.done[id]) delete S.done[id]; else S.done[id] = { at: todayISO() };
  saveProgress(); render(); renderSheet();
}

/* ---------------------------------------------------------------- today */
function viewToday(plan) {
  const t = todayISO();
  const m = matches(plan);
  const wk = currentWeek(plan, t);
  const p = plan.profile;
  const daysToRace = daysBetween(t, p.raceDate);
  const all = E.allSessions(plan);
  const todays = all.filter((s) => s.date === t);
  const next = all.find((s) => s.date > t);
  const out = [];

  out.push(h("section", { class: "hero" },
    h("div", { class: "row between" }, h("span", { class: "eyebrow" }, `Week ${wk.index} of ${plan.weeks.length}`), phaseChip(wk.phase)),
    h("h1", {}, p.raceName || "Hyrox"),
    h("div", { class: "mu small" }, fmtDate(p.raceDate, { weekday: "long", day: "numeric", month: "long", year: "numeric" })),
    h("div", { class: "countdown" },
      h("div", {}, h("div", { class: "v num" }, Math.max(0, daysToRace)), h("div", { class: "l" }, "days to go")),
      h("div", {}, h("div", { class: "v num" }, `${wk.runKm} km`), h("div", { class: "l" }, "run this week")),
      h("div", {}, h("div", { class: "v num" }, fmtDuration(plan.estimate.totalSec).replace(/:\d\d$/, "")), h("div", { class: "l" }, "est. finish"))),
    h("div", { class: "progress", "aria-label": "Plan progress" },
      plan.weeks.map((w) => h("span", { style: `flex:1;background:${PHASE[w.phase][1]};opacity:${w.index < wk.index ? 1 : w.index === wk.index ? 0.85 : 0.22};margin-right:1px` })))));

  // re-pace prompt
  const T = coros.fitness && coros.fitness.thresholdPaceSec;
  if (T && E.shouldRepace(p, T)) {
    out.push(h("div", { class: "card banner", style: "margin-top:14px" },
      h("b", {}, `COROS threshold is now ${fmtPace(T)}/km`),
      h("p", { class: "mu small" }, `Your plan uses ${fmtPace(p.thresholdPaceSec)}/km. Re-pace the remaining sessions? Workouts already on your watch keep their old targets.`),
      h("div", { class: "btn-row" }, h("button", { class: "btn small", onclick: () => { S.profile = { ...p, thresholdPaceSec: T }; store.save("profile", S.profile); toast("Plan re-paced"); render(); } }, "Re-pace plan"))));
  }

  out.push(h("h2", {}, "Readiness"), readinessCard(plan, m));

  out.push(h("h2", {}, "Today"));
  if (todays.length) todays.forEach((s) => out.push(todayCard(s, m)));
  else out.push(h("div", { class: "card" },
    h("h3", {}, t < plan.weeks[0].sessions[0]?.date ? "Plan starts soon" : daysToRace < 0 ? "Race done. Recover well." : "Rest day"),
    h("p", { class: "mu small" }, "Walk, mobility, sleep. Adaptation happens now."),
    next ? h("p", { class: "small" }, "Next: ", h("b", {}, next.title), ` · ${fmtDate(next.date)}`) : null));

  out.push(h("h2", {}, `This week · ${PHASE[wk.phase][0]}${wk.deload ? " · deload" : ""}`));
  const weekDays = h("div", { class: "days" });
  for (let d = 0; d < 7; d++) {
    const date = addDays(wk.startDate, d);
    const ss = wk.sessions.filter((s) => s.date === date);
    if (ss.length) ss.forEach((s) => weekDays.append(dayRow(s, m, t)));
    else weekDays.append(h("div", { class: `day${date < t ? " past" : ""}`, style: "opacity:.45" },
      h("div", { class: "d" }, h("span", {}, DOW_SHORT[d]), h("b", { class: "num" }, E.parseISO(date).getUTCDate())),
      h("div", { class: "t mu" }, "Rest"), h("span")));
  }
  out.push(weekDays);
  out.push(sendWeekBlock(wk.sessions));
  return h("div", {}, out);
}

function readinessCard(plan, m) {
  if (!coros.mcp) {
    return h("div", { class: "card" },
      h("b", {}, coros.status === "busy" ? "Connecting to COROS…" : "COROS not connected"),
      h("p", { class: "mu small" }, coros.status === "busy" ? "Waiting for the connector." :
        "Open this page in Claude with the COROS connector on to pull your load, recovery and runs, and to send sessions to your watch."));
  }
  const last = coros.load[coros.load.length - 1];
  const missed = E.missedKeySessions(plan, new Set([...Object.keys(S.done), ...m.keys()]), todayISO()).length;
  const r = E.readiness({ loadRatio: last?.ratio, loadComment: last?.comment, recoveryPct: coros.recovery?.pct, missedKey: missed });
  return h("div", { class: "card" },
    h("div", { class: `ready ${r.status}` }, h("span", { class: "light" }),
      h("div", { class: "txt" }, h("b", {}, r.headline), h("p", { class: "mu small" }, r.detail))),
    coros.error ? h("p", { class: "tiny", style: "color:var(--bad)" }, coros.error) : null,
    h("div", { class: "metrics" },
      metric(last?.ratio != null ? last.ratio.toFixed(2) : "–", last?.comment ? `Load · ${last.comment}` : "Load ratio"),
      metric(coros.recovery?.pct != null ? `${coros.recovery.pct}%` : "–", "Recovery"),
      metric(coros.fitness?.thresholdPaceSec ? fmtPace(coros.fitness.thresholdPaceSec) : "–", "Threshold /km")));
}
const metric = (v, l) => h("div", { class: "metric" }, h("div", { class: "v num" }, v), h("div", { class: "l" }, l));

function todayCard(s, m) {
  return h("button", { class: "today", style: `--kc:${KIND[s.kind][1]}`, onclick: () => openSheet(s.id) },
    h("div", { class: "row" }, kindTag(s), s.key ? h("span", { class: "chip key" }, "Key session") : null, isDone(s, m) ? h("span", { class: "chip done" }, "Done") : null),
    h("h3", {}, s.title),
    h("div", { class: "mu small" }, s.purpose),
    h("div", { class: "stats" },
      h("div", {}, h("b", { class: "num" }, `${s.estMinutes}′`), "duration"),
      s.runKm ? h("div", {}, h("b", { class: "num" }, `${s.runKm}`), "km") : null,
      h("div", {}, h("b", {}, s.rpe.split(",")[0]), "effort")),
    h("div", { class: "go-btn" }, "View workout →"));
}

function sendWeekBlock(sessions) {
  const list = sessions.filter((s) => sendable(s));
  const onWatch = sessions.filter((s) => S.pushed[s.id]).length;
  if (!coros.mcp) return null;
  if (!list.length) return h("p", { class: "hint", style: "text-align:center;margin-top:12px" },
    onWatch ? `${onWatch} session${onWatch > 1 ? "s" : ""} from this week on your COROS calendar.` : "Nothing left this week to send.");
  if (S.confirm === "week") return confirmBox(list);
  return h("div", { style: "margin-top:14px" },
    h("button", { class: "btn", disabled: S.sending, onclick: () => { S.confirm = "week"; render(); } },
      S.sending ? "Sending…" : `Send ${list.length} run${list.length > 1 ? "s" : ""} to my COROS`),
    h("p", { class: "hint", style: "text-align:center" }, "Strength sessions stay here. COROS MCP only creates run workouts."));
}
function confirmBox(list) {
  return h("div", { class: "confirm" },
    h("b", {}, `Send ${list.length} workout${list.length > 1 ? "s" : ""} to your COROS calendar?`),
    h("p", { class: "mu small" }, list.map((s) => `${DOW_SHORT[s.dow]}: ${s.title}`).join(" · ")),
    h("p", { class: "hint" }, "Once sent, move or delete them in the COROS app. This page can't remove them."),
    h("div", { class: "btn-row" },
      h("button", { class: "btn ghost small", onclick: () => { S.confirm = null; render(); renderSheet(); } }, "Cancel"),
      h("button", { class: "btn small", onclick: () => sendSessions(list) }, "Send")));
}

/* ----------------------------------------------------------------- plan */
function viewPlan(plan) {
  const t = todayISO();
  const m = matches(plan);
  const cur = currentWeek(plan, t);
  const n = plan.weeks.length;
  const out = [h("h1", {}, `${n}-week plan`), h("p", { class: "mu small" }, `${fmtDate(plan.weeks[0].startDate)} → ${fmtDate(plan.profile.raceDate)} · ${plan.profile.daysPerWeek} days a week`)];

  out.push(h("div", { class: "phasebar" }, plan.phases.map((ph) => {
    const len = ph.endWeek - ph.startWeek + 1;
    const now = cur.index - 1 >= ph.startWeek && cur.index - 1 <= ph.endWeek;
    return h("div", { class: now ? "now" : "", style: `flex:${len};background:${PHASE[ph.id][1]}` }, len >= 2 ? PHASE[ph.id][0] : "");
  })));

  out.push(h("div", { class: "card", style: "margin-top:14px" },
    h("button", { class: "linkish", onclick: () => { S.showMethod = !S.showMethod; render(); } }, S.showMethod ? "Hide method ▲" : "How this plan works ▼"),
    S.showMethod ? h("ol", { class: "principles" }, PRINCIPLES.map(([b, txt]) => h("li", {}, h("b", {}, b), " ", txt))) : null));

  const z = plan.zones;
  out.push(h("h2", {}, "Your paces"), h("div", { class: "card" }, h("table", { class: "zones" }, h("tbody", {},
    [["Easy / long (or HR Zone 2)", z.easy], ["Steady", z.steady], ["Hyrox race pace", z.race], ["Tempo", z.tempo], ["Threshold", z.threshold]]
      .map(([l, r]) => h("tr", {}, h("td", {}, l), h("td", {}, fmtRange(r))))))));

  out.push(h("h2", {}, "Weeks"));
  if (!S.expandedInit) { S.expanded.add(cur.index); S.expandedInit = true; }
  for (const w of plan.weeks) {
    const open = S.expanded.has(w.index);
    const doneCount = w.sessions.filter((s) => isDone(s, m)).length;
    out.push(h("div", { class: `card week${w.index === cur.index ? " current" : ""}` },
      h("button", { "aria-expanded": String(open), onclick: () => { if (open) S.expanded.delete(w.index); else S.expanded.add(w.index); render(); } },
        h("span", { class: "strip", style: `background:${PHASE[w.phase][1]}` }),
        h("div", { class: "grow" },
          h("div", { class: "row" }, h("span", { class: "wk" }, `Week ${w.index}`), w.deload ? h("span", { class: "chip deload" }, "Deload") : null,
            w.index === cur.index ? h("span", { class: "chip watch" }, "Now") : null),
          h("div", { class: "meta" }, `${fmtDate(w.startDate, { day: "numeric", month: "short" })} · ${w.focus}`)),
        h("div", { class: "vol" }, h("b", { class: "num" }, `${w.runKm} km`), `${w.hours} h${doneCount ? ` · ${doneCount}/${w.sessions.length} ✓` : ""}`)),
      open ? h("div", { class: "sess" }, w.sessions.map((s) => dayRow(s, m, t))) : null));
  }
  return h("div", {}, out);
}

/* ---------------------------------------------------------------- stats */
function viewStats(plan) {
  const e = plan.estimate;
  const out = [h("h1", {}, "Progress")];
  const segs = [["Runs", e.runSec, "var(--k-run)"], ["Stations", e.stationSec, "var(--k-hyrox)"], ["Roxzone", e.roxzoneSec, "var(--mu2)"]];
  out.push(h("div", { class: "card" },
    h("div", { class: "eyebrow" }, "Planning estimate"),
    h("div", { class: "row between", style: "align-items:flex-end;margin-top:6px" },
      h("div", { class: "big num" }, fmtDuration(e.totalSec)),
      h("div", { class: "mu small", style: "text-align:right" }, `${fmtDuration(e.rangeSec[0])}–${fmtDuration(e.rangeSec[1])}`, h("br"), `runs @ ${fmtPace(e.runPaceSec)}/km`)),
    h("div", { class: "stackbar" }, segs.map(([, v, c]) => h("span", { style: `flex:${v};background:${c}` }))),
    h("div", { class: "legend" }, segs.map(([l, v, c]) => h("span", {}, h("i", { style: `background:${c}` }), `${l} ${fmtDuration(v)}`))),
    h("p", { class: "hint" }, "Benchmarks scaled by your station ratings. Your full sim replaces this with real splits.")));

  const max = Math.max(...e.stations.map((s) => s.sec));
  out.push(h("h2", {}, "Stations"), h("div", { class: "card" },
    [...e.stations].sort((a, b) => b.sec - a.sec).map((s) => {
      const weak = plan.profile.stationRatings[s.id] <= 2;
      return h("div", { class: "hbar" },
        h("div", { class: "row between" }, h("span", {}, s.name, weak ? h("span", { class: "chip key", style: "margin-left:8px;padding:1px 7px" }, "focus") : null),
          h("span", { class: "num mu" }, fmtDuration(s.sec))),
        h("div", { class: "track" }, h("div", { class: "fill", style: `width:${(s.sec / max) * 100}%;background:${weak ? "var(--key)" : "var(--k-hyrox)"}` })));
    })));

  out.push(h("h2", {}, "Weekly running"), h("div", { class: "card" }, volumeChart(plan),
    h("div", { class: "legend", style: "margin-top:8px" }, Object.entries(PHASE).map(([, [l, c]]) => h("span", {}, h("i", { style: `background:${c}` }), l)),
      h("span", {}, h("i", { style: "background:var(--tx);border-radius:50%" }), "COROS actual"))));

  if (coros.mcp) {
    const f = coros.fitness;
    out.push(h("h2", {}, "COROS fitness"), h("div", { class: "metrics", style: "grid-template-columns:repeat(2,1fr)" },
      metric(f?.vo2max ?? "–", "VO2max"), metric(f?.thresholdPaceSec ? `${fmtPace(f.thresholdPaceSec)}/km` : "–", "Threshold pace"),
      metric(f?.predictions?.fiveK ? fmtDuration(f.predictions.fiveK) : "–", "5 km prediction"),
      metric(coros.activities.length ? `${C.weeklyRunKm(coros.activities)} km` : "–", "Run km/wk (4 wk)")));
    const lc = loadChart(coros.load);
    if (lc) out.push(h("h2", {}, "Load ratio, 28 days"), h("div", { class: "card" }, lc,
      h("p", { class: "hint" }, "Shaded band 0.8–1.3 is the productive zone. Above 1.5 the plan tells you to back off.")));
  }
  return h("div", {}, out);
}

function volumeChart(plan) {
  const W = 340, H = 130, padB = 18, n = plan.weeks.length;
  const actual = plan.weeks.map((w) => {
    const end = addDays(w.startDate, 6);
    const acts = coros.activities.filter((a) => a.date >= w.startDate && a.date <= end && a.sportType >= 100 && a.sportType <= 103);
    return acts.length ? acts.reduce((s, a) => s + (a.distanceKm || 0), 0) : null;
  });
  const max = Math.max(...plan.weeks.map((w) => w.runKm), ...actual.filter((x) => x != null), 10);
  const bw = W / n;
  const y = (v) => H - padB - (v / max) * (H - padB - 8);
  const svg = h("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Planned run km per week" });
  plan.weeks.forEach((w, i) => {
    svg.append(h("rect", { x: i * bw + 1.5, y: y(w.runKm), width: bw - 3, height: H - padB - y(w.runKm), rx: 2, fill: PHASE[w.phase][1], opacity: w.deload ? 0.45 : 0.85 }));
    if (actual[i] != null) svg.append(h("circle", { cx: i * bw + bw / 2, cy: y(actual[i]), r: 3.2, fill: "#f4f5f7" }));
    if (i % 3 === 0 || i === n - 1) svg.append(h("text", { x: i * bw + bw / 2, y: H - 4, "text-anchor": "middle" }, `W${w.index}`));
  });
  svg.append(h("text", { x: 2, y: 10 }, `${Math.round(max)} km`));
  return svg;
}

function loadChart(load) {
  const pts = load.filter((d) => d.ratio != null);
  if (pts.length < 2) return null;
  const W = 340, H = 120, L = 26, B = 18;
  const x = (i) => L + (i * (W - L - 6)) / (pts.length - 1);
  const lo = 0.3, hi = 1.8;
  const y = (v) => H - B - ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * (H - B - 8);
  const svg = h("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "COROS load ratio" });
  svg.append(h("rect", { x: L, y: y(1.3), width: W - L - 6, height: y(0.8) - y(1.3), fill: "rgba(52,211,153,.12)" }));
  for (const v of [0.8, 1.3, 1.5]) {
    svg.append(h("line", { x1: L, x2: W - 6, y1: y(v), y2: y(v), stroke: v === 1.5 ? "rgba(248,113,113,.5)" : "rgba(255,255,255,.08)", "stroke-dasharray": "3 3" }));
    svg.append(h("text", { x: 2, y: y(v) + 3 }, v.toFixed(1)));
  }
  svg.append(h("polyline", { points: pts.map((d, i) => `${x(i)},${y(d.ratio)}`).join(" "), fill: "none", stroke: "#d7ff3a", "stroke-width": 2, "stroke-linejoin": "round" }));
  const lastI = pts.length - 1;
  svg.append(h("circle", { cx: x(lastI), cy: y(pts[lastI].ratio), r: 4, fill: "#d7ff3a" }));
  svg.append(h("text", { x: L, y: H - 4 }, fmtDate(pts[0].date, { day: "numeric", month: "short" })));
  svg.append(h("text", { x: W - 6, y: H - 4, "text-anchor": "end" }, fmtDate(pts[lastI].date, { day: "numeric", month: "short" })));
  return svg;
}

/* ---------------------------------------------------------------- setup */
function defaultDraft() {
  const f = coros.fitness;
  const p = S.profile;
  if (p) {
    return { ...p, thresholdPace: fmtPace(p.thresholdPaceSec), stationRatings: { ...p.stationRatings }, equipment: { ...p.equipment }, touched: false };
  }
  return {
    raceName: RACES[0].name, raceDate: RACES[0].date, division: "open", sex: "male", daysPerWeek: 6, longRunDay: 6,
    thresholdPace: f?.thresholdPaceSec ? fmtPace(f.thresholdPaceSec) : "5:00",
    weeklyRunKm: coros.activities.length ? Math.max(10, Math.round(C.weeklyRunKm(coros.activities))) : 25,
    stationRatings: Object.fromEntries(STATIONS.map((s) => [s.id, 3])),
    equipment: { sled: true, skiErg: true, rower: true, wallBall: true },
    startDate: todayISO(), touched: false,
  };
}
function viewSetup() {
  if (!S.draft) S.draft = defaultDraft();
  const d = S.draft;
  const set = (patch) => { Object.assign(d, patch, { touched: true }); render(); };
  const seg = (options, value, onPick) => h("div", { class: "seg" }, options.map(([v, l]) => h("button", { class: v === value ? "on" : "", onclick: () => onPick(v) }, l)));
  const out = [];
  out.push(h("h1", {}, S.profile ? "Setup" : "Build your Hyrox plan"));
  out.push(h("p", { class: "mu small" }, S.profile ? "Changes rebuild the plan from today. Completed and sent sessions are kept."
    : "A periodised block built from how Elite 15 athletes train, scaled to you. Takes 30 seconds."));
  if (S.loadError) out.push(h("div", { class: "note" }, `Couldn't load your saved plan (${S.loadError}). Building a new one will replace it.`));
  if (planCache.err && S.profile) out.push(h("div", { class: "note" }, planCache.err));

  out.push(h("div", { class: "field" }, h("div", { class: "lbl" }, "Race"),
    h("div", { class: "races" }, RACES.map((r) => h("button", { class: `race${d.raceName === r.name ? " on" : ""}`, onclick: () => set({ raceName: r.name, raceDate: r.date }) },
      h("b", {}, r.short), h("span", {}, r.when)))),
    h("div", { class: "field" }, h("label", { for: "rd" }, "Your race day"),
      h("input", { id: "rd", type: "date", value: d.raceDate, onchange: (e) => set({ raceDate: e.target.value }) }),
      h("div", { class: "hint" }, "Multi-day events: pick your wave's date."))));

  out.push(h("div", { class: "field" }, h("div", { class: "lbl" }, "Division"),
    seg([["open", "Open"], ["pro", "Pro"]], d.division, (v) => set({ division: v }))));
  out.push(h("div", { class: "field" }, h("div", { class: "lbl" }, "Category (sets race weights)"),
    seg([["male", "Men"], ["female", "Women"]], d.sex, (v) => set({ sex: v }))));
  out.push(h("div", { class: "field" }, h("div", { class: "lbl" }, "Training days per week"),
    seg([[4, "4"], [5, "5"], [6, "6"], [7, "7"]], d.daysPerWeek, (v) => set({ daysPerWeek: v }))));
  out.push(h("div", { class: "field" }, h("div", { class: "lbl" }, "Long run day"),
    seg([[5, "Saturday"], [6, "Sunday"]], d.longRunDay, (v) => set({ longRunDay: v }))));

  const f = coros.fitness;
  out.push(h("h2", {}, "Running fitness"));
  out.push(h("div", { class: "card" },
    f?.thresholdPaceSec ? h("div", { class: "row between" },
      h("div", { class: "small" }, h("b", {}, "From COROS: "), `threshold ${fmtPace(f.thresholdPaceSec)}/km${f.vo2max ? ` · VO2max ${f.vo2max}` : ""}${coros.activities.length ? ` · ${C.weeklyRunKm(coros.activities)} km/wk` : ""}`),
      h("button", { class: "linkish", onclick: () => set({ thresholdPace: fmtPace(f.thresholdPaceSec), weeklyRunKm: Math.max(10, Math.round(C.weeklyRunKm(coros.activities) || d.weeklyRunKm)) }) }, "Use"))
      : h("div", { class: "hint", style: "margin:0" }, coros.mcp ? "Loading COROS fitness…" : "Connect COROS to fill these in automatically."),
    h("div", { class: "row", style: "gap:10px;align-items:flex-start" },
      h("div", { class: "field grow" }, h("label", { for: "tp" }, "Threshold pace /km"),
        h("input", { id: "tp", type: "text", inputmode: "numeric", value: d.thresholdPace, placeholder: "4:34", onchange: (e) => set({ thresholdPace: e.target.value }) })),
      h("div", { class: "field grow" }, h("label", { for: "km" }, "Run km / week now"),
        h("input", { id: "km", type: "number", min: 0, max: 150, value: d.weeklyRunKm, onchange: (e) => set({ weeklyRunKm: Number(e.target.value) }) })))));

  out.push(h("h2", {}, "Stations: be honest"));
  out.push(h("div", { class: "card" },
    h("div", { class: "row between tiny mu", style: "margin-bottom:4px" }, h("span", {}, "1 = weakness"), h("span", {}, "5 = strength")),
    STATIONS.map((s) => h("div", { class: "rate" }, h("span", {}, s.name),
      h("div", { class: "dots" }, [1, 2, 3, 4, 5].map((v) => h("button", {
        class: d.stationRatings[s.id] === v ? "on" : "", "aria-label": `${s.name} ${v}`,
        onclick: () => set({ stationRatings: { ...d.stationRatings, [s.id]: v } }),
      }, v))))),
    h("p", { class: "hint" }, "Stations rated 1–2 come up twice as often in your compromised sessions.")));

  out.push(h("h2", {}, "Your gym has"));
  out.push(h("div", { class: "toggles" }, [["sled", "Sled"], ["skiErg", "SkiErg"], ["rower", "Rower"], ["wallBall", "Wall ball + target"]].map(([k, l]) =>
    h("button", { class: `tgl${d.equipment[k] ? " on" : ""}`, onclick: () => set({ equipment: { ...d.equipment, [k]: !d.equipment[k] } }) }, l, h("i")))));

  const T = E.parsePace(d.thresholdPace || "");
  const weeks = d.raceDate ? Math.floor(daysBetween(E.mondayOf(todayISO()), E.mondayOf(d.raceDate)) / 7) + 1 : 0;
  const problem = !T || T < 180 || T > 480 ? "Threshold pace should look like 4:34" : weeks < 4 ? "Race is under 4 weeks away" : weeks > 30 ? "Race is more than 30 weeks away" : null;
  out.push(h("div", { style: "margin-top:22px" },
    problem ? h("p", { class: "hint", style: "color:var(--warn);text-align:center" }, problem) : h("p", { class: "hint", style: "text-align:center" }, `${weeks} weeks · starts today`),
    h("button", { class: "btn", disabled: Boolean(problem), onclick: () => buildPlan(T) }, S.profile ? "Rebuild plan" : "Build my plan")));

  out.push(h("p", { class: "hint", style: "text-align:center;margin-top:14px" },
    store.mode === "account" ? "Saved privately to your Claude account." : "Saved on this device only."));
  if (S.profile) {
    out.push(h("div", { style: "margin-top:18px" }, S.resetArm
      ? h("div", { class: "confirm" }, h("b", {}, "Delete your plan and progress?"), h("p", { class: "hint" }, "Workouts already on COROS stay there."),
        h("div", { class: "btn-row" }, h("button", { class: "btn ghost small", onclick: () => { S.resetArm = false; render(); } }, "Cancel"),
          h("button", { class: "btn small", style: "background:var(--bad)", onclick: resetAll }, "Delete")))
      : h("button", { class: "btn ghost", onclick: () => { S.resetArm = true; render(); } }, "Start over")));
  }
  return h("div", {}, out);
}
function buildPlan(T) {
  const d = S.draft;
  const startDate = S.profile ? todayISO() < S.profile.startDate ? S.profile.startDate : todayISO() : todayISO();
  const profile = {
    raceName: d.raceName && RACES.some((r) => r.name === d.raceName && r.date === d.raceDate) ? d.raceName : d.raceName || "Hyrox",
    raceDate: d.raceDate, division: d.division, sex: d.sex, daysPerWeek: d.daysPerWeek, longRunDay: d.longRunDay,
    thresholdPaceSec: T, vo2max: coros.fitness?.vo2max, weeklyRunKm: Number(d.weeklyRunKm) || 20,
    stationRatings: d.stationRatings, equipment: d.equipment, startDate: S.profile ? S.profile.startDate : startDate,
  };
  try { E.generatePlan(profile); } catch (e) { toast(e.message); return; }
  S.profile = profile; S.draft = null; S.tab = "today"; S.expanded.clear(); S.expandedInit = false;
  store.save("profile", profile);
  toast("Plan built. Let's go.");
  render(); window.scrollTo(0, 0);
}
async function resetAll() {
  S.profile = null; S.done = {}; S.pushed = {}; S.draft = null; S.resetArm = false;
  await Promise.all([store.save("profile", null), saveProgress()]);
  render();
}

/* ---------------------------------------------------------------- sheet */
function openSheet(id) { S.sheet = id; S.confirm = null; renderSheet(); }
function closeSheet() { S.sheet = null; S.confirm = null; renderSheet(); }
function renderSheet() {
  const el = $("sheet");
  const plan = getPlan();
  const s = plan && S.sheet ? E.allSessions(plan).find((x) => x.id === S.sheet) : null;
  if (!s) { el.hidden = true; el.replaceChildren(); document.body.style.overflow = ""; return; }
  const m = matches(plan);
  const t = todayISO();
  const act = m.get(s.id);
  const blocks = s.blocks.map((b) => h("div", { class: "blk" },
    b.repeats > 1 ? h("div", { class: "rep" }, `${b.repeats} ×`) : null,
    b.steps.map((st) => h("div", { class: "step" },
      h("span", {}, st.label),
      st.pace ? h("span", { class: "pill" }, fmtRange(st.pace)) : st.hrZone && st.kind !== "lift" ? h("span", { class: "pill" }, `HR Z${st.hrZone}`) : null)),
    b.rotation?.length ? h("ol", { class: "rounds" }, b.rotation.slice(0, b.repeats).map((r) => h("li", {}, h("span", { class: "grow" }, r.label), h("span", { class: "pill" }, `~${fmtDuration(r.estSec)}`)))) : null,
    b.note ? h("p", { class: "hint" }, b.note) : null));

  let action;
  if (s.watch === "coros-run") {
    if (S.pushed[s.id]) action = h("div", { class: "note" }, h("b", {}, "On your COROS calendar. "), "Sync the COROS app to load it on the watch. Move or delete it in the COROS app.");
    else if (!coros.mcp) action = h("div", { class: "note" }, "Connect COROS (open this in Claude with the COROS connector) to send this to your watch.");
    else if (s.date < t) action = null;
    else if (daysBetween(t, s.date) > 90) action = h("div", { class: "note" }, "COROS accepts workouts up to 90 days ahead. This one unlocks later.");
    else if (S.confirm === s.id) action = confirmBox([s]);
    else action = h("button", { class: "btn", disabled: S.sending, onclick: () => { S.confirm = s.id; renderSheet(); } }, S.sending ? "Sending…" : "Send to my watch");
  } else if (s.kind !== "race") {
    action = h("div", { class: "note" }, "Follow this one here. COROS MCP can only create run, bike and trail workouts, so strength and erg work can't go to the watch yet. Record it in Strength or Gym Cardio mode and it'll tick off automatically.");
  } else {
    action = h("div", { class: "note" }, "Race day: use your watch's Hyrox or hybrid mode, not a structured workout.");
  }

  el.replaceChildren(h("div", { class: "panel", role: "dialog", "aria-modal": "true", "aria-label": s.title },
    h("button", { class: "close", "aria-label": "Close", onclick: closeSheet }, "×"),
    h("div", { class: "grab" }),
    h("div", { class: "row", style: "flex-wrap:wrap" }, kindTag(s), phaseChip(s.phase), s.key ? h("span", { class: "chip key" }, "Key") : null),
    h("h1", {}, s.title),
    h("div", { class: "mu small" }, `${fmtDate(s.date, { weekday: "long", day: "numeric", month: "long" })} · Week ${s.week}`),
    h("div", { class: "metrics" }, metric(`${s.estMinutes}′`, "Duration"), metric(s.runKm ? `${s.runKm} km` : "–", "Running"), metric(s.rpe.split(",")[0], "Effort")),
    h("p", { style: "margin-top:14px" }, s.purpose),
    blocks,
    h("div", { class: "why" }, h("b", { style: "color:var(--tx)" }, "Why this session · "), s.why),
    act ? h("div", { class: "note", style: "margin-top:12px;background:color-mix(in srgb,var(--ok) 10%,var(--s2))" },
      h("b", {}, "Done on COROS: "), `${act.sportName}${act.distanceKm ? `, ${act.distanceKm} km` : ""}${act.durationSec ? ` in ${fmtDuration(act.durationSec)}` : ""}${act.avgHr ? `, avg HR ${act.avgHr}` : ""}`) : null,
    h("div", { class: "stack", style: "margin-top:16px" },
      action,
      act ? null : h("button", { class: "btn ghost", onclick: () => toggleDone(s.id) }, S.done[s.id] ? "Mark as not done" : "Mark as done"))));
  el.hidden = false;
  document.body.style.overflow = "hidden";
}
$("sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && S.sheet) closeSheet(); });

/* ================================================================== boot */
async function boot() {
  bindTabs(); renderChip(); render();
  initCoros();
  await store.init();
  try {
    const [profile, progress] = await Promise.all([store.load("profile"), store.load("progress")]);
    S.profile = profile || null;
    S.done = progress?.done || {};
    S.pushed = progress?.pushed || {};
  } catch (e) { S.loadError = errText(e); }
  S.loaded = true;
  if (!S.profile) S.tab = "profile";
  render();
}
boot();
