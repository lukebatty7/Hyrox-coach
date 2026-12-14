import { dose, weaknessRotation, STATIONS } from "./stations.js";
import { mid } from "./zones.js";
import type {
  AthleteProfile, Block, PaceRange, PhaseId, Session, SessionKind, StationDose, StationId, Step, Zones,
} from "./types.js";

export interface Ctx {
  p: AthleteProfile;
  z: Zones;
  phase: PhaseId;
  /** progress through the current phase, 0 → 1 */
  prog: number;
  /** index of this week within its phase (for alternating session variants) */
  alt: number;
  deload: boolean;
  /** run volume multiplier derived from current weekly km */
  vol: number;
  /** taper week number: 1 = two weeks out, 2 = race week */
  taperWeek?: 1 | 2;
  fullSim?: boolean;
}

export type SessionDraft = Pick<Session, "kind" | "title" | "purpose" | "why" | "blocks" | "key" | "rpe" | "watch">;

/* ----------------------------------------------------------------- why ---- */
export const WHY = {
  threshold:
    "Threshold is the anchor. Tiago Lousa, coach to world champion Alexander Rončević, rates threshold as the most important performance marker for Hyrox-length efforts (more than VO2max), so it gets the freshest slot of the week.",
  subThreshold:
    "Longer reps just under threshold (Norwegian-style) build the same engine for less fatigue, so you can still nail the compromised session 48 h later.",
  eightHundreds:
    "Jake Dearden's recommendation for a 4–5 day week: one threshold session of 800 m efforts at pace.",
  tempo:
    "Rončević's tempo staple: a continuous run a touch quicker than Hyrox race pace, so race pace feels controlled on the day.",
  compromised:
    "Every Elite 15 week trains running on fatigued legs. Your 1 km splits straight after a station decide the race more than the stations themselves.",
  baseCircuit:
    "Base-phase station work is about movement quality and aerobic control. Elites keep hard station work away from the day before a quality run.",
  halfSim:
    "Half sims give race-specific load without a full race's recovery cost. Weersma and Wietrzyk both run dedicated Hyrox-volume days in the specific phase.",
  fullSim:
    "One full simulation ~3–4 weeks out, treated as a test rather than training. Weekly sims just pile up fatigue.",
  long:
    "Aerobic volume is the base: Lucy Procter keeps running at 40–50% of her training hours and Dearden builds long runs to 90+ minutes.",
  easy:
    "Easy means easy. In every published elite week, quality days are separated by genuinely easy aerobic days.",
  strength:
    "Two strength sessions a week through build phases (Dearden), always on easy or non-quality days, never before a key run.",
  erg:
    "Elites fill recovery slots with low-intensity bike or erg work: aerobic volume without the running impact.",
  taper:
    "Sessions get shorter towards the race (Weersma). Keep the intensity, drop the volume.",
  race: "Race day. Start controlled: the first two runs should feel too easy.",
} as const;

/* ------------------------------------------------------------- helpers ---- */
const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));
const roundTo = (n: number, s: number) => Math.round(n / s) * s;
const mins = (m: number) => Math.round(m) * 60;

export const warmup = (m = 15): Step => ({ kind: "warmup", label: `${m} min easy + drills`, durationSec: mins(m), hrZone: 2 });
export const cooldown = (m = 10): Step => ({ kind: "cooldown", label: `${m} min easy jog`, durationSec: mins(m), hrZone: 1 });
const jog = (sec: number): Step => ({ kind: "recover", label: `${sec} s easy jog`, durationSec: sec, hrZone: 1 });
const run = (m: number, pace: PaceRange, label: string): Step => ({ kind: "run", distanceM: m, pace, label });
const runFor = (sec: number, pace: PaceRange, label: string): Step => ({ kind: "run", durationSec: sec, pace, label });
const zoneRun = (sec: number, zone: 1 | 2 | 3, label: string): Step => ({ kind: "run", durationSec: sec, hrZone: zone, label });
const lift = (label: string, minutes: number): Step => ({ kind: "lift", label, durationSec: mins(minutes) });
const erg = (label: string, minutes: number, zone: 1 | 2 | 3 = 2): Step => ({ kind: "erg", label, durationSec: mins(minutes), hrZone: zone });
const stationStep = (d?: StationDose): Step =>
  d ? { kind: "station", label: d.label, dose: d } : { kind: "station", label: "Station (see round list)", rotate: true };

function rotation(p: AthleteProfile, ids: StationId[], fraction: number): StationDose[] {
  return ids.map((id) => dose(p, id, fraction));
}

