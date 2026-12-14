import { STATIONS, stationTimeSec } from "./stations.js";
import { mid } from "./zones.js";
import type { AthleteProfile, FinishEstimate, Zones } from "./types.js";

/** Eight roxzone transitions at ~50–55 s each for a non-elite athlete. */
export const ROXZONE_SEC = 420;

/**
 * Rough finish-time model: 8 × 1 km at race pace (+2% fatigue drift),
 * station times from benchmarks scaled by self-rating, plus roxzone.
 * It's a planning number, not a prediction: refine it with a real sim.
 */
export function estimateFinish(p: AthleteProfile, z: Zones): FinishEstimate {
  // With measured post-station penalties for most stations, use them instead of a flat 2% drift.
  const measured = STATIONS.slice(0, 7).filter((s) => p.compromiseSec?.[s.id] !== undefined);
  const useMeasured = measured.length >= 4;
  const runPaceSec = Math.round(mid(z.race) * (useMeasured ? 1 : 1.02));
  const penalty = useMeasured ? STATIONS.slice(0, 7).reduce((a, s) => a + Math.max(0, p.compromiseSec?.[s.id] ?? 0), 0) : 0;
  const runSec = runPaceSec * 8 + Math.round(penalty);
  const stations = STATIONS.map((s) => ({ id: s.id, name: s.name, sec: Math.round(stationTimeSec(p, s.id)) }));
  const stationSec = stations.reduce((a, s) => a + s.sec, 0);
  const totalSec = runSec + stationSec + ROXZONE_SEC;
  return {
    totalSec,
    runSec,
    stationSec,
    roxzoneSec: ROXZONE_SEC,
    rangeSec: [Math.round(totalSec * 0.95), Math.round(totalSec * 1.05)],
    stations,
    runPaceSec,
  };
}
