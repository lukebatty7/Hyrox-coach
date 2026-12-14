import { describe, expect, it } from "vitest";
import {
  allSessions, daysBetween, estimateFinish, fmtPace, generatePlan, matchActivities, paceZones, phaseSpans,
  readiness, weaknessRotation, dose,
} from "../src/index.js";
import { luke } from "./fixtures.js";

describe("zones", () => {
  it("anchors to threshold pace", () => {
    const z = paceZones(274);
    expect(fmtPace(z.threshold.min)).toBe("4:30");
    expect(fmtPace(z.threshold.max)).toBe("4:38");
    expect(z.race.min).toBeGreaterThan(z.tempo.max);
    expect(z.easy.min).toBeGreaterThan(z.steady.max);
  });
});

describe("phases", () => {
  it.each([4, 6, 10, 19, 24])("covers %i weeks contiguously", (n) => {
    const spans = phaseSpans(n);
    expect(spans[0].startWeek).toBe(0);
    expect(spans.at(-1)!.endWeek).toBe(n - 1);
    for (let i = 1; i < spans.length; i++) expect(spans[i].startWeek).toBe(spans[i - 1].endWeek + 1);
    expect(spans.at(-1)!.id).toBe("taper");
  });
});

describe("generatePlan (Luke → London Olympia)", () => {
  const plan = generatePlan(luke);
  const sessions = allSessions(plan);

  it("runs from start to race week", () => {
    expect(plan.weeks.length).toBe(19);
    expect(sessions[0].date >= luke.startDate).toBe(true);
    const race = sessions.find((s) => s.kind === "race")!;
    expect(race.date).toBe("2027-04-24");
    expect(sessions.every((s) => s.date <= luke.raceDate)).toBe(true);
  });

  it("never puts the two key sessions on consecutive days (outside race week)", () => {
    for (const w of plan.weeks.slice(0, -1)) {
      const keys = w.sessions.filter((s) => s.key).map((s) => s.dow);
      for (let i = 1; i < keys.length; i++) expect(keys[i] - keys[i - 1]).toBeGreaterThan(1);
    }
  });

  it("has one session per day and respects days per week", () => {
    for (const w of plan.weeks.slice(0, -1)) {
      const dows = w.sessions.map((s) => s.dow);
      expect(new Set(dows).size).toBe(dows.length);
      expect(dows.length).toBeLessThanOrEqual(luke.daysPerWeek);
    }
  });

  it("schedules deloads outside the taper and exactly one full sim in the specific phase", () => {
    const deloads = plan.weeks.filter((w) => w.deload);
    expect(deloads.length).toBeGreaterThanOrEqual(3);
    expect(deloads.every((w) => w.phase !== "taper")).toBe(true);
    const sims = sessions.filter((s) => s.title === "Full Hyrox simulation");
    expect(sims.length).toBe(1);
    expect(sims[0].phase).toBe("specific");
    expect(daysBetween(sims[0].date, luke.raceDate)).toBeGreaterThanOrEqual(14);
  });

  it("tapers volume into the race", () => {
    const peak = Math.max(...plan.weeks.map((w) => w.hours));
    const taper = plan.weeks.filter((w) => w.phase === "taper");
    expect(taper.every((w) => w.hours < peak * 0.85)).toBe(true);
  });

  it("starts gently from ~21 km/week", () => {
    expect(plan.weeks[0].runKm).toBeLessThan(40);
    expect(plan.weeks[0].runKm).toBeGreaterThan(15);
  });

  it("biases station rotation towards weaknesses", () => {
    const r = weaknessRotation(luke);
    const count = (id: string) => r.filter((x) => x === id).length;
    expect(count("wallBalls")).toBe(2);
    expect(count("farmers")).toBe(1);
  });

  it("doses stations in race-legal increments with race weights", () => {
    expect(dose(luke, "sledPush", 0.5).label).toBe("Sled Push 25 m @ 152 kg");
    expect(dose(luke, "wallBalls", 0.3).label).toBe("Wall Balls 30 @ 6 kg");
    expect(dose({ ...luke, equipment: { ...luke.equipment, sled: false } }, "sledPush", 0.5).label).toMatch(/sub/);
  });
});

describe("estimate", () => {
  it("gives a plausible Open finish", () => {
    const e = estimateFinish(luke, paceZones(274));
    expect(e.totalSec / 60).toBeGreaterThan(70);
    expect(e.totalSec / 60).toBeLessThan(95);
    expect(e.stations.length).toBe(8);
  });
});

describe("readiness", () => {
  it("backs off on a spiking load ratio", () => {
    expect(readiness({ loadRatio: 1.6 }).status).toBe("back-off");
    expect(readiness({ loadRatio: 1.35 }).status).toBe("caution");
    expect(readiness({ loadRatio: 0.62 }).status).toBe("go");
    expect(readiness({ recoveryPct: 40 }).status).toBe("caution");
  });
});

describe("matchActivities", () => {
  it("pairs same-day compatible COROS activities", () => {
    const plan = generatePlan(luke);
    const tue = allSessions(plan).find((s) => s.kind === "threshold")!;
    const m = matchActivities(plan, [
      { date: tue.date, sportType: 402 },
      { date: tue.date, sportType: 100, distanceKm: 8 },
    ]);
    expect(m.get(tue.id)?.sportType).toBe(100);
  });
});