function pickRotation(p: AthleteProfile, n: number, offset: number): StationId[] {
  const r = weaknessRotation(p);
  return Array.from({ length: n }, (_, i) => r[(i + offset) % r.length]);
}

const strides = (z: Zones, n = 6): Block => ({
  repeats: n,
  steps: [runFor(20, z.speed, "20 s stride, fast & relaxed"), jog(60)],
});

/* -------------------------------------------------------- run sessions ---- */
export function threshold(c: Ctx): SessionDraft {
  const { z } = c;
  const base: Omit<SessionDraft, "title" | "purpose" | "why" | "blocks"> = {
    kind: "threshold", key: true, rpe: "7/10, controlled hard", watch: "coros-run",
  };
  if (c.taperWeek === 2) {
    return { ...base, key: false, title: "Race-week openers", purpose: "Wake the legs up without adding fatigue.",
      why: WHY.taper, rpe: "6/10",
      blocks: [{ repeats: 1, steps: [warmup(12)] }, { repeats: 3, steps: [run(1000, z.race, "1 km @ race pace"), jog(90)] },
        strides(z, 4), { repeats: 1, steps: [cooldown(8)] }] };
  }
  if (c.deload || c.taperWeek === 1) {
    return { ...base, title: "Threshold 1 km × 4", purpose: "Hold threshold sharpness on reduced volume.",
      why: c.taperWeek ? WHY.taper : WHY.threshold,
      blocks: [{ repeats: 1, steps: [warmup(15)] }, { repeats: 4, steps: [run(1000, z.threshold, "1 km @ threshold"), jog(60)] },
        { repeats: 1, steps: [cooldown(10)] }] };
  }
  if (c.phase === "base") {
    const reps = Math.round(lerp(4, 6, c.prog));
    return { ...base, title: `Threshold 1 km × ${reps}`, purpose: "Raise threshold pace, the single best predictor of Hyrox running.",
      why: WHY.threshold,
      blocks: [{ repeats: 1, steps: [warmup(15)] }, { repeats: reps, steps: [run(1000, z.threshold, "1 km @ threshold"), jog(60)] },
        { repeats: 1, steps: [cooldown(10)] }] };
  }
  if (c.phase === "build") {
    if (c.alt % 2 === 0) {
      const reps = Math.round(lerp(4, 6, c.prog));
      const sub: PaceRange = { min: z.threshold.max, max: Math.round(z.threshold.max * 1.025) };
      return { ...base, title: `Sub-threshold 6 min × ${reps}`, purpose: "High threshold volume at low fatigue cost.",
        why: WHY.subThreshold, rpe: "6–7/10",
        blocks: [{ repeats: 1, steps: [warmup(15)] }, { repeats: reps, steps: [runFor(360, sub, "6 min just under threshold"), jog(75)] },
          { repeats: 1, steps: [cooldown(10)] }] };
    }
    const reps = Math.round(lerp(8, 10, c.prog));
    return { ...base, title: `Threshold 800 m × ${reps}`, purpose: "Threshold work in race-length chunks.",
      why: WHY.eightHundreds,
      blocks: [{ repeats: 1, steps: [warmup(15)] }, { repeats: reps, steps: [run(800, z.threshold, "800 m @ threshold"), jog(60)] },
        { repeats: 1, steps: [cooldown(10)] }] };
  }
  // specific
  if (c.alt % 2 === 0) {
    const km = Math.round(lerp(5, 8, c.prog));
    return { ...base, title: `Tempo ${km} km`, purpose: "Make race pace feel easy by running just quicker than it.",
      why: WHY.tempo,
      blocks: [{ repeats: 1, steps: [warmup(15), run(km * 1000, z.tempo, `${km} km continuous @ tempo`), cooldown(10)] }] };
  }
  return { ...base, title: "Threshold 2 × (4 × 1 km)", purpose: "Peak threshold volume.",
    why: WHY.threshold,
    blocks: [{ repeats: 1, steps: [warmup(15)] }, { repeats: 4, steps: [run(1000, z.threshold, "1 km @ threshold"), jog(60)] },
      { repeats: 1, steps: [jog(180)] }, { repeats: 4, steps: [run(1000, z.threshold, "1 km @ threshold"), jog(60)] },
      { repeats: 1, steps: [cooldown(10)] }] };
}

