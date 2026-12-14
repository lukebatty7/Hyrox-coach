# Adaptation: how the plan learns from you

v0.2 adds a feedback loop on top of the fixed plan. Like Runna's Pace Insights, it **suggests and you approve**. Nothing changes on its own, and every change can be undone. Unlike Runna, which only adjusts paces, it can also move deloads, hold progression and re-rate stations.

```
COROS ──► laps · HRV · resting HR · load ratio · activities
            │
            ▼
   scoreWorkout()  ── per session: reps vs target, station times, run after each station
            │
            ▼
   review()  ──►  pace insight · deload forward / credit · hold progression · station re-rating
            │
            ▼
   Insights card  ──►  Apply  ──►  profile + adjustments  ──►  generatePlan()  (deterministic)
```

Code: `packages/engine/src/adaptive.ts`. Tests: `packages/engine/test/adaptive.test.ts`.

## 1. Scoring a session from COROS laps

A structured COROS workout records **one lap per step** (lap group type 2 in `queryActivityLapData`). So a session from the plan lines up 1:1 with its planned steps. If it doesn't (an extra lap press, a skipped rep), `alignLaps()` walks both lists and lets a step skip up to two stray laps. A step fits a lap within ±8% of distance or ±12% of time.

For every paced rep: `ratio = actual pace ÷ target midpoint`.

- **On target:** within the range ±3 s/km.
- **Success:** on target *or faster*. Going too fast is a pace-calibration problem, not a failed session.
- Strides (< 45 s) are ignored.

**Decision:** success ≥ 85% → *progress* · 50–85% → *repeat level* · < 50% → *ease back*.

### Indoor runs

Treadmill and footpod distance drifts. When the logged distance of distance-based reps is >2% off the planned distance (e.g. an "800" logged as 835 m), the session is flagged and its weight drops:

| Session | Weight in pace insights |
|---|---|
| Outdoor | 1 |
| Indoor | ½ |
| Indoor + distance mismatch | ¼ |

### The Hyrox bit: compromise index

Hyrox sessions put each station on the watch as a lap-button step, so laps alternate *run → station → run*. For round *r*:

```
compromise(station r−1) = pace(run r) − pace(run r−1)      [s/km]
```

Comparing with the previous run (rather than the first) isolates the station from accumulated fatigue. Station lap times are scaled to race volume (`time ÷ fraction of race distance`). Only sessions done at race intent (build phase onwards) count towards station ratings, because base-phase circuits are deliberately controlled.

## 2. Pace insight

Uses **threshold-type sessions only** (threshold reps, sub-threshold, 800s, tempo). Race-pace runs inside Hyrox sessions measure station fatigue, not threshold, so they're excluded.

1. Take sessions from the last 28 days, after the date paces were last set (`pacesSetOn`).
2. **Heart-rate guard:** a session that was fast but cost ≥3% more heart rate per unit of speed than your median counts half. So does a session that was slow but unusually cheap on heart rate.
3. Wait until there are ≥ 3 sessions and ≥ 2.0 total weight. Until then the status is *Learning*.
4. Take the weighted median of the session ratios:
   - **Ahead:** median ≤ 0.98 and 2 of the last 3 sessions ≤ 0.985 → threshold faster by `round(|1−r| × T × 0.75)`, clamped to 2–6 s/km.
   - **Running hot:** median ≥ 1.025 and 2 of the last 3 ≥ 1.02 → slower by the same rule.
   - Otherwise **on point**.

The 0.75 damping and the 6 s/km cap stop one great week from over-correcting. Accepting a change sets `pacesSetOn`, so old sessions (run to old targets) can't trigger it again.

**COROS's own threshold** (from its fitness assessment) only prompts when COROS's estimate has moved since you last saw it. Otherwise it would fight a change you accepted from your sessions.

## 3. Progression gating (repeat vs progress)

The plan's default progression is calendar-driven (reps grow through each phase). v0.2 gates it: if this week's threshold or Hyrox session wasn't a *progress* (or was missed), next week **repeats that level** and everything after it shifts one step.

This is implemented as a per-kind lag (`adjustments.hold`) within the phase, so the plan's structure, dates and session ids stay stable. Holds don't cross phase boundaries, and they're never suggested for a week that's becoming a deload.

## 4. Deloads that react

The 3:1 rhythm is now computed by `deloadSchedule()`. It counts weeks since the last deload and resets on any forced or credited week.

**Pull forward** (next week becomes a deload) on any of:

| Signal | Threshold | Source |
|---|---|---|
| Load ratio | > 1.5 on 3 of the last 5 days | COROS training load |
| Sleep HRV | below COROS normal range on 3 of the last 5 mornings | COROS sleep HRV assessment |
| Threshold sessions | last two both ≥ 3% off target | lap scoring |
| Resting HR | last 3 days ≥ 5 bpm above baseline (median of prior days) | COROS RHR |

**Credit** (count this week as the deload) when the planned deload is next week and this week has been light anyway: < 50% of planned time done by day 5, or load ratio < 0.8. That stops you deloading twice in a row after illness or a busy week.

Either way the rhythm restarts, so the following deload lands 4 weeks later. Never in the taper.

## 5. Readiness (daily)

| Status | When |
|---|---|
| Back off | load ratio > 1.5, or HRV below range on 3+ of 5 mornings |
| Caution | resting HR +5 bpm, recovery < 50%, load ratio 1.3–1.5, or 2 key sessions missed |
| Go | otherwise (with a note to build steadily if load ratio < 0.8) |

## 6. Aerobic efficiency

On easy outdoor runs (≥ 20 min, slower than steady pace, not matched to key sessions): `EF = metres per minute ÷ avg HR`. The linear trend over 4 weeks is shown as % change. Rising means the same heart rate buys more pace. It's information only, with no automatic change.

## What it doesn't do (yet)

- No weather, terrain, sleep or fuelling adjustment on individual sessions (Runna has the same limitation).
- Station ratings scale linearly from partial volumes. Half sims and the full sim are the most trustworthy samples.
- Strength progression (double progression) needs per-set logging. COROS strength-mode laps may provide it; that's the next step.
- Thresholds (1.5 load ratio, 3/5 HRV days, 85% success) are sensible starting points, not fitted to you. With a season of data they could be tuned, e.g. by fitting a fitness–fatigue model to your sim results.
