import type { AthleteProfile } from "../src/index.js";

/** Luke's profile from COROS (Dec 2026): threshold 4:34/km, VO2max 49, ~21 km/week. */
export const luke: AthleteProfile = {
  name: "Luke",
  raceDate: "2027-04-24",
  raceName: "HYROX London Olympia",
  division: "open",
  sex: "male",
  daysPerWeek: 6,
  thresholdPaceSec: 274,
  vo2max: 49,
  weeklyRunKm: 21,
  stationRatings: { ski: 3, sledPush: 3, sledPull: 2, bbj: 2, row: 3, farmers: 4, lunges: 2, wallBalls: 2 },
  equipment: { sled: true, skiErg: true, rower: true, wallBall: true },
  startDate: "2026-12-14",
  longRunDay: 6,
};
