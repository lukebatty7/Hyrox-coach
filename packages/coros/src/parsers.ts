import { parsePace, type ActivityLite } from "@hyrox-coach/engine";

/**
 * The COROS MCP tools return human-readable text, not JSON. These parsers
 * turn that text into typed data. Fixtures in test/fixtures are real (redacted)
 * responses.
 */

/** Accepts a raw string, an MCP CallToolResult, or a JSON-encoded string. */
export function extractText(payload: unknown): string {
  if (payload == null) return "";
  if (typeof payload === "string") {
    const t = payload.trim();
    if (t.startsWith('"')) { try { return JSON.parse(t) as string; } catch { /* fall through */ } }
    return payload;
  }
  const p = payload as { content?: { type: string; text?: string }[]; text?: string; structuredContent?: unknown };
  if (Array.isArray(p.content)) return p.content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
  if (typeof p.text === "string") return p.text;
  if (p.structuredContent) return JSON.stringify(p.structuredContent);
  return JSON.stringify(payload);
}

/** "21:53" → 1313, "1:41:39" → 6099 */
export function parseClock(t: string): number | undefined {
  const parts = t.trim().split(":").map(Number);
  if (parts.some(Number.isNaN) || parts.length < 2) return undefined;
  return parts.reduce((a, n) => a * 60 + n, 0);
}

export interface FitnessOverview {
  vo2max?: number;
  runningLevel?: number;
  thresholdPaceSec?: number;
  predictions: { fiveK?: number; tenK?: number; half?: number; marathon?: number };
}

export function parseFitness(raw: unknown): FitnessOverview {
  const t = extractText(raw);
  const num = (re: RegExp) => { const m = re.exec(t); return m ? Number(m[1]) : undefined; };
  const clock = (re: RegExp) => { const m = re.exec(t); return m ? parseClock(m[1]) : undefined; };
  const tp = /Threshold Pace:\s*([\d:]+)/i.exec(t);
  return {
    vo2max: num(/VO2max:\s*(\d+(?:\.\d+)?)/i),
    runningLevel: num(/Running Level:\s*(\d+(?:\.\d+)?)/i),
    thresholdPaceSec: tp ? parsePace(tp[1]) : undefined,
    predictions: {
      fiveK: clock(/5 ?km Prediction:\s*([\d:]+)/i),
      tenK: clock(/10 ?km Prediction:\s*([\d:]+)/i),
      half: clock(/Half Marathon Prediction:\s*([\d:]+)/i),
      marathon: clock(/(?<!Half )Marathon Prediction:\s*([\d:]+)/i),
    },
  };
}

export interface LoadDay { date: string; comment?: string; shortTerm?: number; longTerm?: number; ratio?: number }

export function parseTrainingLoad(raw: unknown): LoadDay[] {
  const t = extractText(raw);
  const out: LoadDay[] = [];
  const re = /(\d{4}-\d{2}-\d{2})\s*\n([\s\S]*?)(?=\n\s*\d{4}-\d{2}-\d{2}\s*\n|$)/g;
  for (const m of t.matchAll(re)) {
    const body = m[2];
    const n = (r: RegExp) => { const x = r.exec(body); return x ? Number(x[1]) : undefined; };
    out.push({
      date: m[1],
      comment: /Comment:\s*(.+)/.exec(body)?.[1]?.trim(),
      shortTerm: n(/Short-Term Load:\s*([\d.]+)/),
      longTerm: n(/Long-Term Load:\s*([\d.]+)/),
      ratio: n(/Load Ratio:\s*([\d.]+)/),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface Recovery { pct?: number; level?: string; fullRecoveryHours?: number }

export function parseRecovery(raw: unknown): Recovery {
  const t = extractText(raw);
  const pct = /Recovery:\s*(\d+)\s*%/i.exec(t);
  const lvl = /Level:\s*(.+)/i.exec(t);
  const hrs = /Full Recovery:\s*([\d.]+)\s*h/i.exec(t);
  return { pct: pct ? Number(pct[1]) : undefined, level: lvl?.[1].trim(), fullRecoveryHours: hrs ? Number(hrs[1]) : undefined };
}

export interface CorosActivity extends ActivityLite {
  sportName: string;
  avgPaceSec?: number;
  avgHr?: number;
}

export function parseSportRecords(raw: unknown): CorosActivity[] {
  const t = extractText(raw);
  const out: CorosActivity[] = [];
  const re = /^\s*\d+\.\s+(.+?)\s+—\s+(\d{4}-\d{2}-\d{2})\s*$([\s\S]*?)(?=^\s*\d+\.\s+.+?\s+—\s+\d{4}-\d{2}-\d{2}\s*$|(?![\s\S]))/gm;
  for (const m of t.matchAll(re)) {
    const body = m[3];
    const sport = /SportType:\s*(\d+)/.exec(body);
    const dur = /Duration:\s*([\d:]+)/.exec(body);
    const dist = /Distance:\s*([\d.]+)\s*km/.exec(body);
    const pace = /Average Pace:\s*([\d:]+)\s*\/km/.exec(body);
    const hr = /Avg HR:\s*(\d+)/.exec(body);
    const label = /LabelId:\s*(\d+)/.exec(body);
    const name = /Location:\s*(.+)/.exec(body);
    out.push({
      date: m[2],
      sportName: m[1].trim(),
      sportType: sport ? Number(sport[1]) : 65535,
      name: name?.[1].trim(),
      durationSec: dur ? parseClock(dur[1]) : undefined,
      distanceKm: dist ? Number(dist[1]) : undefined,
      avgPaceSec: pace ? parsePace(pace[1]) : undefined,
      avgHr: hr ? Number(hr[1]) : undefined,
      labelId: label?.[1],
    });
  }
  return out;
}

/** Average running km/week over the activities given (default 4 weeks). */
export function weeklyRunKm(acts: CorosActivity[], weeks = 4): number {
  const km = acts.filter((a) => a.sportType >= 100 && a.sportType <= 103).reduce((s, a) => s + (a.distanceKm ?? 0), 0);
  return Math.round((km / weeks) * 10) / 10;
}
