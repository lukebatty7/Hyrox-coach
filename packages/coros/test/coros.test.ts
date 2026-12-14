import { describe, expect, it } from "vitest";
import { allSessions, generatePlan } from "@hyrox-coach/engine";
import {
  NotPushableError, parseFitness, parseRecovery, parseSportRecords, parseTrainingLoad, pushSessions,
  scheduledWorkoutArgs, sessionToCourse, trainingPlanArgs, validateCourse, weeklyRunKm, extractText,
  type CorosGateway,
} from "../src/index.js";
import { luke } from "../../engine/test/fixtures.js";
import * as fx from "./fixtures/responses.js";

describe("parsers", () => {
  it("reads the fitness overview", () => {
    const f = parseFitness(fx.fitness);
    expect(f).toMatchObject({ vo2max: 49, runningLevel: 84, thresholdPaceSec: 274 });
    expect(f.predictions).toEqual({ fiveK: 1313, tenK: 2725, half: 6099, marathon: 12847 });
  });
  it("reads training load, oldest first", () => {
    const l = parseTrainingLoad(fx.load);
    expect(l.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-13", "2026-12-14"]);
    expect(l.at(-1)).toMatchObject({ comment: "Resuming", shortTerm: 31, longTerm: 50, ratio: 0.62 });
  });
  it("reads recovery", () => {
    expect(parseRecovery(fx.recovery)).toEqual({ pct: 100, level: "Fresh", fullRecoveryHours: 0 });
  });
  it("reads sport records including the odd line breaks", () => {
    const r = parseSportRecords(fx.records);
    expect(r).toHaveLength(4);
    expect(r[0]).toMatchObject({ date: "2026-12-13", sportType: 100, distanceKm: 4.89, avgPaceSec: 400, avgHr: 152, durationSec: 1957 });
    expect(r[1]).toMatchObject({ sportType: 400, avgHr: 157, distanceKm: undefined });
    expect(weeklyRunKm(r)).toBeCloseTo(3.7, 1);
  });
  it("unwraps MCP results and JSON strings", () => {
    expect(extractText({ content: [{ type: "text", text: "hi" }] })).toBe("hi");
    expect(extractText(JSON.stringify("a\nb"))).toBe("a\nb");
  });
});

describe("mapper", () => {
  const plan = generatePlan(luke);
  const sessions = allSessions(plan);

  it("produces schema-valid COROS courses for every run-based session", () => {
    const pushable = sessions.filter((s) => s.watch === "coros-run");
    expect(pushable.length).toBeGreaterThan(50);
    for (const s of pushable) {
      const errs = validateCourse(sessionToCourse(s));
      expect(errs, `${s.id} ${s.title}`).toEqual([]);
    }
  });

  it("maps compromised rounds to an interval group with open (lap-button) station steps", () => {
    const s = sessions.find((x) => x.title.startsWith("Compromised"))!;
    const { date, course } = scheduledWorkoutArgs(s);
    expect(date).toMatch(/^\d{8}$/);
    const group = course.sections.find((e) => "intervalGroup" in e) as { repeats: number; sets: { targetType: number }[] };
    expect(group.sets.map((x) => x.targetType)).toEqual([1, 4]);
    expect(course.courseDescription).toMatch(/1\. /);
  });

  it("refuses strength sessions (COROS MCP is run/bike/trail only)", () => {
    const s = sessions.find((x) => x.kind === "strengthA")!;
    expect(() => sessionToCourse(s)).toThrow(NotPushableError);
  });

  it("builds a ≤16-week COROS training plan with aligned phases", () => {
    const args = trainingPlanArgs(plan, "2026-12-14");
    expect(args.planInfo.totalWeeks).toBe(16);
    const weeks = args.phaseInfo.periodization.reduce((a, p) => a + p.durationWeeks, 0);
    expect(weeks).toBe(16);
    expect(args.courseList.every((c) => validateCourse(c).length === 0)).toBe(true);
    expect(Math.max(...args.courseList.map((c) => c.dayNo))).toBeLessThan(16 * 7);
  });
});

describe("pushSessions", () => {
  it("skips already-pushed sessions and sends the rest", async () => {
    const plan = generatePlan(luke);
    const week = plan.weeks[0].sessions.filter((s) => s.watch === "coros-run");
    const calls: string[] = [];
    const gw: CorosGateway = { async call(tool) { calls.push(tool); return "No training schedule found."; } };
    const res = await pushSessions(gw, week, new Set([week[0].id]));
    expect(res[0].status).toBe("skipped");
    expect(res.slice(1).every((r) => r.status === "sent")).toBe(true);
    expect(calls.filter((c) => c === "createScheduledWorkout")).toHaveLength(week.length - 1);
  });
});

import { parseHrv, parseLaps, parseRestingHr, scoreRecent } from "../src/index.js";
import { expandSteps, recoverySignals } from "@hyrox-coach/engine";
import * as v2 from "./fixtures/v02.js";

describe("v0.2 parsers", () => {
  it("reads workout laps in metres from COROS JSON (string, object or MCP result)", () => {
    const l = parseLaps(v2.laps);
    expect(l).toHaveLength(5);
    expect(l[2]).toEqual({ distanceM: 834.8, durationSec: 210.82, avgHr: 162 });
    expect(parseLaps(JSON.parse(v2.laps))).toHaveLength(5);
    expect(parseLaps({ content: [{ type: "text", text: v2.laps }] })).toHaveLength(5);
    expect(parseLaps("No laps")).toEqual([]);
  });
  it("reads the HRV assessment and ignores the raw series", () => {
    const h = parseHrv(v2.hrv);
    expect(h.map((d) => d.date)).toEqual(["2026-12-10", "2026-12-12", "2026-12-13"]);
    expect(h.at(-1)).toEqual({ date: "2026-12-13", avg: 66, low: 60, high: 80, baseline: 70 });
  });
  it("reads resting HR and spots an uptick", () => {
    const r = parseRestingHr(v2.rhr);
    expect(r).toHaveLength(6);
    expect(recoverySignals([], r, []).rhrDelta).toBe(2.7); // last 3 avg 52.7 vs median 50
  });
});

describe("scoreRecent", () => {
  it("fetches laps for matched key runs once, then scores them", async () => {
    const plan = generatePlan(luke);
    const thr = plan.weeks[0].sessions.find((s) => s.kind === "threshold")!;
    const laps = expandSteps(thr).map(({ step }) => step.distanceM
      ? { distance: step.distanceM * 100, time: step.distanceM / 1000 * 268, avgHr: 165 }
      : { distance: (step.durationSec ?? 60) / 380 * 100000, time: step.durationSec ?? 60, avgHr: 140 });
    let calls = 0;
    const gw: CorosGateway = { async call(tool) { calls++; expect(tool).toBe("queryActivityLapData"); return { lapGroups: [{ type: 2, laps }] }; } };
    const acts = [{ date: thr.date, sportType: 100, sportName: "Outdoor Run", labelId: "L1" }];
    const cache = new Map();
    const s1 = await scoreRecent(gw, plan, acts, thr.date, cache);
    const s2 = await scoreRecent(gw, plan, acts, thr.date, cache);
    expect(calls).toBe(1);
    expect(s1[0].decision).toBe("progress");
    expect(s2).toHaveLength(1);
  });
});
