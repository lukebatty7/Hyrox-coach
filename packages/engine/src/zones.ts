import type { PaceRange, Zones } from "./types.js";

/**
 * Pace zones anchored to lactate-threshold pace (T, s/km).
 *
 * Threshold is the anchor because elite Hyrox coaching treats it as the key
 * performance marker (see METHODOLOGY.md §2). Race pace sits ~7–11% slower than
 * threshold: Hyrox runs are ~1 km efforts on legs pre-fatigued by stations.
 */
export function paceZones(T: number): Zones {
  const r = (a: number, b: number): PaceRange => ({
    min: Math.round(T * a),
    max: Math.round(T * b),
  });
  return {
    thresholdSec: Math.round(T),
    easy: r(1.25, 1.42),
    steady: r(1.14, 1.22),
    race: r(1.07, 1.11),
    tempo: r(1.03, 1.06),
    threshold: r(0.985, 1.015),
    speed: r(0.88, 0.93),
  };
}

export function fmtPace(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtRange(r: PaceRange): string {
  return `${fmtPace(r.min)}–${fmtPace(r.max)}/km`;
}

export function fmtDuration(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
    : `${m}:${String(ss).padStart(2, "0")}`;
}

/** Parse "4:34" or "4:34 /km" → 274 */
export function parsePace(text: string): number | undefined {
  const m = /(\d{1,2}):(\d{2})/.exec(text);
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
}

export const mid = (r: PaceRange) => (r.min + r.max) / 2;
