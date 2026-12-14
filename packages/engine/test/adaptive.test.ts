import { describe, expect, it } from "vitest";
import {
  addDays, allSessions, applyPatch, estimateFinish, expandSteps, generatePlan, paceInsight, paceZones, review,
  scoreWorkout, stationProfile, deloadSchedule,
  type LapLite, type Session, type Step, type WorkoutScore, type HrvDay,
} from "../src/index.js";
import { luke } from "./fixtures.js";

const plan = generatePlan(luke);
const sessions = allSessions(plan);
const find = (pred: (s: Session) => boolean) => sessions.find(pred)!;

/** Fake the laps COROS records for a structured workout: one lap per step. */
function lapsFor(s: Session, runPace: (step: Step, round: number) => number, stationSec = 150, distScale = 1): LapLite[] {
  return expandSteps(s).map(({ step, round }) => {
    if (step.kind === "station") return { distanceM: 20, durationSec: stationSec, avgHr: 170 };
    if (step.distanceM) {
      const pace = runPace(step, round);
      return { distanceM: step.distanceM * distScale, durationSec: (step.distanceM / 1000) * pace, avgHr: 165 };
    }
    const sec = step.durationSec ?? 60;
    const pace = step.pace ? runPace(step, round) : 380;
    return { distanceM: (sec / pace) * 1000, durationSec: sec, avgHr: 140 };
  });
}

describe("scoreWorkout", () => {
  const thr = find((s) => s.kind === "threshold" && s.phase === "base" && !s.title.includes("× 4"));

  it("scores a clean, slightly fast threshold session", () => {
    const sc = scoreWorkout(thr, lapsFor(thr, () => 265));
    expect(sc.aligned).toBe(true);
    expect(sc.reps.length).toBe(sc.plannedReps);
    expect(sc.successRate).toBe(1);
    expect(sc.decision).toBe("progress");
    expect(sc.ratio!).toBeLessThan(0.98);
    expect(sc.weight).toBe(1);
  });

  it("survives a missing lap", () => {
    const laps = lapsFor(thr, () => 275);
    laps.splice(2, 1); // lost a recovery lap
    const sc = scoreWorkout(thr, laps);
    expect(sc.aligned).toBe(true);
    expect(sc.reps.length).toBeGreaterThanOrEqual(sc.plannedReps - 1);
  });

  it("flags indoor distance mismatch and down-weights it (the 835 m '800' problem)", () => {
    const sc = scoreWorkout(thr, lapsFor(thr, () => 275, 150, 1.044), { indoor: true });
    expect(sc.distanceMismatch).toBe(true);
    expect(sc.weight).toBe(0.25);
  });

  it("repeats a session where reps fell off", () => {
    const sc = scoreWorkout(thr, lapsFor(thr, (_, r) => (r >= 2 ? 300 : 272)));
    expect(sc.decision).not.toBe("progress");
  });

  it("measures station times and the run after each station", () => {
    const comp = find((s) => s.title.startsWith("Compromised"));
    const sc = scoreWorkout(comp, lapsFor(comp, (_, r) => 295 + r * 10, 120));
    expect(sc.stations.length).toBe(comp.blocks[1].repeats);
    expect(sc.compromise.length).toBe(comp.blocks[1].repeats - 1);
    expect(sc.compromise.every((c) => Math.round(c.deltaSec) === 10)).toBe(true);
    expect(sc.weight).toBe(0.5);
  });
});

const fakeScore = (date: string, ratio: number, extra: Partial<WorkoutScore> = {}): WorkoutScore => ({
  sessionId: `x-${date}`, date, kind: "threshold", indoor: false, distanceMismatch: false, weight: 1, reps: [],
  plannedReps: 5, successRate: 1, onTargetRate: 1, ratio, stations: [], compromise: [], aligned: true, raceEffort: false, decision: "progress", ...extra,
});

describe("paceInsight", () => {
  it("waits for enough evidence", () => {
    expect(paceInsight([fakeScore("2026-12-15", 0.95), fakeScore("2026-12-22", 0.95)], luke, "2026-12-30").status).toBe("learning");
  });
  it("suggests a faster threshold when consistently ahead, capped at 6 s/km", () => {
    const pi = paceInsight(["2026-12-15", "2026-12-22", "2026-12-29"].map((d) => fakeScore(d, 0.95)), luke, "2026-12-30");
    expect(pi.status).toBe("ahead");
    expect(pi.suggestedThresholdSec).toBe(274 - 6);
  });
  it("suggests easing off when consistently behind", () => {
    const pi = paceInsight(["2026-12-15", "2026-12-22", "2026-12-29"].map((d) => fakeScore(d, 1.03)), luke, "2026-12-30");
    expect(pi.status).toBe("behind");
    expect(pi.suggestedThresholdSec).toBeGreaterThan(274);
  });
  it("ignores indoor-only evidence until there's enough of it", () => {
    const pi = paceInsight(["2026-12-15", "2026-12-22", "2026-12-29"].map((d) => fakeScore(d, 0.95, { indoor: true, weight: 0.25 })), luke, "2026-12-30");
    expect(pi.status).toBe("learning");
  });
  it("resets the evidence once paces change, so it never double-applies", () => {
    const scores = ["2026-12-15", "2026-12-22", "2026-12-29"].map((d) => fakeScore(d, 0.95));
    expect(paceInsight(scores, { ...luke, thresholdPaceSec: 268, pacesSetOn: "2026-12-30" }, "2027-01-02").status).toBe("learning");
  });
  it("ignores race-pace runs inside Hyrox sessions", () => {
    const pi = paceInsight(["2026-12-15", "2026-12-22", "2026-12-29"].map((d) => fakeScore(d, 1.05, { kind: "compromised", weight: 0.5 })), luke, "2026-12-30");
    expect(pi.status).toBe("learning");
  });
  it("holds steady inside the band", () => {
    expect(paceInsight(["2026-12-15", "2026-12-22", "2026-12-29"].map((d) => fakeScore(d, 1.0)), luke, "2026-12-30").status).toBe("on-point");
  });
});

