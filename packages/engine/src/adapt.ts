import { allSessions } from "./planner.js";
import type { AthleteProfile, Plan, Session, SessionKind } from "./types.js";

/* ------------------------------------------------------------ signals ---- */
export interface Signals {
  /** COROS short-term / long-term load ratio */
  loadRatio?: number;
  loadComment?: string;
  /** COROS recovery % */
  recoveryPct?: number;
  /** Key sessions missed in the last 7 days */
  missedKey?: number;
  /** Mornings (of the last 5) with sleep HRV below the COROS normal range */
  hrvBelowDays?: number;
  /** Resting HR, last 3 days vs baseline (bpm) */
  rhrDelta?: number;
}

export interface Readiness {
  status: "go" | "caution" | "back-off";
  headline: string;
  detail: string;
}

/**
 * Daily readiness from COROS signals. Thresholds follow the common
 * acute:chronic guidance: ~0.8–1.3 productive, >1.5 high injury risk.
 */
export function readiness(s: Signals): Readiness {
  const r = s.loadRatio;
  if (r !== undefined && r > 1.5) {
    return { status: "back-off", headline: `Load ratio ${r.toFixed(2)}: back off`,
      detail: "Short-term load is well above what you're adapted to. Swap today's key session for 30–40 min easy and keep the next 48 h easy." };
  }
  if ((s.hrvBelowDays ?? 0) >= 3) {
    return { status: "back-off", headline: `HRV low ${s.hrvBelowDays} of 5 mornings`,
      detail: "Your nervous system isn't bouncing back. Swap today's key session for easy aerobic work until HRV is back in range." };
  }
  if (s.rhrDelta !== undefined && s.rhrDelta >= 5) {
    return { status: "caution", headline: `Resting HR +${s.rhrDelta} bpm`,
      detail: "Often the first sign of illness or accumulated fatigue. Keep intensity controlled today." };
  }
  if (s.recoveryPct !== undefined && s.recoveryPct < 50) {
    return { status: "caution", headline: `Recovery ${s.recoveryPct}%`,
      detail: "Under-recovered. Do key sessions at the slow end of each pace range, or move them a day." };
  }
  if (r !== undefined && r > 1.3) {
    return { status: "caution", headline: `Load ratio ${r.toFixed(2)}: hold`,
      detail: "Productive but high. Do the plan as written; don't add extra sessions." };
  }
  if ((s.missedKey ?? 0) >= 2) {
    return { status: "caution", headline: "Two key sessions missed",
      detail: "Repeat this week's key sessions rather than jumping ahead. Don't try to make them up on easy days." };
  }
  if (r !== undefined && r < 0.8) {
    return { status: "go", headline: `Load ratio ${r.toFixed(2)}: ramping back up`,
      detail: "You're below your usual load, so build back steadily. Don't chase missed sessions." };
  }
  return { status: "go", headline: r !== undefined ? `Load ratio ${r.toFixed(2)}: on track` : "On track",
    detail: "Train as planned." };
}

/** Threshold drifted ≥3 s/km on COROS → re-pace the whole plan. */
export function shouldRepace(p: AthleteProfile, newThresholdSec?: number): boolean {
  return newThresholdSec !== undefined && Math.abs(newThresholdSec - p.thresholdPaceSec) >= 3;
}

/* ------------------------------------------------- activity matching ---- */
export interface ActivityLite {
  date: string;
  sportType: number;
  name?: string;
  durationSec?: number;
  distanceKm?: number;
  labelId?: string;
}

const RUN = [100, 101, 102, 103];
const GYM = [400, 402, 1200, 9901, 9999];
const CARDIO = [200, 201, 700, 701, 903];
const COMPATIBLE: Record<SessionKind, number[]> = {
  threshold: RUN, long: RUN, easy: RUN, shakeout: RUN,
  compromised: [...RUN, ...GYM], race: [...RUN, ...GYM],
  strengthA: GYM, strengthB: GYM, strengthFull: GYM,
  erg: [...CARDIO, ...GYM],
};

/** Pair COROS activities with planned sessions on the same date. */
export function matchActivities(plan: Plan, acts: ActivityLite[]): Map<string, ActivityLite> {
  const used = new Set<ActivityLite>();
  const out = new Map<string, ActivityLite>();
  const byDate = new Map<string, ActivityLite[]>();
  for (const a of acts) byDate.set(a.date, [...(byDate.get(a.date) ?? []), a]);
  const sessions = allSessions(plan).sort((a, b) => Number(b.key) - Number(a.key));
  for (const s of sessions) {
    const match = (byDate.get(s.date) ?? []).find((a) => !used.has(a) && COMPATIBLE[s.kind].includes(a.sportType));
    if (match) { used.add(match); out.set(s.id, match); }
  }
  return out;
}

export function missedKeySessions(plan: Plan, done: Set<string>, today: string): Session[] {
  const from = new Date(Date.parse(today) - 7 * 86_400_000).toISOString().slice(0, 10);
  return allSessions(plan).filter((s) => s.key && s.date >= from && s.date < today && !done.has(s.id));
}
