export type Division = "open" | "pro";
export type Sex = "male" | "female";
export type StationId =
  | "ski"
  | "sledPush"
  | "sledPull"
  | "bbj"
  | "row"
  | "farmers"
  | "lunges"
  | "wallBalls";
export type PhaseId = "base" | "build" | "specific" | "taper";
export type SessionKind =
  | "threshold"
  | "compromised"
  | "long"
  | "easy"
  | "strengthA"
  | "strengthB"
  | "strengthFull"
  | "erg"
  | "shakeout"
  | "race";
/** 1 = clear weakness, 3 = average, 5 = strength. */
export type Rating = 1 | 2 | 3 | 4 | 5;
/** 0 = Monday … 6 = Sunday */
export type Dow = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface PaceRange {
  /** fastest end, seconds per km */
  min: number;
  /** slowest end, seconds per km */
  max: number;
}

export interface Zones {
  thresholdSec: number;
  easy: PaceRange;
  steady: PaceRange;
  race: PaceRange;
  tempo: PaceRange;
  threshold: PaceRange;
  speed: PaceRange;
}

export interface Equipment {
  sled: boolean;
  skiErg: boolean;
  rower: boolean;
  wallBall: boolean;
}

export interface AthleteProfile {
  name?: string;
  /** ISO date yyyy-mm-dd */
  raceDate: string;
  raceName?: string;
  division: Division;
  sex: Sex;
  daysPerWeek: 4 | 5 | 6 | 7;
  /** Lactate-threshold pace in s/km (e.g. from COROS fitness assessment). */
  thresholdPaceSec: number;
  vo2max?: number;
  /** Average run km per week over the last 4 weeks. */
  weeklyRunKm: number;
  stationRatings: Record<StationId, Rating>;
  equipment: Equipment;
  /** ISO date the plan starts (sessions before this are dropped). */
  startDate: string;
  /** Day of the long run, Saturday (5) or Sunday (6). */
  longRunDay?: 5 | 6;
  /**
   * Measured from compromised sessions: how much slower (s/km) the run after
   * each station is than the run before it. Overrides ratings for rotation and
   * feeds the finish estimate.
   */
  compromiseSec?: Partial<Record<StationId, number>>;
  /** Date paces were last changed. Pace insights only use sessions after it. */
  pacesSetOn?: string;
  /** COROS's own threshold estimate when we last looked: prompts only fire when COROS moves. */
  corosThresholdSeen?: number;
}

export type KeyKind = "threshold" | "compromised";

/** Changes the athlete accepted from insights. Week numbers are 1-based. */
export interface Adjustments {
  /** Weeks forced to be a deload (pulled forward by fatigue signals). */
  forceDeload?: number[];
  /** Weeks counted as a deload for the 3:1 rhythm (a de-facto easy week). */
  creditDeload?: number[];
  /** Hold progression: that week's key session repeats the previous level. */
  hold?: { week: number; kind: KeyKind }[];
}

export type StepKind =
  | "warmup"
  | "run"
  | "recover"
  | "station"
  | "cooldown"
  | "erg"
  | "lift";

export interface StationDose {
  station: StationId;
  /** fraction of race volume, 0–1 */
  fraction: number;
  label: string;
  estSec: number;
}

export interface Step {
  kind: StepKind;
  label: string;
  distanceM?: number;
  durationSec?: number;
  pace?: PaceRange;
  /** COROS heart-rate zone (1–5) */
  hrZone?: 1 | 2 | 3 | 4 | 5;
  /** Station steps: either a fixed station dose or "rotate" through block.rotation */
  dose?: StationDose;
  rotate?: boolean;
}

export interface Block {
  repeats: number;
  steps: Step[];
  /** When a step has rotate=true, round i uses rotation[i]. */
  rotation?: StationDose[];
  note?: string;
}

export interface Session {
  id: string;
  date: string;
  dow: Dow;
  week: number;
  phase: PhaseId;
  kind: SessionKind;
  title: string;
  purpose: string;
  /** Which elite principle this session comes from (see docs/METHODOLOGY.md). */
  why: string;
  blocks: Block[];
  key: boolean;
  estMinutes: number;
  runKm: number;
  rpe: string;
  /** coros-run: can be pushed as a COROS structured run. manual: follow in app / Strength mode. */
  watch: "coros-run" | "manual";
}

export interface Week {
  index: number;
  startDate: string;
  phase: PhaseId;
  focus: string;
  deload: boolean;
  sessions: Session[];
  runKm: number;
  hours: number;
}

export interface PhaseSpan {
  id: PhaseId;
  startWeek: number;
  endWeek: number;
}

export interface FinishEstimate {
  totalSec: number;
  runSec: number;
  stationSec: number;
  roxzoneSec: number;
  rangeSec: [number, number];
  stations: { id: StationId; name: string; sec: number }[];
  runPaceSec: number;
}

export interface Plan {
  profile: AthleteProfile;
  zones: Zones;
  phases: PhaseSpan[];
  weeks: Week[];
  estimate: FinishEstimate;
  adjustments: Adjustments;
  engineVersion: string;
}
