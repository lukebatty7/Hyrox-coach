import {
  addDays, daysBetween, dowOf, fmtPace, fmtRange, toCorosDate,
  type Block, type PhaseId, type Plan, type Session, type Step,
} from "@hyrox-coach/engine";

/**
 * Shapes accepted by the COROS MCP workout tools
 * (createScheduledWorkout / createSingleWorkout / createTrainingPlan).
 * Field rules are documented in docs/COROS.md.
 */
export interface CorosSection {
  sectionType: 1 | 2 | 3 | 4;
  targetType: 1 | 2 | 3 | 4;
  targetValue?: number;
  intensityType?: 1 | 2 | 3 | 4;
  sectionIntensity?: number;
  intensityPercentStart?: number;
  intensityPercentEnd?: number;
  intensityValueStart?: number;
  intensityValueEnd?: number;
}
export interface CorosGroup {
  intervalGroup: true;
  repeats: number;
  sets: CorosSection[];
}
export type CorosEntry = CorosSection | CorosGroup;

export interface CorosCourse {
  sportType: 1 | 4;
  courseName: string;
  courseDescription: string;
  sections: CorosEntry[];
  dayNo?: number;
}

export class NotPushableError extends Error {}

const isGroup = (e: CorosEntry): e is CorosGroup => (e as CorosGroup).intervalGroup === true;

function stepToSection(s: Step, inGroup: boolean): CorosSection {
  const free = (): CorosSection => ({
    // Station: open-ended step, athlete presses lap when the station is done.
    // Broad LTHR band so the watch doesn't nag mid-station.
    sectionType: 2, targetType: 4, intensityType: 1, intensityPercentStart: 70, intensityPercentEnd: 110,
  });
  const byTime = (type: 1 | 3 | 4, zone: number): CorosSection => ({
    sectionType: inGroup && type !== 3 ? 3 : type,
    targetType: 2, targetValue: Math.round(s.durationSec!), intensityType: 1, sectionIntensity: zone,
  });
  switch (s.kind) {
    case "warmup": return byTime(1, s.hrZone ?? 2);
    case "cooldown": return byTime(4, s.hrZone ?? 1);
    case "recover": return byTime(3, s.hrZone ?? 1);
    case "station": return free();
    case "run": {
      const target = s.distanceM
        ? { targetType: 1 as const, targetValue: Math.round(s.distanceM) }
        : { targetType: 2 as const, targetValue: Math.round(s.durationSec!) };
      const intensity = s.pace
        ? { intensityType: 2 as const, intensityValueStart: clampPace(s.pace.min), intensityValueEnd: clampPace(s.pace.max) }
        : { intensityType: 1 as const, sectionIntensity: s.hrZone ?? 2 };
      return { sectionType: 2, ...target, ...intensity };
    }
    default:
      throw new NotPushableError(`"${s.label}" (${s.kind}) can't be sent as a COROS run workout`);
  }
}

const clampPace = (sec: number) => Math.min(1499, Math.max(120, Math.round(sec)));

function blockToEntries(b: Block): CorosEntry[] {
  if (b.repeats <= 1) return b.steps.map((s) => stepToSection(s, false));
  if (b.repeats > 20) throw new NotPushableError("COROS interval groups allow at most 20 repeats");
  return [{ intervalGroup: true, repeats: b.repeats, sets: b.steps.map((s) => stepToSection(s, true)) }];
}

/** Plain-language description shown on the watch/app. */
export function describeForWatch(s: Session): string {
  const lines: string[] = [s.purpose];
  for (const b of s.blocks) {
    if (b.rotation?.length) {
      lines.push("Stations (press lap when each is done):");
      b.rotation.slice(0, b.repeats).forEach((d, i) => lines.push(`${i + 1}. ${d.label}`));
    }
  }
  const paces = new Set<string>();
  for (const b of s.blocks) for (const st of b.steps) if (st.kind === "run" && st.pace) paces.add(`${st.label.replace(/ @.*/, "")} @ ${fmtRange(st.pace)}`);
  if (paces.size) lines.push(`Targets: ${[...paces].slice(0, 3).join("; ")}.`);
  lines.push(`Effort: ${s.rpe}.`);
  return lines.join("\n").slice(0, 780);
}

export function isPushable(s: Session): boolean {
  return s.watch === "coros-run";
}

export function sessionToCourse(s: Session): CorosCourse {
  if (!isPushable(s)) throw new NotPushableError(`${s.title} is a ${s.kind} session: COROS MCP only accepts run, bike and trail workouts`);
  return {
    sportType: 1,
    courseName: s.title.slice(0, 100),
    courseDescription: describeForWatch(s),
    sections: s.blocks.flatMap(blockToEntries),
  };
}

/** Arguments for mcp__COROS__createScheduledWorkout */
export function scheduledWorkoutArgs(s: Session): { date: string; course: CorosCourse } {
  return { date: toCorosDate(s.date), course: sessionToCourse(s) };
}

