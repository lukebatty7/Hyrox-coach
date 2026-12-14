import type { AthleteProfile, Division, Rating, Sex, StationDose, StationId } from "./types.js";

export interface StationInfo {
  id: StationId;
  name: string;
  order: number;
  raceVolume: number;
  unit: "m" | "reps";
  /** Benchmark time (s) for a solid intermediate Open athlete at full race volume. */
  benchmarkSec: number;
  /** Rounding step when dosing a fraction of race volume. */
  step: number;
  /** Substitution when the gym lacks the kit. */
  sub?: { needs: keyof AthleteProfile["equipment"]; text: string };
}

export const STATIONS: StationInfo[] = [
  { id: "ski", name: "SkiErg", order: 1, raceVolume: 1000, unit: "m", benchmarkSec: 270, step: 50,
    sub: { needs: "skiErg", text: "banded straight-arm pulldowns ×20 + 200 m run per 250 m" } },
  { id: "sledPush", name: "Sled Push", order: 2, raceVolume: 50, unit: "m", benchmarkSec: 180, step: 12.5,
    sub: { needs: "sled", text: "heavy DB walking lunges 20 m + 10 jump squats per 12.5 m" } },
  { id: "sledPull", name: "Sled Pull", order: 3, raceVolume: 50, unit: "m", benchmarkSec: 270, step: 12.5,
    sub: { needs: "sled", text: "heavy ring/TRX rows ×15 + 15 KB swings per 12.5 m" } },
  { id: "bbj", name: "Burpee Broad Jumps", order: 4, raceVolume: 80, unit: "m", benchmarkSec: 270, step: 10 },
  { id: "row", name: "Row", order: 5, raceVolume: 1000, unit: "m", benchmarkSec: 275, step: 50,
    sub: { needs: "rower", text: "Assault/air bike, 1.2× the distance" } },
  { id: "farmers", name: "Farmers Carry", order: 6, raceVolume: 200, unit: "m", benchmarkSec: 110, step: 25 },
  { id: "lunges", name: "Sandbag Lunges", order: 7, raceVolume: 100, unit: "m", benchmarkSec: 270, step: 10 },
  { id: "wallBalls", name: "Wall Balls", order: 8, raceVolume: 100, unit: "reps", benchmarkSec: 390, step: 5,
    sub: { needs: "wallBall", text: "DB thrusters, same reps" } },
];

export const STATION_BY_ID = Object.fromEntries(STATIONS.map((s) => [s.id, s])) as Record<StationId, StationInfo>;

/** Official race weights (HYROX standards; Open men = Pro women). */
export function stationWeights(division: Division, sex: Sex): Partial<Record<StationId, string>> {
  const heavy = (division === "pro" && sex === "male");
  const light = (division === "open" && sex === "female");
  if (heavy) return { sledPush: "202 kg", sledPull: "153 kg", farmers: "2×32 kg", lunges: "30 kg", wallBalls: "9 kg" };
  if (light) return { sledPush: "102 kg", sledPull: "78 kg", farmers: "2×16 kg", lunges: "10 kg", wallBalls: "4 kg" };
  return { sledPush: "152 kg", sledPull: "103 kg", farmers: "2×24 kg", lunges: "20 kg", wallBalls: "6 kg" };
}

/** Time multiplier from self-rating: 1 (weak) → slower, 5 (strong) → faster. */
export const RATING_FACTOR: Record<Rating, number> = { 1: 1.35, 2: 1.17, 3: 1.0, 4: 0.88, 5: 0.78 };

export function stationTimeSec(p: AthleteProfile, id: StationId, fraction = 1): number {
  const s = STATION_BY_ID[id];
  const proPenalty = p.division === "pro" && ["sledPush", "sledPull", "farmers", "lunges", "wallBalls"].includes(id) ? 1.15 : 1;
  return s.benchmarkSec * RATING_FACTOR[p.stationRatings[id]] * proPenalty * fraction;
}

export function dose(p: AthleteProfile, id: StationId, fraction: number): StationDose {
  const s = STATION_BY_ID[id];
  const raw = s.raceVolume * fraction;
  const qty = Math.max(s.step, Math.round(raw / s.step) * s.step);
  const actualFraction = qty / s.raceVolume;
  const weights = stationWeights(p.division, p.sex);
  const w = weights[id] ? ` @ ${weights[id]}` : "";
  const missing = s.sub && !p.equipment[s.sub.needs];
  const amount = s.unit === "reps" ? `${qty}` : `${qty} m`;
  const label = missing
    ? `${s.name} sub (${amount}): ${s.sub!.text}`
    : `${s.name} ${amount}${w}`;
  return { station: id, fraction: actualFraction, label, estSec: Math.round(stationTimeSec(p, id, actualFraction)) };
}

/**
 * Station rotation that over-weights weaknesses: every station appears once,
 * stations rated 1–2, or measured to cost ≥10 s/km on the next run, appear twice. Ordered weakest first so the hardest work
 * is done while still fresh enough to move well.
 */
export function weaknessRotation(p: AthleteProfile): StationId[] {
  const sorted = [...STATIONS].sort(
    (a, b) => p.stationRatings[a.id] - p.stationRatings[b.id] || a.order - b.order,
  );
  const hurts = (id: StationId) => (p.compromiseSec?.[id] ?? 0) >= 10;
  const weak = sorted.filter((s) => p.stationRatings[s.id] <= 2 || hurts(s.id)).map((s) => s.id);
  return [...weak, ...sorted.map((s) => s.id)];
}
