/**
 * Adaptive layer: turns what you actually did (COROS laps, HRV, resting HR,
 * load) into suggestions. Nothing here changes the plan by itself. Every
 * suggestion carries a patch the athlete can accept, and the planner
 * regenerates from profile + accepted adjustments.
 *
 * See docs/ADAPTATION.md for the reasoning behind each threshold.
 */
import { daysBetween } from "./dates.js";
import { allSessions, weekForDate } from "./planner.js";
import { RATING_FACTOR, STATION_BY_ID, STATIONS } from "./stations.js";
import { fmtDuration, fmtPace, mid } from "./zones.js";
import type {
  Adjustments, AthleteProfile, KeyKind, Plan, Rating, Session, StationDose, StationId, Step, Zones,
} from "./types.js";

/* ================================================================= input */
export interface LapLite { distanceM: number; durationSec: number; avgHr?: number }
export interface HrvDay { date: string; avg: number; low: number; high: number; baseline: number }
export interface RhrDay { date: string; bpm: number }
export interface LoadPoint { date: string; ratio?: number }

/* =============================================================== helpers */
export const median = (xs: number[]): number | undefined => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
function weightedMedian(pairs: [number, number][]): number | undefined {
  const s = pairs.filter(([, w]) => w > 0).sort((a, b) => a[0] - b[0]);
  const total = s.reduce((a, [, w]) => a + w, 0);
  let acc = 0;
  for (const [v, w] of s) { acc += w; if (acc >= total / 2) return v; }
  return undefined;
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** Steps shorter than this (strides) don't count towards pace or compliance. */
const MIN_SCORED_SEC = 45;

/* ======================================================= expand & align */
export interface ExpandedStep { step: Step; round: number; block: number; dose?: StationDose }

export function expandSteps(s: Session): ExpandedStep[] {
  const out: ExpandedStep[] = [];
  s.blocks.forEach((b, block) => {
    for (let round = 0; round < b.repeats; round++) {
      for (const step of b.steps) {
        const dose = step.kind === "station" ? (step.rotate ? b.rotation?.[round % (b.rotation?.length || 1)] : step.dose) : undefined;
        out.push({ step, round, block, dose });
      }
    }
  });
  return out;
}

function fits(step: Step, lap: LapLite): boolean {
  if (step.kind === "station") return true;
  if (step.distanceM) return Math.abs(lap.distanceM - step.distanceM) / step.distanceM <= 0.08;
  if (step.durationSec) return Math.abs(lap.durationSec - step.durationSec) / step.durationSec <= 0.12;
  return true;
}

/**
 * Structured COROS workouts record one lap per step, so a clean session
 * aligns 1:1. Otherwise (an extra lap press, a skipped rep, stopped early)
 * walk both lists and let a step skip up to two stray laps.
 */
export function alignLaps(steps: ExpandedStep[], laps: LapLite[]): (LapLite | undefined)[] {
  if (laps.length === steps.length) return [...laps];
  const out: (LapLite | undefined)[] = new Array(steps.length).fill(undefined);
  let j = 0;
  for (let i = 0; i < steps.length && j < laps.length; i++) {
    let k = j;
    while (k < laps.length && k - j <= 2 && !fits(steps[i].step, laps[k])) k++;
    if (k < laps.length && k - j <= 2) { out[i] = laps[k]; j = k + 1; }
  }
  return out;
}

/* =============================================================== scoring */
export interface RepScore {
  label: string;
  target: { min: number; max: number };
  paceSec: number;
  /** actual pace ÷ target midpoint: <1 faster, >1 slower */
  ratio: number;
  onTarget: boolean;
  /** hit the target or faster */
  success: boolean;
  hr?: number;
  round: number;
  block: number;
}
export interface StationSplit { station: StationId; sec: number; fraction: number; fullSec: number }
export interface CompromiseSplit { station: StationId; deltaSec: number }

export interface WorkoutScore {
  sessionId: string;
  date: string;
  kind: Session["kind"];
  indoor: boolean;
  /** median logged ÷ planned distance on distance reps */
  distanceScale?: number;
  distanceMismatch: boolean;
  /** evidence weight for pace insights (outdoor 1, indoor ½, mismatch ½, compromised ½) */
  weight: number;
  reps: RepScore[];
  plannedReps: number;
  successRate: number;
  onTargetRate: number;
  ratio?: number;
  /** heart-rate cost of speed: avg HR ÷ speed (m/s). Lower = more efficient. */
  hrCost?: number;
  stations: StationSplit[];
  compromise: CompromiseSplit[];
  aligned: boolean;
  /** Hyrox session done at race intent (build onwards), so station times are representative. */
  raceEffort: boolean;
  decision: "progress" | "repeat" | "ease";
}

export function scoreWorkout(s: Session, laps: LapLite[], opts: { indoor?: boolean } = {}): WorkoutScore {
  const ex = expandSteps(s);
  const al = alignLaps(ex, laps);
  const reps: RepScore[] = [];
  const stations: StationSplit[] = [];
  const scales: number[] = [];
  let plannedReps = 0;

  ex.forEach((e, i) => {
    const lap = al[i];
    const st = e.step;
    if (st.kind === "run" && st.pace && (st.distanceM || (st.durationSec ?? 0) >= MIN_SCORED_SEC)) {
      plannedReps++;
      if (!lap || lap.distanceM < 50 || lap.durationSec < 10) return;
      const paceSec = lap.durationSec / (lap.distanceM / 1000);
      const { min, max } = st.pace;
      reps.push({
        label: st.label, target: { min, max }, paceSec, ratio: paceSec / mid(st.pace),
        onTarget: paceSec >= min - 3 && paceSec <= max + 3, success: paceSec <= max + 3,
        hr: lap.avgHr, round: e.round, block: e.block,
      });
      if (st.distanceM) scales.push(lap.distanceM / st.distanceM);
    }
    if (st.kind === "station" && lap && e.dose) {
      stations.push({ station: e.dose.station, sec: lap.durationSec, fraction: e.dose.fraction, fullSec: lap.durationSec / e.dose.fraction });
    }
  });

  // Compromise: in station rounds, run r vs run r-1 isolates the station in between.
  const compromise: CompromiseSplit[] = [];
  s.blocks.forEach((b, block) => {
    if (!b.rotation?.length) return;
    const runs = reps.filter((r) => r.block === block).sort((a, b2) => a.round - b2.round);
    for (let k = 1; k < runs.length; k++) {
      if (runs[k].round !== runs[k - 1].round + 1) continue;
      const station = b.rotation[runs[k - 1].round % b.rotation.length].station;
      compromise.push({ station, deltaSec: runs[k].paceSec - runs[k - 1].paceSec });
    }
  });

  const indoor = Boolean(opts.indoor);
  const distanceScale = scales.length >= 2 ? median(scales) : undefined;
  const distanceMismatch = indoor && distanceScale !== undefined && Math.abs(distanceScale - 1) > 0.02;
  const weight = (indoor ? 0.5 : 1) * (distanceMismatch ? 0.5 : 1) * (s.kind === "compromised" ? 0.5 : 1);
  const withHr = reps.filter((r) => r.hr);
  const hrCost = withHr.length ? withHr.reduce((a, r) => a + r.hr! / (1000 / r.paceSec), 0) / withHr.length : undefined;
  const successRate = plannedReps ? reps.filter((r) => r.success).length / plannedReps : 1;
  const onTargetRate = plannedReps ? reps.filter((r) => r.onTarget).length / plannedReps : 1;
  const aligned = plannedReps === 0 ? stations.length > 0 : reps.length / plannedReps >= 0.5;

  return {
    sessionId: s.id, date: s.date, kind: s.kind, indoor, distanceScale, distanceMismatch, weight,
    reps, plannedReps, successRate, onTargetRate, ratio: median(reps.map((r) => r.ratio)), hrCost,
    stations, compromise, aligned,
    raceEffort: s.kind === "compromised" && s.key && s.phase !== "base",
    decision: successRate >= 0.85 ? "progress" : successRate >= 0.5 ? "repeat" : "ease",
  };
}

/* ========================================================= pace insight */
export interface PaceInsight {
  status: "learning" | "on-point" | "ahead" | "behind";
  ratio?: number;
  evidence: number;
  sessions: string[];
  suggestedThresholdSec?: number;
  headline: string;
  detail: string;
}

/**
 * Runna-style pace insight: look at threshold-type sessions (threshold reps,
 * sub-threshold, 800s, tempo) over the last 4 weeks, normalise every rep to
 * its target, and only move threshold when the evidence is consistent.
 * Down-weights indoor sessions, distance mismatches, and "fast" sessions that
 * cost unusually high HR. Race-pace runs inside Hyrox sessions are left out:
 * they measure station fatigue, not threshold.
 */
export function paceInsight(scores: WorkoutScore[], p: AthleteProfile, today: string): PaceInsight {
  const recent = scores
    .filter((s) => s.aligned && s.kind === "threshold" && s.ratio !== undefined && daysBetween(s.date, today) >= 0 && daysBetween(s.date, today) <= 28)
    .filter((s) => !p.pacesSetOn || s.date > p.pacesSetOn)
    .sort((a, b) => a.date.localeCompare(b.date));
  const costs = recent.map((s) => s.hrCost).filter((c): c is number => c !== undefined);
  const medCost = costs.length >= 3 ? median(costs) : undefined;
  const weighted = recent.map((s) => {
    let w = s.weight;
    if (medCost && s.hrCost) {
      const rel = s.hrCost / medCost;
      if (s.ratio! < 1 && rel > 1.03) w *= 0.5; // fast, but it cost more HR than usual
      if (s.ratio! > 1 && rel < 0.97) w *= 0.5; // slow, but it was cheap
    }
    return { s, w };
  });
  const evidence = Math.round(weighted.reduce((a, x) => a + x.w, 0) * 10) / 10;
  const sessions = recent.map((s) => s.sessionId);
  if (recent.length < 3 || evidence < 2) {
    return { status: "learning", evidence, sessions, headline: "Learning your paces",
      detail: `Needs 3 threshold sessions from the plan (outdoor counts most). ${recent.length} so far${p.pacesSetOn ? " since paces were last set" : " in the last 4 weeks"}.` };
  }
  const ratio = weightedMedian(weighted.map(({ s, w }) => [s.ratio!, w]))!;
  const last3 = recent.slice(-3);
  const T = p.thresholdPaceSec;
  const step = (r: number) => clamp(Math.round(Math.abs(1 - r) * T * 0.75), 2, 6);
  const pct = Math.abs(Math.round((1 - ratio) * 1000) / 10);
  if (ratio <= 0.98 && last3.filter((s) => s.ratio! <= 0.985).length >= 2) {
    const next = T - step(ratio);
    return { status: "ahead", ratio, evidence, sessions, suggestedThresholdSec: next, headline: "Ahead of your paces",
      detail: `Key reps are running ${pct}% quicker than target. Suggest threshold ${fmtPace(T)} → ${fmtPace(next)}/km.` };
  }
  if (ratio >= 1.025 && last3.filter((s) => s.ratio! >= 1.02).length >= 2) {
    const next = T + step(ratio);
    return { status: "behind", ratio, evidence, sessions, suggestedThresholdSec: next, headline: "Paces running hot",
      detail: `Key reps are ${pct}% slower than target. Suggest threshold ${fmtPace(T)} → ${fmtPace(next)}/km so sessions hit the right zone.` };
  }
  return { status: "on-point", ratio, evidence, sessions, headline: "Pace on point",
    detail: `Key reps within ${pct}% of target over ${recent.length} sessions.` };
}

/* ============================================================== stations */
export interface StationProfile {
  id: StationId;
  name: string;
  samples: number;
  fullSec?: number;
  rating?: Rating;
  compromiseSec?: number;
  compromiseSamples: number;
}

export function stationProfile(scores: WorkoutScore[], p: AthleteProfile, today: string): StationProfile[] {
  const recent = scores.filter((s) => s.aligned && daysBetween(s.date, today) <= 56);
  return STATIONS.map((st) => {
    const times = recent.filter((s) => s.raceEffort).flatMap((s) => s.stations.filter((x) => x.station === st.id && x.fraction >= 0.25).map((x) => x.fullSec));
    const deltas = recent.flatMap((s) => s.compromise.filter((x) => x.station === st.id).map((x) => x.deltaSec));
    const fullSec = times.length >= 2 ? median(times) : undefined;
    let rating: Rating | undefined;
    if (fullSec) {
      const pro = p.division === "pro" && ["sledPush", "sledPull", "farmers", "lunges", "wallBalls"].includes(st.id) ? 1.15 : 1;
      const factor = fullSec / (st.benchmarkSec * pro);
      rating = (Object.entries(RATING_FACTOR) as [string, number][])
        .reduce((best, [r, f]) => (Math.abs(f - factor) < Math.abs(RATING_FACTOR[best] - factor) ? (Number(r) as Rating) : best), 3 as Rating);
    }
    const c = deltas.length >= 2 ? median(deltas) : undefined;
    return { id: st.id, name: st.name, samples: times.length, fullSec, rating,
      compromiseSec: c === undefined ? undefined : Math.round(c), compromiseSamples: deltas.length };
  });
}

/* ========================================================== aerobic trend */
export interface Activity { date: string; sportType: number; durationSec?: number; distanceKm?: number; avgPaceSec?: number; avgHr?: number }

/**
 * Efficiency factor on easy outdoor runs: metres per minute per heartbeat.
 * A rising trend means the same HR buys more speed (aerobic fitness up).
 */
export function aerobicTrend(acts: Activity[], z: Zones): { changePct: number; n: number } | undefined {
  const easy = acts
    .filter((a) => a.sportType === 100 && a.avgPaceSec && a.avgHr && (a.durationSec ?? 0) >= 20 * 60 && a.avgPaceSec >= z.steady.max)
    .map((a) => ({ t: Date.parse(a.date) / 86_400_000, ef: 60_000 / a.avgPaceSec! / a.avgHr! }))
    .sort((a, b) => a.t - b.t);
  if (easy.length < 4) return undefined;
  const n = easy.length;
  const mt = easy.reduce((a, x) => a + x.t, 0) / n;
  const me = easy.reduce((a, x) => a + x.ef, 0) / n;
  const slope = easy.reduce((a, x) => a + (x.t - mt) * (x.ef - me), 0) / easy.reduce((a, x) => a + (x.t - mt) ** 2, 0);
  return { changePct: Math.round(((slope * 28) / me) * 1000) / 10, n };
}

/* ============================================================== readiness */
export interface Recovery { hrvBelowDays: number; hrvLatest?: HrvDay; rhrDelta?: number; loadHighDays: number; loadLatest?: number }

export function recoverySignals(hrv: HrvDay[], rhr: RhrDay[], load: LoadPoint[]): Recovery {
  const h = [...hrv].sort((a, b) => a.date.localeCompare(b.date));
  const r = [...rhr].sort((a, b) => a.date.localeCompare(b.date));
  const l = [...load].sort((a, b) => a.date.localeCompare(b.date));
  const last5 = <T,>(xs: T[]) => xs.slice(-5);
  let rhrDelta: number | undefined;
  if (r.length >= 6) {
    const base = median(r.slice(0, -3).map((x) => x.bpm))!;
    rhrDelta = Math.round((r.slice(-3).reduce((a, x) => a + x.bpm, 0) / 3 - base) * 10) / 10;
  }
  return {
    hrvBelowDays: last5(h).filter((d) => d.avg < d.low).length,
    hrvLatest: h.at(-1),
    rhrDelta,
    loadHighDays: last5(l).filter((d) => (d.ratio ?? 0) > 1.5).length,
    loadLatest: l.at(-1)?.ratio,
  };
}

/* ============================================================ suggestions */
export interface Patch { profile?: Partial<AthleteProfile>; adjustments?: Adjustments }
export interface Suggestion {
  id: string;
  kind: "pace" | "deload-forward" | "deload-credit" | "hold" | "stations";
  title: string;
  detail: string;
  evidence: string[];
  patch: Patch;
}

export interface ReviewInput {
  plan: Plan;
  today: string;
  scores: WorkoutScore[];
  /** session ids marked done or matched to a COROS activity */
  done: Set<string>;
  load?: LoadPoint[];
  hrv?: HrvDay[];
  rhr?: RhrDay[];
}
export interface Review { pace: PaceInsight; stations: StationProfile[]; recovery: Recovery; suggestions: Suggestion[] }

export function review(input: ReviewInput): Review {
  const { plan, today, scores, done } = input;
  const p = plan.profile;
  const out: Suggestion[] = [];
  const pace = paceInsight(scores, p, today);
  const rec = recoverySignals(input.hrv ?? [], input.rhr ?? [], input.load ?? []);
  const cur = weekForDate(plan, today);
  const next = cur ? plan.weeks[cur.index] : undefined;
  const byId = new Map(scores.filter((s) => s.aligned).map((s) => [s.sessionId, s]));

  // 1. Pace
  if (pace.suggestedThresholdSec) {
    out.push({ id: `pace:${p.thresholdPaceSec}->${pace.suggestedThresholdSec}`, kind: "pace", title: pace.headline, detail: pace.detail,
      evidence: pace.sessions.slice(-4).map((id) => {
        const s = byId.get(id)!;
        const d = Math.round(Math.abs(1 - s.ratio!) * 1000) / 10;
        return `${s.date}: ${d}% ${s.ratio! <= 1 ? "quicker" : "slower"} than target${s.indoor ? " (indoor)" : ""}`;
      }),
      patch: { profile: { thresholdPaceSec: pace.suggestedThresholdSec, pacesSetOn: today } } });
  }

  if (cur && next) {
    const canChange = (w: typeof next) => !w.deload && w.phase !== "taper" && w.index !== plan.weeks.length;
    // 2. Pull a deload forward on fatigue signals
    const keyPaced = scores.filter((s) => s.aligned && s.kind === "threshold" && s.ratio !== undefined && s.date <= today).sort((a, b) => a.date.localeCompare(b.date));
    const behind2 = keyPaced.length >= 2 && keyPaced.slice(-2).every((s) => s.ratio! >= 1.03);
    const triggers = [
      rec.loadHighDays >= 3 ? `COROS load ratio above 1.5 on ${rec.loadHighDays} of the last 5 days` : null,
      rec.hrvBelowDays >= 3 ? `HRV below your normal range on ${rec.hrvBelowDays} of the last 5 mornings` : null,
      behind2 ? "Last two threshold sessions 3%+ off target" : null,
      rec.rhrDelta !== undefined && rec.rhrDelta >= 5 ? `Resting HR up ${rec.rhrDelta} bpm on your baseline` : null,
    ].filter((x): x is string => Boolean(x));
    if (triggers.length && canChange(next)) {
      out.push({ id: `deload-forward:w${next.index}`, kind: "deload-forward", title: `Make week ${next.index} a deload`,
        detail: "Fatigue signals are stacking up. Take the easy week now; the 3:1 rhythm restarts from it.",
        evidence: triggers, patch: { adjustments: { forceDeload: [next.index] } } });
    }

    // 3. Credit a de-facto easy week so the planned deload doesn't come straight after it
    if (next.deload && !cur.deload && daysBetween(cur.startDate, today) >= 4) {
      const due = cur.sessions.filter((s) => s.date < today);
      const plannedMin = due.reduce((a, s) => a + s.estMinutes, 0);
      const doneMin = due.filter((s) => done.has(s.id)).reduce((a, s) => a + s.estMinutes, 0);
      const lowLoad = rec.loadLatest !== undefined && rec.loadLatest < 0.8;
      if ((plannedMin && doneMin / plannedMin < 0.5) || lowLoad) {
        out.push({ id: `deload-credit:w${cur.index}`, kind: "deload-credit", title: `Count week ${cur.index} as your deload`,
          detail: `You've already had an easy week. Keep week ${next.index} as a normal training week instead of deloading again.`,
          evidence: [plannedMin ? `${Math.round((doneMin / plannedMin) * 100)}% of this week's planned time done` : "", lowLoad ? `Load ratio ${rec.loadLatest!.toFixed(2)}` : ""].filter(Boolean),
          patch: { adjustments: { creditDeload: [cur.index] } } });
      }
    }

    // 4. Hold progression when a key session didn't land (or was missed).
    //    Not when we're already suggesting next week becomes a deload.
    const deloadingNext = out.some((x) => x.kind === "deload-forward");
    if (canChange(next) && next.phase === cur.phase && !deloadingNext) {
      const holds: { kind: KeyKind; why: string }[] = [];
      for (const kind of ["threshold", "compromised"] as KeyKind[]) {
        const s = cur.sessions.find((x) => x.kind === kind && x.key && x.date < today);
        if (!s) continue;
        const sc = byId.get(s.id);
        if (!sc && !done.has(s.id)) holds.push({ kind, why: `${s.title}: missed` });
        else if (sc && sc.decision !== "progress") holds.push({ kind, why: `${s.title}: ${Math.round(sc.successRate * 100)}% of reps on target or faster` });
      }
      if (holds.length) {
        const both = holds.length === 2;
        out.push({ id: `hold:${holds.map((h) => h.kind).join("+")}:w${next.index}`, kind: "hold",
          title: both ? `Repeat this week's key sessions in week ${next.index}` : `Repeat the ${holds[0].kind === "threshold" ? "threshold" : "Hyrox"} session next week`,
          detail: "Progress when you've nailed a level, not because the calendar moved. Next week repeats this level; everything after shifts one step.",
          evidence: holds.map((h) => h.why), patch: { adjustments: { hold: holds.map((h) => ({ week: next.index, kind: h.kind })) } } });
      }
    }
  }

  // 5. Stations from measured splits
  const stations = stationProfile(scores, p, today);
  const ratingChanges = stations.filter((s) => s.rating && s.rating !== p.stationRatings[s.id]);
  const compChanges = stations.filter((s) => s.compromiseSec !== undefined && Math.abs((p.compromiseSec?.[s.id] ?? -99) - s.compromiseSec) >= 3);
  if (ratingChanges.length || compChanges.length) {
    const ratings = { ...p.stationRatings };
    ratingChanges.forEach((s) => { ratings[s.id] = s.rating!; });
    const comp = { ...(p.compromiseSec ?? {}) };
    compChanges.forEach((s) => { comp[s.id] = s.compromiseSec!; });
    out.push({ id: `stations:${ratingChanges.map((s) => s.id + s.rating).join(",")}|${compChanges.map((s) => s.id + s.compromiseSec).join(",")}`,
      kind: "stations", title: "Update stations from your sessions",
      detail: "Use your measured station times and post-station run splits instead of self-ratings. Rotation and finish estimate update.",
      evidence: [
        ...ratingChanges.map((s) => `${s.name}: ${fmtDuration(s.fullSec!)} race-equivalent → rating ${p.stationRatings[s.id]} → ${s.rating}`),
        ...compChanges.map((s) => `Run after ${s.name}: ${s.compromiseSec! >= 0 ? "+" : ""}${s.compromiseSec} s/km (${s.compromiseSamples} rounds)`),
      ],
      patch: { profile: { stationRatings: ratings, compromiseSec: comp } } });
  }

  return { pace, stations, recovery: rec, suggestions: out };
}

/* ================================================================= apply */
const union = (a: number[] = [], b: number[] = []) => [...new Set([...a, ...b])].sort((x, y) => x - y);

export function applyPatch(profile: AthleteProfile, adj: Adjustments, patch: Patch): { profile: AthleteProfile; adjustments: Adjustments } {
  const a = patch.adjustments ?? {};
  const holds = [...(adj.hold ?? [])];
  for (const h of a.hold ?? []) if (!holds.some((x) => x.week === h.week && x.kind === h.kind)) holds.push(h);
  return {
    profile: { ...profile, ...(patch.profile ?? {}) },
    adjustments: {
      forceDeload: union(adj.forceDeload, a.forceDeload),
      creditDeload: union(adj.creditDeload, a.creditDeload),
      hold: holds,
    },
  };
}

/** Session ids that are key and paced: the ones worth fetching laps for. */
export function scoreableSessions(plan: Plan, today: string, days = 28): Session[] {
  return allSessions(plan).filter((s) =>
    (s.kind === "threshold" || s.kind === "compromised") && s.date <= today && daysBetween(s.date, today) <= days);
}

export { STATION_BY_ID };