describe("deloadSchedule", () => {
  it("defaults to every 4th week and reacts to forced / credited weeks", () => {
    const taper = plan.phases.find((p) => p.id === "taper")!.startWeek;
    const def = [...deloadSchedule(19, taper)].map((w) => w + 1);
    expect(def).toEqual([4, 8, 12, 16]);
    expect([...deloadSchedule(19, taper, { forceDeload: [3] })].map((w) => w + 1)).toEqual([3, 7, 11, 15]);
    expect([...deloadSchedule(19, taper, { creditDeload: [3] })].map((w) => w + 1)).toEqual([7, 11, 15]);
  });
});

describe("review → suggestions → apply", () => {
  const hrvLow = (from: string): HrvDay[] => [0, 1, 2, 3, 4].map((i) => ({ date: addDays(from, i), avg: 55, low: 60, high: 80, baseline: 70 }));

  it("pulls a deload forward on low HRV, and the rhythm restarts from it", () => {
    const today = "2026-12-25"; // week 2
    const r = review({ plan, today, scores: [], done: new Set(), hrv: hrvLow("2026-12-21") });
    const s = r.suggestions.find((x) => x.kind === "deload-forward")!;
    expect(s.id).toBe("deload-forward:w3");
    const next = applyPatch(luke, {}, s.patch);
    const p2 = generatePlan(next.profile, next.adjustments);
    expect(p2.weeks.filter((w) => w.deload).map((w) => w.index)).toEqual([3, 7, 11, 15]);
  });

  it("credits a missed week so you don't deload twice in a row", () => {
    const today = "2027-01-01"; // Friday of week 3, week 4 is a planned deload
    const r = review({ plan, today, scores: [], done: new Set() });
    const s = r.suggestions.find((x) => x.kind === "deload-credit")!;
    expect(s).toBeDefined();
    const next = applyPatch(luke, {}, s.patch);
    expect(generatePlan(next.profile, next.adjustments).weeks[3].deload).toBe(false);
  });

  it("holds progression after a key session that didn't land", () => {
    const w6 = plan.weeks[5];
    const thr = w6.sessions.find((s) => s.kind === "threshold")!;
    const comp = w6.sessions.find((s) => s.kind === "compromised")!;
    const bad = scoreWorkout(thr, lapsFor(thr, (_, r) => (r >= 1 ? 305 : 280)));
    const good = scoreWorkout(comp, lapsFor(comp, () => 295));
    const today = addDays(w6.startDate, 5);
    const r = review({ plan, today, scores: [bad, good], done: new Set([thr.id, comp.id]) });
    const s = r.suggestions.find((x) => x.kind === "hold")!;
    expect(s.id).toBe("hold:threshold:w7");
    const next = applyPatch(luke, {}, s.patch);
    const p2 = generatePlan(next.profile, next.adjustments);
    expect(p2.weeks[6].sessions.find((x) => x.kind === "threshold")!.title).toBe(thr.title);
    expect(p2.weeks[6].sessions.find((x) => x.kind === "compromised")!.title).toBe(plan.weeks[6].sessions.find((x) => x.kind === "compromised")!.title);
  });

  it("re-rates stations from measured splits and feeds the estimate", () => {
    const comps = sessions.filter((s) => s.kind === "compromised" && s.phase === "build" && !s.title.includes("technique")).slice(0, 3);
    const scores = comps.map((c) => scoreWorkout(c, lapsFor(c, (_, r) => 295 + r * 15, 200)));
    const today = addDays(comps[2].date, 1);
    const prof = stationProfile(scores, luke, today);
    expect(prof.some((s) => s.compromiseSec === 15)).toBe(true);
    expect(scores.every((s) => s.raceEffort)).toBe(true);
    // base-phase circuits are controlled effort: no station ratings from them
    const base = sessions.filter((s) => s.kind === "compromised" && s.phase === "base" && s.key).slice(0, 3);
    const baseScores = base.map((c) => scoreWorkout(c, lapsFor(c, () => 330, 400)));
    expect(stationProfile(baseScores, luke, addDays(base[2].date, 1)).every((s) => s.rating === undefined)).toBe(true);
    const r = review({ plan, today, scores, done: new Set(comps.map((c) => c.id)) });
    const s = r.suggestions.find((x) => x.kind === "stations")!;
    expect(s.evidence.length).toBeGreaterThan(0);
    const next = applyPatch(luke, {}, s.patch);
    const est = estimateFinish({ ...next.profile, compromiseSec: { ski: 10, sledPush: 12, sledPull: 15, bbj: 20 } }, paceZones(274));
    expect(est.runSec).toBe(Math.round((293 + 304) / 2) * 8 + 57);
  });
});
