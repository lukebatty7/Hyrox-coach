// Real COROS responses (Dec 2026). Lap data trimmed to the workout-lap group and key fields.
export const laps = JSON.stringify({
  source: "activityDetail", labelId: "1001", sportType: 101,
  lapGroups: [
    { type: 10, lapDistance: 100000, laps: [{ lapIndex: 1, distance: 100000, time: 412.92, avgHr: 142 }] },
    { type: 2, lapDistance: 100000, laps: [
      { lapIndex: 1, distance: 187176, time: 770.29, avgPace: 411.54, avgHr: 144 },
      { lapIndex: 2, distance: 11360, time: 90.0, avgPace: 792.25, avgHr: 134 },
      { lapIndex: 3, distance: 83479, time: 210.82, avgPace: 252.55, avgHr: 162 },
      { lapIndex: 4, distance: 12923, time: 90.0, avgPace: 696.43, avgHr: 158 },
      { lapIndex: 5, distance: 41374, time: 102.77, avgPace: 248.39, avgHr: 156 },
    ] },
  ],
});

export const hrv = "Sleep HRV — 2026-12-08 to 2026-12-14\n========================\nNote: dates are wake-up days (each value comes from the night that ended that morning).\n\nHRV Assessment — Last 7 days\n========================\n\n2026-12-13:\n  HRV Avg: 66 ms — Normal\n  Normal Range: 60 - 80 ms\n  Baseline: 70 ms\n2026-12-12:\n  HRV Avg: 67 ms — Normal\n  Normal Range: 60 - 80 ms\n  Baseline: 70 ms\n2026-12-10:\n  HRV Avg: 66 ms — Normal\n  Normal Range: 61 - 81 ms\n  Baseline: 71 ms\n\nSleep HRV Time Series — Last 7 days\n========================\n\n2026-12-08:\n  timestamp=1796688590, timezone=0, hrv=58 ms, status=4, confidence=100000\n";

export const rhr = "Resting Heart Rate — Last 7 days\n========================\n\n2026-12-13: 56 bpm\n2026-12-12: 51 bpm\n2026-12-11: 51 bpm\n2026-12-10: 53 bpm\n2026-12-09: 50 bpm\n2026-12-08: 50 bpm";
