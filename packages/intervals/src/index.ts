/**
 * intervals.icu bridge (optional "3rd party" route to the watch).
 *
 * intervals.icu is a COROS partner: planned workouts created through its API
 * appear on the COROS calendar. Useful when you want a web calendar, a second
 * analytics view, or a route that doesn't depend on the COROS MCP server.
 *
 * Limits: COROS accepts run/bike/swim from intervals.icu; strength workouts
 * don't sync. The workout text below follows intervals.icu's workout builder
 * syntax; check one session in its builder before bulk-pushing a block.
 */
import { fmtPace, type Session, type Step } from "@hyrox-coach/engine";

export interface IntervalsConfig {
  athleteId: string;
  apiKey: string;
  baseUrl?: string;
}

export interface IntervalsEvent {
  category: "WORKOUT";
  start_date_local: string;
  type: "Run" | "WeightTraining" | "Workout";
  name: string;
  description: string;
  external_id: string;
  moving_time: number;
}

const dur = (sec: number) => (sec % 60 === 0 ? `${sec / 60}m` : `${sec}s`);

function stepLine(s: Step, station?: string): string {
  const len = s.distanceM ? (s.distanceM >= 1000 ? `${s.distanceM / 1000}km` : `${s.distanceM}mtr`) : dur(s.durationSec ?? 60);
  if (s.kind === "station") return `- 3m Z4 HR ${station ?? s.label}`;
  if (s.pace) return `- ${len} ${fmtPace(s.pace.min)}-${fmtPace(s.pace.max)}/km Pace`;
  if (s.kind === "lift" || s.kind === "erg") return `- ${len} ${s.label}`;
  return `- ${len} Z${s.hrZone ?? 2} HR`;
}

export function sessionToWorkoutText(s: Session): string {
  const out: string[] = [s.purpose, ""];
  s.blocks.forEach((b, i) => {
    const header = b.repeats > 1 ? `Set ${i + 1} ${b.repeats}x` : i === 0 ? "Warmup" : i === s.blocks.length - 1 ? "Cooldown" : "Main";
    out.push(header);
    for (const st of b.steps) out.push(stepLine(st, st.rotate && b.rotation ? "Station (see list)" : undefined));
    if (b.rotation?.length) out.push("", ...b.rotation.slice(0, b.repeats).map((d, n) => `Round ${n + 1}: ${d.label}`));
    out.push("");
  });
  return out.join("\n").trim();
}

export function sessionToEvent(s: Session): IntervalsEvent {
  const type = s.kind.startsWith("strength") ? "WeightTraining" : s.watch === "coros-run" ? "Run" : "Workout";
  return {
    category: "WORKOUT",
    start_date_local: `${s.date}T00:00:00`,
    type,
    name: s.title,
    description: sessionToWorkoutText(s),
    external_id: `hyrox-coach:${s.id}`,
    moving_time: s.estMinutes * 60,
  };
}

/** Upsert by external_id, so re-pushing a week updates rather than duplicates. */
export async function pushToIntervals(cfg: IntervalsConfig, sessions: Session[]): Promise<unknown> {
  const url = `${cfg.baseUrl ?? "https://intervals.icu"}/api/v1/athlete/${encodeURIComponent(cfg.athleteId)}/events/bulk?upsert=true`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`API_KEY:${cfg.apiKey}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(sessions.map(sessionToEvent)),
  });
  if (!res.ok) throw new Error(`intervals.icu ${res.status}: ${await res.text()}`);
  return res.json();
}