export function long(c: Ctx): SessionDraft {
  const { z } = c;
  const span: Record<PhaseId, [number, number]> = { base: [60, 75], build: [70, 85], specific: [75, 90], taper: [60, 45] };
  let m = lerp(span[c.phase][0], span[c.phase][1], c.phase === "taper" ? (c.taperWeek === 2 ? 1 : 0) : c.prog);
  if (c.deload) m = 50;
  m = roundTo(m * c.vol, 5);
  const finish = c.phase === "specific" && c.alt % 2 === 1 && !c.deload;
  const steps: Step[] = finish
    ? [zoneRun(mins(m - 15), 2, `${m - 15} min Zone 2`), runFor(mins(15), z.race, "15 min @ Hyrox race pace")]
    : [zoneRun(mins(m), 2, `${m} min Zone 2`)];
  return { kind: "long", key: false, watch: "coros-run", rpe: finish ? "4/10 then 7/10" : "3–4/10, conversational",
    title: finish ? `Long run ${m} min, race-pace finish` : `Long run ${m} min`,
    purpose: finish ? "Aerobic volume, then race pace on tired legs." : "Aerobic engine. Keep it genuinely easy.",
    why: WHY.long, blocks: [{ repeats: 1, steps }] };
}

export function easy(c: Ctx): SessionDraft {
  const m = roundTo((c.deload || c.phase === "taper" ? 30 : lerp(35, 45, c.prog)) * c.vol, 5);
  const blocks: Block[] = [{ repeats: 1, steps: [zoneRun(mins(m), 2, `${m} min Zone 2`)] }];
  if (!c.deload) blocks.push(strides(c.z, c.phase === "taper" ? 4 : 6));
  return { kind: "easy", key: false, watch: "coros-run", rpe: "3/10",
    title: `Easy ${m} min + strides`, purpose: "Aerobic volume and leg turnover.", why: WHY.easy, blocks };
}

export function shakeout(c: Ctx): SessionDraft {
  return { kind: "shakeout", key: false, watch: "coros-run", rpe: "2/10", title: "Pre-race shakeout",
    purpose: "Loosen up. Lay your kit out tonight.", why: WHY.taper,
    blocks: [{ repeats: 1, steps: [zoneRun(mins(15), 1, "15 min very easy")] }, strides(c.z, 4)] };
}

/* ------------------------------------------------- hyrox-specific work ---- */
export function compromised(c: Ctx): SessionDraft {
  const { p, z } = c;
  const base = { kind: "compromised" as SessionKind, key: true, watch: "coros-run" as const };
  const roundsBlock = (ids: StationId[], fraction: number, runM: number, pace: PaceRange, runLabel: string): Block => ({
    repeats: ids.length,
    steps: [run(runM, pace, runLabel), stationStep()],
    rotation: rotation(p, ids, fraction),
    note: "Run, then go straight into the station. Press lap when the station is done.",
  });

  if (c.fullSim) {
    const ids = STATIONS.map((s) => s.id);
    return { ...base, title: "Full Hyrox simulation", rpe: "9/10, race effort",
      purpose: "Dress rehearsal: pacing, transitions, fuelling. Log every split.", why: WHY.fullSim,
      blocks: [{ repeats: 1, steps: [warmup(15)] }, roundsBlock(ids, 1, 1000, z.race, "1 km @ race pace"), { repeats: 1, steps: [cooldown(10)] }] };
  }
  if (c.taperWeek === 2) {
    const ids = pickRotation(p, 3, 0);
    return { ...base, key: false, title: "Race-week primer", rpe: "6/10",
      purpose: "Touch race pace and stations, stay fresh.", why: WHY.taper,
      blocks: [{ repeats: 1, steps: [warmup(12)] }, roundsBlock(ids, 0.25, 600, z.race, "600 m @ race pace"), { repeats: 1, steps: [cooldown(8)] }] };
  }
  if (c.taperWeek === 1) {
    const ids = pickRotation(p, 4, 0);
    return { ...base, title: "Race rehearsal", rpe: "7/10",
      purpose: "Race pace + race transitions at a third of the volume.", why: WHY.taper,
      blocks: [{ repeats: 1, steps: [warmup(15)] }, roundsBlock(ids, 0.33, 1000, z.race, "1 km @ race pace"), { repeats: 1, steps: [cooldown(10)] }] };
  }
  if (c.deload) {
    const ids = pickRotation(p, 4, c.alt);
    return { ...base, key: false, title: "Station technique + steady running", rpe: "5–6/10",
      purpose: "Grease the movement patterns; no grinding.", why: WHY.baseCircuit,
      blocks: [{ repeats: 1, steps: [warmup(12)] }, roundsBlock(ids, 0.3, 800, z.steady, "800 m steady"), { repeats: 1, steps: [cooldown(8)] }] };
  }
  if (c.phase === "base") {
    const n = Math.round(lerp(4, 5, c.prog));
    const ids = pickRotation(p, n, c.alt * 2);
    return { ...base, title: `Aerobic Hyrox circuit × ${n}`, rpe: "6/10, nasal-breathing runs",
      purpose: "Station technique under light aerobic load.", why: WHY.baseCircuit,
      blocks: [{ repeats: 1, steps: [warmup(12)] }, roundsBlock(ids, 0.4, 1000, z.steady, "1 km steady"), { repeats: 1, steps: [cooldown(8)] }] };
  }
  if (c.phase === "build") {
    const n = Math.round(lerp(4, 6, c.prog));
    const fraction = lerp(0.4, 0.6, c.prog);
    const ids = pickRotation(p, n, c.alt * 3);
    return { ...base, title: `Compromised 1 km × ${n}`, rpe: "7–8/10",
      purpose: "Hold race pace off the back of each station.", why: WHY.compromised,
      blocks: [{ repeats: 1, steps: [warmup(15)] }, roundsBlock(ids, fraction, 1000, z.race, "1 km @ race pace"), { repeats: 1, steps: [cooldown(10)] }] };
  }
  // specific: alternate half sims (stations 1–4 / 5–8)
  const firstHalf = c.alt % 2 === 0;
  const ids = STATIONS.filter((s) => (firstHalf ? s.order <= 4 : s.order > 4)).map((s) => s.id);
  return { ...base, title: firstHalf ? "Half sim A: Ski → Burpees" : "Half sim B: Row → Wall Balls", rpe: "8/10",
    purpose: "Race-volume stations and race-pace running, half the race.", why: WHY.halfSim,
    blocks: [{ repeats: 1, steps: [warmup(15)] }, roundsBlock(ids, 1, 1000, z.race, "1 km @ race pace"), { repeats: 1, steps: [cooldown(10)] }] };
}

