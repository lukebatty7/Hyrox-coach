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
  const runPaceSec = Math.round(mid(z.race) * 1.02);
  const runSec = runPaceSec * 8;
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