/* ---------------------------------------------------------- validator ---- */
/** Mirrors the COROS MCP schema rules so bad payloads fail in CI, not on the watch. */
export function validateCourse(c: CorosCourse): string[] {
  const errs: string[] = [];
  if (!c.courseName?.trim()) errs.push("courseName required");
  if (c.courseName.length > 100) errs.push("courseName > 100 chars");
  if (!c.courseDescription?.trim()) errs.push("courseDescription required");
  if (c.sportType !== 4 && !c.sections.length) errs.push("sections required");
  const checkSection = (s: CorosSection, where: string, inGroup: boolean) => {
    if (inGroup && ![2, 3].includes(s.sectionType)) errs.push(`${where}: only sectionType 2/3 allowed in groups`);
    if (![1, 2, 4].includes(s.targetType)) errs.push(`${where}: running allows targetType 1/2/4`);
    if (s.targetType === 4 && s.targetValue) errs.push(`${where}: free mode must omit targetValue`);
    if (s.targetType !== 4 && !(s.targetValue && s.targetValue > 0)) errs.push(`${where}: positive targetValue required`);
    const formats = [
      s.sectionIntensity !== undefined,
      s.intensityPercentStart !== undefined || s.intensityPercentEnd !== undefined,
      s.intensityValueStart !== undefined || s.intensityValueEnd !== undefined,
    ].filter(Boolean).length;
    if (s.intensityType === undefined && formats) errs.push(`${where}: intensity fields need intensityType`);
    if (s.intensityType !== undefined && formats !== 1) errs.push(`${where}: exactly one intensity format`);
    if (s.intensityType !== undefined && ![1, 2, 4].includes(s.intensityType)) errs.push(`${where}: running allows intensityType 1/2/4`);
    if (s.intensityType === 2 && s.intensityValueStart !== undefined) {
      for (const v of [s.intensityValueStart, s.intensityValueEnd!]) if (v < 120 || v > 1499) errs.push(`${where}: pace out of range`);
    }
    if (s.intensityType === 1 && s.intensityPercentStart !== undefined) {
      const a = s.intensityPercentStart, b = s.intensityPercentEnd!;
      if (!(a >= 20 && a < b && b <= 120)) errs.push(`${where}: LTHR % must satisfy 20 ≤ start < end ≤ 120`);
    }
    if (s.sectionIntensity !== undefined && (s.sectionIntensity < 1 || s.sectionIntensity > 6)) errs.push(`${where}: zone 1–6`);
  };
  c.sections.forEach((e, i) => {
    if (isGroup(e)) {
      if (e.repeats < 1 || e.repeats > 20) errs.push(`group ${i}: repeats 1–20`);
      if (!e.sets.length) errs.push(`group ${i}: empty sets`);
      e.sets.forEach((s, j) => checkSection(s, `group ${i} set ${j}`, true));
    } else checkSection(e, `section ${i}`, false);
  });
  return errs;
}

/* ------------------------------------------------------ training plan ---- */
const PHASE_TYPE: Record<PhaseId, number> = { base: 2, build: 3, specific: 4, taper: 5 };

/**
 * Arguments for mcp__COROS__createTrainingPlan covering up to 16 weeks from
 * `startDate` (must be within today…today+14 for COROS). Non-run sessions
 * are left off; COROS treats empty days as rest.
 */
export function trainingPlanArgs(plan: Plan, startDate: string, maxWeeks = 16) {
  const firstMonday = addDays(startDate, -dowOf(startDate));
  const weeks = plan.weeks.filter((w) => w.startDate >= firstMonday).slice(0, Math.min(16, maxWeeks));
  if (weeks.length < 4) throw new Error("COROS plans need at least 4 weeks");
  const courseList = weeks
    .flatMap((w) => w.sessions)
    .filter((s) => s.date >= startDate && isPushable(s))
    .map((s) => ({ ...sessionToCourse(s), dayNo: daysBetween(startDate, s.date) }));

  const periodization: { phaseType: number; startDate: number; endDate: number; durationWeeks: number }[] = [];
  for (const w of weeks) {
    const last = periodization.at(-1);
    const end = Number(toCorosDate(addDays(w.startDate, 6)));
    if (last && last.phaseType === PHASE_TYPE[w.phase]) { last.endDate = end; last.durationWeeks++; }
    else periodization.push({ phaseType: PHASE_TYPE[w.phase], startDate: Number(toCorosDate(w.startDate)), endDate: end, durationWeeks: 1 });
  }
  periodization[0].startDate = Number(toCorosDate(startDate));

  const p = plan.profile;
  return {
    planInfo: {
      planName: `Hyrox: ${p.raceName ?? "race"} (${weeks.length} wks)`.slice(0, 90),
      planOverview: `Runs from your Hyrox Coach plan. Threshold ${fmtPace(plan.zones.thresholdSec)}/km, race pace ${fmtRange(plan.zones.race)}. Strength and station-only days stay in the app.`,
      planStartDate: Number(toCorosDate(startDate)),
      totalWeeks: weeks.length,
    },
    phaseInfo: { planRationale: "Base → build → race-specific → taper, after published Elite 15 training weeks.", periodization },
    courseList,
  };
}
