import {
  addDays, matchActivities, scoreWorkout, scoreableSessions, toCorosDate,
  type HrvDay, type LapLite, type Plan, type RhrDay, type Session, type WorkoutScore,
} from "@hyrox-coach/engine";
import { scheduledWorkoutArgs } from "./mapper.js";
import {
  extractText, parseFitness, parseHrv, parseLaps, parseRecovery, parseRestingHr, parseSportRecords, parseTrainingLoad,
  type CorosActivity, type FitnessOverview, type LoadDay, type Recovery,
} from "./parsers.js";

/**
 * Anything that can call a COROS MCP tool and hand back its result:
 * the HTTP MCP client in ./client.ts, Claude's connector from inside an
 * artifact (claude.use("mcp")), or a test double.
 */
export interface CorosGateway {
  call(tool: string, args: Record<string, unknown>): Promise<unknown>;
}

export interface CorosSnapshot {
  fitness: FitnessOverview;
  load: LoadDay[];
  recovery: Recovery;
  activities: CorosActivity[];
  hrv: HrvDay[];
  rhr: RhrDay[];
  fetchedAt: string;
}

export async function syncFromCoros(gw: CorosGateway, today: string, days = 28): Promise<CorosSnapshot> {
  const [fitness, load, recovery, records, hrv, rhr] = await Promise.all([
    gw.call("queryFitnessAssessmentOverview", {}),
    gw.call("queryTrainingLoadAssessment", { days }),
    gw.call("queryRecoveryStatus", {}),
    gw.call("querySportRecords", { startDate: toCorosDate(addDays(today, -days)), endDate: toCorosDate(today), limit: 60 }),
    gw.call("querySleepHrv", { days: 7 }),
    gw.call("queryRestingHeartRate", { days: 28 }),
  ]);
  return {
    fitness: parseFitness(fitness),
    load: parseTrainingLoad(load),
    recovery: parseRecovery(recovery),
    activities: parseSportRecords(records),
    hrv: parseHrv(hrv),
    rhr: parseRestingHr(rhr),
    fetchedAt: new Date().toISOString(),
  };
}

export interface PushResult { sessionId: string; status: "sent" | "skipped" | "failed"; message: string }

/**
 * Put sessions on the COROS calendar (they sync to the watch on next app sync).
 * COROS MCP cannot delete or move scheduled workouts, so we skip any session
 * already pushed (tracked by the caller) or already on that day by name.
 */
export async function pushSessions(
  gw: CorosGateway, sessions: Session[], alreadyPushed: Set<string>,
): Promise<PushResult[]> {
  const results: PushResult[] = [];
  for (const s of sessions) {
    if (alreadyPushed.has(s.id)) { results.push({ sessionId: s.id, status: "skipped", message: "Already sent" }); continue; }
    try {
      const existing = extractText(await gw.call("queryTrainingSchedule", { startDate: toCorosDate(s.date), endDate: toCorosDate(s.date) }));
      if (existing.includes(s.title)) { results.push({ sessionId: s.id, status: "skipped", message: "Already on COROS calendar" }); continue; }
      await gw.call("createScheduledWorkout", scheduledWorkoutArgs(s));
      results.push({ sessionId: s.id, status: "sent", message: `Scheduled ${s.date}` });
    } catch (e) {
      results.push({ sessionId: s.id, status: "failed", message: e instanceof Error ? e.message : String(e) });
    }
  }
  return results;
}

/**
 * Fetch laps for key sessions matched to COROS activities and score them.
 * `cache` (labelId → laps) avoids refetching: activities don't change.
 */
export async function scoreRecent(
  gw: CorosGateway, plan: Plan, activities: CorosActivity[], today: string,
  cache: Map<string, LapLite[]> = new Map(), days = 28,
): Promise<WorkoutScore[]> {
  const matched = matchActivities(plan, activities);
  const out: WorkoutScore[] = [];
  for (const s of scoreableSessions(plan, today, days)) {
    const a = matched.get(s.id) as CorosActivity | undefined;
    if (!a?.labelId || a.sportType < 100 || a.sportType > 103) continue;
    let laps = cache.get(a.labelId);
    if (!laps) {
      laps = parseLaps(await gw.call("queryActivityLapData", { labelId: a.labelId, sportType: a.sportType }));
      cache.set(a.labelId, laps);
    }
    if (!laps.length) continue;
    const sc = scoreWorkout(s, laps, { indoor: a.sportType === 101 });
    if (sc.aligned) out.push(sc);
  }
  return out;
}