/* ----------------------------------------------------------- strength ---- */
export function strength(c: Ctx, which: "A" | "B" | "Full"): SessionDraft {
  const { p } = c;
  const w = (id: StationId) => dose(p, id, 0.25).label;
  const phase = c.taperWeek ? "taper" : c.phase;
  const plans: Record<string, Record<"A" | "B" | "Full", Step[]>> = {
    base: {
      A: [lift("Back squat 4 × 5 @ RPE 7–8", 14), lift("Romanian deadlift 3 × 8", 9), lift("Bulgarian split squat 3 × 8/leg", 9),
        lift(p.equipment.sled ? "Heavy sled push 4 × 12.5 m (heavier than race)" : "Heavy goblet walking lunge 4 × 20 m", 8),
        lift("Copenhagen plank 3 × 20 s/side", 5), erg("SkiErg/Row flush, Zone 2", 15)],
      B: [lift("Pull-ups 4 × 6–8 (add load if easy)", 9), lift("Bent-over row 4 × 8", 9), lift("Push press 3 × 6", 8),
        lift("Heavy farmers carry 4 × 50 m", 7), lift(p.equipment.sled ? "Sled pull 4 × 12.5 m, hand over hand" : "Ring rows 4 × 12", 8),
        lift("Burpee broad jump technique 3 × 8", 6)],
      Full: [lift("Back squat 4 × 5 @ RPE 7–8", 14), lift("Pull-ups 4 × 6–8", 9), lift("Romanian deadlift 3 × 8", 9),
        lift("Heavy farmers carry 4 × 50 m", 7), lift("Copenhagen plank 3 × 20 s/side", 5)],
    },
    build: {
      A: [lift("Back squat 4 × 4 @ RPE 8", 14), lift("Trap-bar deadlift 3 × 5", 10), lift("Walking lunges, race sandbag, 3 × 25 m", 7),
        lift("Wall balls 3 × 20 unbroken, 60 s rest", 7), erg("SkiErg 4 × 2 min Zone 3, 1 min easy", 12, 3)],
      B: [lift("Weighted pull-ups 4 × 5", 9), lift("Single-arm DB row 3 × 10/side", 8), lift("DB push press 3 × 8", 7),
        lift(`Farmers carry 3 × 100 m @ race weight`, 7), lift(p.equipment.sled ? "Sled pull 4 × 12.5 m @ race weight" : "Ring rows 4 × 15", 8),
        lift("BBJ 3 × 10 m, fast & smooth", 6)],
      Full: [lift("Back squat 4 × 4 @ RPE 8", 14), lift("Weighted pull-ups 4 × 5", 9), lift("Walking lunges, race sandbag, 3 × 25 m", 7),
        lift("Wall balls 3 × 20 unbroken", 7), lift("Farmers carry 3 × 100 m @ race weight", 7)],
    },
    specific: {
      A: [lift("Back squat 3 × 3 @ RPE 8 (maintain)", 10), lift("Wall ball EMOM 10 min: 15 reps", 10),
        lift("Sandbag lunges 2 × 50 m @ race weight", 8), erg("Row 3 × 3 min @ race effort, 90 s easy", 14, 3)],
      B: [lift("Weighted pull-ups 3 × 4 (maintain)", 8), lift(`Station pairs × 3: ${w("farmers")} → ${w("sledPull")}`, 15),
        lift("BBJ 2 × 20 m @ race rhythm", 6), lift("Core: dead bugs 3 × 10", 5)],
      Full: [lift("Back squat 3 × 3 @ RPE 8", 10), lift("Weighted pull-ups 3 × 4", 8), lift("Wall ball EMOM 10 min: 15 reps", 10),
        lift("Farmers carry 2 × 100 m @ race weight", 5)],
    },
    taper: {
      A: [lift("Back squat 2 × 3 @ RPE 7 (primer)", 8), lift("Wall balls 2 × 15 crisp", 4), lift("Mobility 15 min", 15)],
      B: [lift("Pull-ups 2 × 5", 5), lift("Farmers carry 2 × 50 m", 4), lift("Mobility 15 min", 15)],
      Full: [lift("Back squat 2 × 3 @ RPE 7 (primer)", 8), lift("Pull-ups 2 × 5", 5), lift("Mobility 15 min", 15)],
    },
  };
  let steps = plans[phase][which];
  if (c.deload && phase !== "taper") steps = steps.map((s) => ({ ...s, label: `${s.label} (deload: one less set)` }));
  const title = which === "Full" ? "Strength: full body" : which === "A" ? "Strength A: legs + engine" : "Strength B: pull + carry";
  return { kind: which === "A" ? "strengthA" : which === "B" ? "strengthB" : "strengthFull", key: false, watch: "manual",
    rpe: phase === "taper" ? "5/10" : "7–8/10, 2 reps in reserve", title,
    purpose: phase === "base" ? "Max strength foundation: makes race weights feel light." : "Convert strength into station-specific endurance.",
    why: WHY.strength, blocks: [{ repeats: 1, steps }] };
}

