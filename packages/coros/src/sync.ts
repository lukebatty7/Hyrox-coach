import { addDays, toCorosDate, type Session } from "@hyrox-coach/engine";
import { scheduledWorkoutArgs } from "./mapper.js";
import {
  extractText, parseFitness, parseRecovery, parseSportRecords, parseTrainingLoad,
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
  fetchedAt: string;
}

export async function syncFromCoros(gw: CorosGateway, today: string, days = 28): Promise<CorosSnapshot> {
  const [fitness, load, recovery, records] = await Promise.all([
    gw.call("queryFitnessAssessmentOverview", {}),
    gw.call("queryTrainingLoadAssessment", { days }),
    gw.call("queryRecoveryStatus", {}),
    gw.call("querySportRecords", { startDate: toCorosDate(addDays(today, -days)), endDate: toCorosDate(today), limit: 60 }),
  ]);
  return {
    fitness: parseFitness(fitness),
    load: parseTrainingLoad(load),
    recovery: parseRecovery(recovery),
    activities: parseSportRecords(records),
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
