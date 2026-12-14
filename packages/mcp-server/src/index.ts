#!/usr/bin/env node
/**
 * hyrox-coach MCP server (stdio).
 *
 * Pair it with the COROS connector in Claude and Claude becomes the coach:
 *   COROS.queryFitnessAssessmentOverview → update_fitness → get_week →
 *   coros_workout_payload → COROS.createScheduledWorkout
 *
 * Optional direct routes (no Claude needed to push):
 *   HYROX_COROS_DIRECT=1          push via COROS MCP over OAuth (packages/coros/client)
 *   INTERVALS_ATHLETE_ID/API_KEY  push via intervals.icu → COROS
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  allSessions, DOW_SHORT, fmtDuration, fmtPace, fmtRange, generatePlan, readiness, shouldRepace, weekForDate,
  type AthleteProfile, type Plan, type Session,
} from "@hyrox-coach/engine";
import { isPushable, pushSessions, scheduledWorkoutArgs, trainingPlanArgs } from "@hyrox-coach/coros";
import { pushToIntervals } from "@hyrox-coach/intervals";

const DIR = join(homedir(), ".hyrox-coach");
const PROFILE = join(DIR, "profile.json");
const PUSHED = join(DIR, "pushed.json");
const today = () => new Date().toISOString().slice(0, 10);

async function loadJson<T>(path: string, fallback: T): Promise<T> {
  try { return JSON.parse(await readFile(path, "utf8")) as T; } catch { return fallback; }
}
async function saveJson(path: string, data: unknown) {
  await mkdir(DIR, { recursive: true });
  await writeFile(path, JSON.stringify(data, null, 2));
}
async function plan(): Promise<Plan> {
  const p = await loadJson<AthleteProfile | null>(PROFILE, null);
  if (!p) throw new Error("No plan yet: call create_plan first.");
  return generatePlan(p);
}
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const json = (o: unknown) => text(JSON.stringify(o, null, 2));

function sessionLine(s: Session) {
  return `${s.id} | ${DOW_SHORT[s.dow]} ${s.date} | ${s.key ? "KEY " : ""}${s.title} | ~${s.estMinutes} min${s.runKm ? `, ${s.runKm} km` : ""} | ${isPushable(s) ? "watch-ready" : "in-app"}`;
}
function sessionDetail(s: Session) {
  const lines = [`${s.title} (${s.date}, week ${s.week}, ${s.phase})`, s.purpose, `Effort: ${s.rpe}`, `Why: ${s.why}`, ""];
  for (const b of s.blocks) {
    lines.push(b.repeats > 1 ? `${b.repeats} ×` : "");
    for (const st of b.steps) lines.push(`  - ${st.label}${st.pace ? ` (${fmtRange(st.pace)})` : ""}`);
    b.rotation?.slice(0, b.repeats).forEach((d, i) => lines.push(`    round ${i + 1}: ${d.label}`));
  }
  return lines.filter((l) => l !== "").join("\n");
}

const server = new McpServer(
  { name: "hyrox-coach", version: "0.1.0" },
  {
    instructions:
      "Hyrox training planner. Typical loop: read the athlete's COROS fitness (COROS connector) → update_fitness → get_week → " +
      "for each watch-ready session call coros_workout_payload and pass the result to the COROS connector's createScheduledWorkout. " +
      "Strength and erg sessions are in-app only (COROS MCP cannot create them). COROS can't delete scheduled workouts, so never send the same session twice.",
  },
);

const station = z.number().int().min(1).max(5);
server.registerTool("create_plan", {
  title: "Create Hyrox plan",
  description: "Generate a periodised Hyrox plan (base → build → specific → taper) from the athlete profile and save it.",
  inputSchema: {
    raceDate: z.string().describe("yyyy-mm-dd"),
    raceName: z.string().optional(),
    division: z.enum(["open", "pro"]).default("open"),
    sex: z.enum(["male", "female"]),
    daysPerWeek: z.union([z.literal(4), z.literal(5), z.literal(6), z.literal(7)]).default(6),
    thresholdPace: z.string().describe("Threshold pace mm:ss per km, e.g. 4:34 (COROS fitness assessment)"),
    weeklyRunKm: z.number().describe("Average run km/week over the last 4 weeks"),
    startDate: z.string().optional().describe("yyyy-mm-dd, default today"),
    longRunDay: z.enum(["sat", "sun"]).default("sun"),
    ratings: z.object({ ski: station, sledPush: station, sledPull: station, bbj: station, row: station, farmers: station, lunges: station, wallBalls: station })
      .partial().optional().describe("Station self-rating 1 (weak) – 5 (strong); default 3"),
    noSled: z.boolean().optional(), noSkiErg: z.boolean().optional(), noRower: z.boolean().optional(),
  },
}, async (a) => {
  const [m, s] = a.thresholdPace.split(":").map(Number);
  const profile: AthleteProfile = {
    raceDate: a.raceDate, raceName: a.raceName, division: a.division, sex: a.sex, daysPerWeek: a.daysPerWeek,
    thresholdPaceSec: m * 60 + s, weeklyRunKm: a.weeklyRunKm, startDate: a.startDate ?? today(),
    longRunDay: a.longRunDay === "sat" ? 5 : 6,
    stationRatings: { ski: 3, sledPush: 3, sledPull: 3, bbj: 3, row: 3, farmers: 3, lunges: 3, wallBalls: 3, ...(a.ratings ?? {}) } as AthleteProfile["stationRatings"],
    equipment: { sled: !a.noSled, skiErg: !a.noSkiErg, rower: !a.noRower, wallBall: true },
  };
  const p = generatePlan(profile);
  await saveJson(PROFILE, profile);
  return text([
    `Plan saved: ${p.weeks.length} weeks to ${profile.raceName ?? "race"} on ${profile.raceDate}.`,
    `Phases: ${p.phases.map((x) => `${x.id} wk ${x.startWeek + 1}–${x.endWeek + 1}`).join(", ")}.`,
    `Paces: threshold ${fmtRange(p.zones.threshold)}, race ${fmtRange(p.zones.race)}, easy ${fmtRange(p.zones.easy)}.`,
    `Planning estimate: ${fmtDuration(p.estimate.totalSec)} (range ${fmtDuration(p.estimate.rangeSec[0])}–${fmtDuration(p.estimate.rangeSec[1])}).`,
  ].join("\n"));
});

server.registerTool("get_week", {
  title: "Get week",
  description: "Sessions for a training week (default: the current week).",
  inputSchema: { week: z.number().int().optional(), date: z.string().optional() },
}, async ({ week, date }) => {
  const p = await plan();
  const w = week ? p.weeks[week - 1] : weekForDate(p, date ?? today());
  if (!w) return text("No plan week for that date.");
  return text([`Week ${w.index} (${w.phase}${w.deload ? ", deload" : ""}): ${w.focus}. ~${w.runKm} km, ${w.hours} h.`, ...w.sessions.map(sessionLine)].join("\n"));
});

server.registerTool("get_session", {
  title: "Get session",
  description: "Full structure of one session by id (from get_week).",
  inputSchema: { id: z.string() },
}, async ({ id }) => {
  const s = allSessions(await plan()).find((x) => x.id === id);
  return text(s ? sessionDetail(s) : `No session ${id}`);
});

server.registerTool("coros_workout_payload", {
  title: "COROS workout payload",
  description: "Arguments to pass unchanged to the COROS connector's createScheduledWorkout for a watch-ready session.",
  inputSchema: { id: z.string() },
}, async ({ id }) => {
  const s = allSessions(await plan()).find((x) => x.id === id);
  if (!s) return text(`No session ${id}`);
  if (!isPushable(s)) return text(`${s.title} is ${s.kind}: COROS MCP can't create it. Log it with Strength mode on the watch.`);
  const pushed = new Set(await loadJson<string[]>(PUSHED, []));
  if (pushed.has(id)) return text(`${id} was already sent to COROS. COROS can't delete workouts, so don't send it again.`);
  return json(scheduledWorkoutArgs(s));
});

server.registerTool("mark_pushed", {
  title: "Mark sent to COROS",
  description: "Record that sessions were sent to COROS (call after createScheduledWorkout succeeds) so they're never duplicated.",
  inputSchema: { ids: z.array(z.string()) },
}, async ({ ids }) => {
  const pushed = new Set(await loadJson<string[]>(PUSHED, []));
  ids.forEach((i) => pushed.add(i));
  await saveJson(PUSHED, [...pushed]);
  return text(`Recorded ${ids.length} session(s).`);
});

server.registerTool("coros_plan_payload", {
  title: "COROS training-plan payload",
  description: "Arguments for the COROS connector's createTrainingPlan (≤16 weeks of run sessions from startDate, which must be within 14 days).",
  inputSchema: { startDate: z.string().optional(), weeks: z.number().int().min(4).max(16).optional() },
}, async ({ startDate, weeks }) => json(trainingPlanArgs(await plan(), startDate ?? today(), weeks ?? 16)));

server.registerTool("update_fitness", {
  title: "Update fitness",
  description: "Re-pace the plan from fresh COROS numbers (threshold pace, weekly km).",
  inputSchema: { thresholdPace: z.string().optional(), weeklyRunKm: z.number().optional() },
}, async ({ thresholdPace, weeklyRunKm }) => {
  const p = await loadJson<AthleteProfile | null>(PROFILE, null);
  if (!p) return text("No plan yet.");
  const T = thresholdPace ? thresholdPace.split(":").map(Number).reduce((a, n) => a * 60 + n, 0) : undefined;
  const repace = shouldRepace(p, T);
  const next = { ...p, ...(repace ? { thresholdPaceSec: T! } : {}), ...(weeklyRunKm ? { weeklyRunKm } : {}) };
  await saveJson(PROFILE, next);
  return text(repace ? `Re-paced: threshold ${fmtPace(p.thresholdPaceSec)} → ${fmtPace(T!)}/km. Sessions already on the watch keep their old targets.` : "No re-pace needed (<3 s/km change).");
});

server.registerTool("readiness", {
  title: "Readiness",
  description: "Train / hold / back off, from COROS load ratio and recovery %.",
  inputSchema: { loadRatio: z.number().optional(), recoveryPct: z.number().optional(), missedKey: z.number().optional() },
}, async (s) => json(readiness(s)));

server.registerTool("estimate_finish", {
  title: "Estimate finish",
  description: "Planning estimate of Hyrox finish time with station and run breakdown.",
  inputSchema: {},
}, async () => {
  const e = (await plan()).estimate;
  return text([`Total ~${fmtDuration(e.totalSec)} (${fmtDuration(e.rangeSec[0])}–${fmtDuration(e.rangeSec[1])})`,
    `Runs 8 × ${fmtPace(e.runPaceSec)}/km = ${fmtDuration(e.runSec)}`, `Roxzone ~${fmtDuration(e.roxzoneSec)}`,
    ...e.stations.map((s) => `${s.name}: ${fmtDuration(s.sec)}`)].join("\n"));
});

if (process.env.HYROX_COROS_DIRECT === "1") {
  server.registerTool("push_week_to_coros", {
    title: "Push week to COROS (direct)",
    description: "Send this week's watch-ready sessions straight to COROS over OAuth, skipping any already sent.",
    inputSchema: { week: z.number().int().optional() },
  }, async ({ week }) => {
    const { connectCoros } = await import("@hyrox-coach/coros/client");
    const { gateway } = await connectCoros(process.env.COROS_MCP_URL);
    const p = await plan();
    const w = week ? p.weeks[week - 1] : weekForDate(p, today());
    const pushed = new Set(await loadJson<string[]>(PUSHED, []));
    const res = await pushSessions(gateway, (w?.sessions ?? []).filter((s) => isPushable(s) && s.date >= today()), pushed);
    res.filter((r) => r.status === "sent").forEach((r) => pushed.add(r.sessionId));
    await saveJson(PUSHED, [...pushed]);
    return json(res);
  });
}

if (process.env.INTERVALS_API_KEY && process.env.INTERVALS_ATHLETE_ID) {
  server.registerTool("push_week_to_intervals", {
    title: "Push week to intervals.icu",
    description: "Upsert this week's sessions to intervals.icu (which forwards run workouts to COROS).",
    inputSchema: { week: z.number().int().optional() },
  }, async ({ week }) => {
    const p = await plan();
    const w = week ? p.weeks[week - 1] : weekForDate(p, today());
    return json(await pushToIntervals({ athleteId: process.env.INTERVALS_ATHLETE_ID!, apiKey: process.env.INTERVALS_API_KEY! },
      (w?.sessions ?? []).filter((s) => s.date >= today())));
  });
}

await server.connect(new StdioServerTransport());
