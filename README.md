# Hyrox Coach

A Runna-style training planner for Hyrox, built on how Elite 15 athletes structure their weeks. It reads your COROS data to adapt and sends sessions to your COROS watch.

<p>
  <img src="docs/img/today.png" width="200" alt="Today view">
  <img src="docs/img/session.png" width="200" alt="Compromised session">
  <img src="docs/img/insights.png" width="200" alt="Insights">
  <img src="docs/img/result.png" width="200" alt="Session result">
</p>

- **Plan engine:** base → build → race-specific → taper, 3:1 deloads, two key sessions a week never back to back, threshold-first running, compromised work weighted to your weakest stations, one full sim ~3 weeks out. See [METHODOLOGY](docs/METHODOLOGY.md).
- **COROS in:** threshold pace, VO2max, load ratio, recovery and activities pulled through COROS's MCP server; sessions auto-tick when you train.
- **Watch out:** runs and compromised sessions become structured COROS workouts. Each station is an open lap-button step, so the watch walks you through *1 km @ race pace → station → 1 km…*. See [COROS](docs/COROS.md).
- **Adapts like Runna, but for Hyrox:** every key session is scored from COROS laps. Pace updates when you're consistently ahead or behind; progression holds when a session didn't land; deloads move with load ratio, HRV and resting HR; station ratings come from your real splits, including how much each station slows your next km. Suggestions only, with undo. See [ADAPTATION](docs/ADAPTATION.md).
- **Claude-native:** the PoC runs as a Claude artifact using your COROS connector; the MCP server lets Claude act as the coach.

## Layout

```
packages/engine      plan generator, zones, stations, estimator, readiness (pure TS)
packages/coros       session → COROS workout mapper + validator, response parsers, sync/push, OAuth MCP client
packages/intervals   optional intervals.icu bridge
packages/mcp-server  hyrox-coach MCP server (stdio)
apps/web             single-file PoC app (esbuild → dist/index.html)
docs/                PLAN, METHODOLOGY, COROS
```

## Quick start

```bash
npm install
npm test            # 48 tests: engine rules, adaptation, COROS schema validation, parsers
npm run build       # typecheck + build packages + apps/web/dist/index.html
```

### Use it from Claude (Desktop / Code)

Turn on the COROS connector in Claude, then add the coach:

```json
{
  "mcpServers": {
    "hyrox-coach": { "command": "node", "args": ["/path/to/hyrox-coach/packages/mcp-server/dist/index.js"] }
  }
}
```

Then ask: *"Build my Hyrox plan for London Olympia on 24 April from my COROS fitness, and send this week's runs to my watch."*
Weekly: *"Score my key sessions from this week and run a review."*

Optional env for the MCP server:

| Variable | Effect |
|---|---|
| `HYROX_COROS_DIRECT=1` | adds `push_week_to_coros` using a direct OAuth connection to COROS MCP |
| `COROS_MCP_URL` | regional endpoint, default `https://mcpeu.coros.com/mcp` |
| `INTERVALS_ATHLETE_ID`, `INTERVALS_API_KEY` | adds `push_week_to_intervals` |

### Web PoC

`apps/web/dist/index.html` is self-contained. Opened in Claude as an artifact it uses the COROS connector and saves to your account. Opened locally it works without COROS and saves to `localStorage`.

## Status

v0.2: plan engine + adaptive coaching loop. See the [roadmap](docs/PLAN.md#3-roadmap). The main gap: COROS's MCP can't create strength workouts, so strength and station-only sessions stay in the app for now.

Not medical advice. Train sensibly.