export function ergRecovery(c: Ctx): SessionDraft {
  const m = c.deload || c.phase === "taper" ? 30 : 45;
  return { kind: "erg", key: false, watch: "manual", rpe: "2–3/10",
    title: `Recovery: ${m} min bike/erg`, purpose: "Low-impact aerobic volume.", why: WHY.erg,
    blocks: [{ repeats: 1, steps: [erg(`${m} min easy bike, SkiErg or row, Zone 1–2`, m, 2)] }] };
}

export function raceDay(c: Ctx): SessionDraft {
  const { p, z } = c;
  const ids = STATIONS.map((s) => s.id);
  return { kind: "race", key: true, watch: "manual", rpe: "Race",
    title: `RACE: ${p.raceName ?? "Hyrox"}`, purpose: "Execute the plan: controlled first two runs, smooth transitions.",
    why: WHY.race,
    blocks: [{ repeats: 8, steps: [run(1000, z.race, "1 km @ race pace"), stationStep()], rotation: rotation(p, ids, 1),
      note: "Use your watch's Hyrox/hybrid mode on race day." }] };
}

/* ------------------------------------------------------------ estimate ---- */
export function estimateBlocks(blocks: Block[], z: Zones): { minutes: number; runKm: number } {
  let sec = 0;
  let km = 0;
  const easyMid = mid(z.easy);
  for (const b of blocks) {
    for (let i = 0; i < b.repeats; i++) {
      for (const s of b.steps) {
        if (s.kind === "station") {
          const d = s.rotate ? b.rotation?.[i % (b.rotation?.length || 1)] : s.dose;
          sec += d?.estSec ?? 120;
          continue;
        }
        if (s.kind === "lift" || s.kind === "erg") { sec += s.durationSec ?? 0; continue; }
        const pace = s.pace ? mid(s.pace) : s.hrZone === 1 ? easyMid * 1.05 : s.hrZone === 2 ? easyMid : mid(z.steady);
        if (s.distanceM) { km += s.distanceM / 1000; sec += (s.distanceM / 1000) * pace; }
        else if (s.durationSec) { sec += s.durationSec; km += s.durationSec / pace; }
      }
    }
  }
  return { minutes: Math.round(sec / 60), runKm: Math.round(km * 10) / 10 };
}
