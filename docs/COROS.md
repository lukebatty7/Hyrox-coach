# Getting workouts onto a COROS watch

## Routes compared

| Route | Auth | Runs | Strength / stations | Status here |
|---|---|---|---|---|
| **COROS MCP via Claude's connector** | Claude handles OAuth | ✅ create, schedule, plans | ❌ run, bike, trail only | **Used by the PoC** (`claude.use("mcp")`) and the MCP server |
| COROS MCP direct (`mcp.coros.com/mcp`) | OAuth 2.0, self-service | ✅ | ❌ | `packages/coros/src/client.ts`. Untested: COROS doesn't document whether third-party clients can register dynamically |
| intervals.icu bridge | API key | ✅ (intervals.icu is a COROS partner) | ❌ strength doesn't sync to COROS | `packages/intervals` |
| COROS Partner API | Client ID/secret after review | ✅ | ✅ plans and workouts | Needs an application; built for platforms like Runna or TrainingPeaks |
| TrainingPeaks → COROS | Partner sync | ✅ | ✅ structured strength syncs | No open API for personal apps |
| Terra Planned Workouts API | Paid | ✅ | ? | Possible later |

**Decision:** COROS MCP for everything run-based (including compromised sessions, see below). Strength stays in the app until a strength-capable route exists. The gap is real: COROS's own MCP tool docs say structured workouts are running, cycling and trail only.

Sources: [COROS MCP](https://github.com/coroslab/COROS-MCP), [Terra on the COROS API](https://tryterra.co/blog/how-does-the-coros-api-work), [COROS Partner API](https://support.coros.com/hc/en-us/articles/53181766856724), [intervals.icu → COROS via API](https://forum.intervals.icu/t/planned-workout-re-uploaded-to-coros-after-activity-sync-breaking-coros-plan-activity-link/133784), [intervals.icu strength not syncing](https://forum.intervals.icu/t/how-to-build-a-weight-training-workout/50092), [TrainingPeaks ↔ COROS](https://help.trainingpeaks.com/hc/en-us/articles/360041756752).

## Mapping a session to a COROS workout

`packages/coros/src/mapper.ts`

| Engine step | COROS section |
|---|---|
| warmup | `sectionType 1`, time target, HR zone 2 |
| run with pace | `sectionType 2`, distance or time target, `intensityType 2` absolute pace range (s/km) |
| run by feel | `sectionType 2`, time target, `intensityType 1` HR zone |
| recover jog | `sectionType 3`, time, HR zone 1 |
| **station** | `sectionType 2`, **free mode** (`targetType 4`): press lap when done. Broad 70–110% LTHR band so the watch doesn't nag |
| cooldown | `sectionType 4`, time, HR zone 1 |
| block × N | `intervalGroup` with `repeats: N` (max 20, no nesting, only types 2/3 inside) |

So a compromised session runs on the watch as: warm-up → [1 km @ 4:53–5:04 → open station step] × 5 → cool-down, with the station for each round listed in the workout description.

`validateCourse()` mirrors the COROS schema rules (intensity formats, ranges, group constraints) and runs over every session of a generated plan in CI.

## Limits to design around

- Dates from today to **today + 90 days** only.
- **No delete or move** through MCP. Re-sending creates duplicates, so the app records what it has sent and also checks the COROS calendar by name before sending.
- Training plans: 4–16 weeks, start within 14 days (`trainingPlanArgs()` builds one; the app sends single workouts instead so it can stay in sync week by week).
- Responses are **human-readable text**, not JSON. `parsers.ts` handles fitness, load, recovery and activity lists; fixtures are real responses.
- No webhooks: poll on open (the PoC uses `watchTool`, which caches and refreshes).

## Sport codes used for matching

Runs 100–103 · gym cardio 400 · strength 402 · hybrid fitness 1200 · indoor row 701 · bikes 200/201.
