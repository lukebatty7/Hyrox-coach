# Hyrox Coach: product & technical plan

**Goal:** a Runna-style coach for Hyrox. Pick a race, tell it where you're weak, and it builds a periodised plan from how Elite 15 athletes train, reads your COROS data to adapt, and puts the sessions on your watch.

## 1. What "Runna for Hyrox" means

| Runna does | Hyrox Coach v0.1 | Later |
|---|---|---|
| Race-goal onboarding | Race picker (UK 2027 events), division, days/week, long-run day, threshold + weekly km (auto-filled from COROS), 8 station ratings, kit available | Goal time input, previous race splits import |
| Periodised plan | Base → build → specific → taper, 3:1 deloads, full sim 3 weeks out | Multi-race seasons, Doubles mode |
| Paces from fitness | Zones anchored to COROS threshold pace; re-pace prompt when it moves ≥3 s/km | Station targets from logged splits |
| Today / week view | Today card, readiness, week list with ticks | Drag to move a session (with rule checks) |
| Workouts on the watch | One tap: week's runs → COROS calendar (structured, with lap-button station steps) | Strength via a partner route |
| Completion tracking | Auto-match COROS activities by day and sport; manual tick | Planned-vs-actual compliance score per session |
| Adapts to you | Load ratio / recovery / missed-key-session rules | Weekly auto-adjust (repeat week, trim volume) |
| Race prediction | Planning estimate with station breakdown | Fit to your sim splits; race-day pacing card |

## 2. Architecture

```mermaid
flowchart LR
  subgraph Claude["Claude (today)"]
    A[PoC artifact<br/>apps/web] -- "claude.use('mcp')" --> CC[COROS connector]
    CL[Claude chat] --> HM[hyrox-coach MCP server<br/>packages/mcp-server]
    CL --> CC
  end
  CC --> CM[(COROS MCP<br/>mcp.coros.com)]
  CM --> W[[COROS app → watch]]
  subgraph Core["Shared core"]
    E[engine<br/>plan · zones · stations · adapt]
    M[coros<br/>mapper · validator · parsers · sync]
    I[intervals<br/>bridge]
  end
  A --- E & M
  HM --- E & M & I
  HM -. "OAuth (optional)" .-> CM
  I -. "API key (optional)" .-> IC[(intervals.icu)] --> W
```

- **`packages/engine`**: pure TypeScript, no I/O. Deterministic: same profile, same plan. So we store only the profile and progress, never the plan itself.
- **`packages/coros`**: maps sessions to COROS workout JSON, validates against COROS's schema rules, parses COROS's text responses, and wraps sync/push behind a `CorosGateway` interface so the same code runs in the artifact, the MCP server, or a worker.
- **`packages/mcp-server`**: exposes the coach to Claude. With the COROS connector also on, Claude can run the loop: read fitness → re-pace → get week → send runs.
- **`apps/web`**: one self-contained HTML file built with esbuild, published as a Claude artifact. Uses the artifact's per-user database for profile/progress and the COROS connector for data and pushes.

### Data model

```
profile   { raceDate, raceName, division, sex, daysPerWeek, longRunDay,
            thresholdPaceSec, weeklyRunKm, stationRatings{8}, equipment{4}, startDate }
progress  { done: { sessionId: { at } }, pushed: { sessionId: date } }
```

Session ids are stable (`w7-d3-compromised`), so progress survives a re-pace. A rebuild that changes days/week drops ticks on sessions that no longer exist. That's acceptable for v0.1.

## 3. Roadmap

### v0.1 PoC (this repo)
- [x] Plan engine + 27 tests
- [x] COROS mapper, validator, parsers, push with de-duplication
- [x] MCP server (stdio) for Claude Desktop / Claude Code
- [x] intervals.icu bridge (optional)
- [x] Runna-style artifact: setup, today, plan, progress, send-to-watch

### v0.2 Coach loop ([ADAPTATION](ADAPTATION.md))
- [x] Score every key session from COROS laps: reps vs target, station times, run after each station
- [x] Pace insights (Runna-style, threshold work only, HR-guarded, indoor down-weighted, evidence resets on change)
- [x] Progression gating: repeat a level that didn't land, or a missed key session
- [x] Reactive deloads: pull forward on load / HRV / resting HR / slow key sessions; credit de-facto easy weeks
- [x] Station re-rating and per-station compromise from real splits → rotation and finish estimate
- [x] Readiness uses HRV and resting HR; aerobic efficiency trend
- [x] Insights card with apply / not now / undo; MCP `score_workout`, `review`, `apply_suggestion`

### v0.2.x
- Pull HR zones and LTHR from COROS so HR-based steps use the athlete's own zones.
- Move a session to another day, with the R2/R5 rules checked live.
- Strength double progression from COROS strength-mode laps.

### v0.3 Strength on the watch
- Apply for the COROS Partner API (strength workouts and plans are in scope there), or evaluate Terra's Planned Workouts API.
- Until then: strength stays in-app and is recorded with the watch's Strength mode (auto-ticks).

### v0.4 Standalone
- PWA (same engine) + Postgres, deployed on Azure Container Apps or k3s via Terraform + GitHub Actions.
- Hourly sync worker using the direct COROS OAuth client (once COROS confirms third-party registration) or the Partner API.
- Push notifications: "today's session", "load ratio spiking".

### v1
- Race-day card: target splits per run and station, roxzone budget.
- Post-race breakdown vs plan; next-block recommendation.
- Doubles / relay modes.

## 4. Risks & open questions

| Risk | Mitigation |
|---|---|
| COROS MCP can't create strength workouts | Clear in-app messaging; partner-route spike in v0.3 |
| COROS MCP can't delete/move | Never push twice (stored + calendar check); push a week at a time, not the whole block |
| Text response format changes | Tolerant regex parsers + real fixtures in CI |
| Direct OAuth for third-party apps unconfirmed | Claude connector path works today; direct client is optional |
| Benchmarks/estimates are generic | Labelled as planning numbers; replaced by measured station splits (v0.2) |
| Over-reaching while ramping | Starts at current km/week; readiness rules key off COROS load ratio |

## 5. Running it

See the [README](../README.md).
