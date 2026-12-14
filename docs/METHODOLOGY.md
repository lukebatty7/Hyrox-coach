# Training methodology

How Hyrox Coach turns published Elite 15 training into rules an age-grouper can follow. Every rule below is implemented in `packages/engine` and covered by tests.

> Elite athletes train 20–27 h a week, twice a day. We copy the **structure** (what goes where, how hard, in what order), not the volume. A 6-day plan here peaks around 6 h/week.

## 1. What the elites actually do

| Athlete / coach | What they do | Source |
|---|---|---|
| Alexander Rončević (world champion) & coach Tiago Lousa | Focus on threshold over VO2max. Lousa ranks threshold as the key performance marker for Hyrox, 10K and half-marathon-length efforts. Tempo staple: 10–12 km just quicker than Hyrox race pace. Pre-race blocks mix race-pace threshold, fast intervals under fatigue and Hyrox-specific workouts. | [Red Bull: VO2max vs threshold](https://www.redbull.com/us-en/vo2-max-vs-threshold-training-for-hyrox), [Red Bull: Rončević's secrets](https://www.redbull.com/us-en/alexander-roncevic-hyrox-training-secrets), [AOL/Men's Fitness](https://www.aol.com/hyrox-champion-alexander-roncevic-reveals-163822750.html) |
| Jake Dearden | Two strength sessions a week in build and race-specific phases (heavy, traditional lifts). For a 4–5 day week: one compromised Hyrox session, one threshold session of 800 m efforts, one long easy run of 90+ min. | [Red Bull: how pros balance running and lifting](https://www.redbull.com/gb-en/hyrox-pros-running-lifting-training-tips) |
| Hidde Weersma | 70–80 km/week. Two key sessions a week and make sure they go well. Gym sessions shorten as the race approaches. | same |
| Lucy Procter | Running is 40–50% of weekly training hours. | same |
| Wietrzyk, Weersma, Dahmen, Ryan, Meier, Botterill | Seven published weekly schedules: run quality first in the day, stations and strength later. Hard running and hard Hyrox work are never on consecutive days. Station work never comes before a quality run on the same day. Strength sits on easy days. Recovery slots are filled with easy bike or erg. | [the5krunner: how the pros train](https://the5krunner.com/2026/06/16/hyrox-elite-training-schedules/) |
| Matt Fitzgerald (coach) | Athletes spend about half of race time running, so about half of training time should be running. | [TrainingPeaks](https://www.trainingpeaks.com/blog/why-a-hyrox-race-is-an-endurance-competition/) |
| Elite S&C coach (elitefts) | A simulation is a test, not a training stimulus. Weekly sims pile up fatigue without adaptation. | [elitefts: Conjugate for HYROX](https://elitefts.com/blogs/training/conjugate-for-hyrox-why-organization-beats-volume) |

## 2. Rules the engine enforces

| # | Rule | Where |
|---|---|---|
| R1 | **Threshold first.** One threshold run per week in the freshest slot (Tue). Progresses 1 km reps → sub-threshold 6-min reps / 800s → tempo and 2×(4×1 km). | `library.ts › threshold()` |
| R2 | **Two key sessions, never back to back.** Threshold run plus Hyrox session, with ≥1 easy day between. | `planner.ts › TEMPLATES`, test *never puts the two key sessions on consecutive days* |
| R3 | **Run on tired legs.** Base: aerobic circuits at 40% station volume. Build: compromised 1 km × 4–6 at race pace, stations 40→60%. Specific: alternating half sims (stations 1–4 / 5–8) at full race volume. | `library.ts › compromised()` |
| R4 | **Train your weaknesses.** Stations you rate 1–2 appear twice in the rotation, weakest first. | `stations.ts › weaknessRotation()` |
| R5 | **Strength on easy days.** Mon (legs + engine) and Fri (pull + carry). Heavy in base, then strength-endurance, then maintenance, then primers. | `library.ts › strength()` |
| R6 | **Easy means easy.** Long and easy runs are prescribed by HR Zone 2, not pace. Long run builds 60 → 90 min (scaled to current mileage). | `library.ts › long(), easy()` |
| R7 | **Sims are tests.** One full simulation ~3 weeks before race week, never in a deload. | `planner.ts › fullSimWeek` |
| R8 | **3:1 loading.** Every 4th week is a deload (~30% less volume, technique-focused Hyrox day). | `planner.ts › isDeload` |
| R9 | **Taper 2 weeks.** Keep intensity, cut volume ~35–50%. Race week: primer, openers two days out, shakeout the day before. | `planner.ts`, `library.ts` |
| R10 | **Start where you are.** Athletes under 30 km/week start below the template and ramp to it by ~60% of the block. | `planner.ts › volAt()` |

Sub-threshold 6-minute reps (Norwegian-style) aren't attributed to a specific Hyrox athlete. They're a common endurance-coaching way to bank threshold volume at low fatigue cost, so the compromised session 48 h later isn't compromised by the wrong thing.

## 3. Periodisation

Weeks from start to race week are split: **taper** 2 (1 if under 10 weeks), **race-specific** ~25%, **build** ~35%, **base** the rest.

Example: 19 weeks to HYROX London Olympia (24 Apr 2027) → base 1–5, build 6–12, specific 13–17, taper 18–19. Run volume 29 → 45 km/week, 4.7 → 6.2 h/week.

## 4. Pace zones

Everything anchors to lactate-threshold pace **T** (from the COROS fitness assessment):

| Zone | Multiplier of T | T = 4:34 |
|---|---|---|
| Easy / long | 1.25–1.42 (or HR Z2) | 5:43–6:29 |
| Steady | 1.14–1.22 | 5:12–5:34 |
| Hyrox race pace | 1.07–1.11 | 4:53–5:04 |
| Tempo | 1.03–1.06 | 4:42–4:50 |
| Threshold | 0.985–1.015 | 4:30–4:38 |
| Strides | 0.88–0.93 | 4:01–4:15 |

If COROS reports a threshold change of ≥3 s/km, the app offers to re-pace the remaining plan.

## 5. Stations

Race standards (Open men = Pro women): sled push 152 kg, sled pull 103 kg, farmers 2×24 kg, lunges 20 kg, wall balls 6 kg. Pro men: 202 / 153 / 2×32 / 30 / 9 kg. Open women: 102 / 78 / 2×16 / 10 / 4 kg ([Red Bull](https://www.redbull.com/gb-en/hyrox-weights-overview)).

Doses are a fraction of race volume, rounded to race-legal steps (12.5 m sled lanes, 50 m on ergs, 5 wall balls). Missing kit gets a substitution (no sled → heavy lunges and jump squats).

## 6. Adaptation (the Runna bit)

Full detail in [ADAPTATION](ADAPTATION.md): lap scoring, pace insights, progression gating, reactive deloads, station re-rating. In short, from COROS each day:

- **Load ratio** (short-/long-term): >1.5 back off, 1.3–1.5 hold, <0.8 ramp up without chasing missed sessions. The bands follow common acute:chronic workload guidance.
- **Recovery %** <50 → do key sessions at the slow end of the range or move them.
- **Missed key sessions** ≥2 in 7 days → repeat the week's key work rather than progressing.
- **Activities** auto-tick planned sessions (same day, compatible sport).

## 7. Finish estimate

8 × 1 km at race pace + 2% drift, plus station benchmarks scaled by your ratings, plus ~7 min roxzone. It's a planning number with a ±5% range, not a prediction. The full sim is where it becomes real.

## Caveats

This is a training tool, not medical advice. The ratios and benchmarks are sensible starting points that the athlete's own data should override.
