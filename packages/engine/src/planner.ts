import { addDays, daysBetween, dowOf, mondayOf } from "./dates.js";
import {
  compromised, easy, ergRecovery, estimateBlocks, long, raceDay, shakeout, strength, threshold,
  type Ctx, type SessionDraft,
} from "./library.js";
import { estimateFinish } from "./estimate.js";
import { paceZones } from "./zones.js";
import type { Adjustments, AthleteProfile, Dow, KeyKind, PhaseId, PhaseSpan, Plan, Session, Week } from "./types.js";

export const ENGINE_VERSION = "0.2.0";

type Slot = "threshold" | "compromised" | "long" | "easy" | "strengthA" | "strengthB" | "strengthFull" | "erg";

/**
 * Weekly templates. Rules taken from published Elite 15 weeks (METHODOLOGY.md §3):
 *  - two key sessions (threshold run + Hyrox-specific), never on consecutive days
 *  - strength on easy/non-quality days, never before a key run on the same day
 *  - long aerobic run at the weekend, recovery slots filled with bike/erg
 */
export const TEMPLATES: Record<4 | 5 | 6 | 7, Partial<Record<Dow, Slot>>> = {
  4: { 1: "threshold", 3: "strengthFull", 5: "compromised", 6: "long" },
  5: { 0: "strengthA", 1: "threshold", 3: "compromised", 4: "strengthB", 6: "long" },
  6: { 0: "strengthA", 1: "threshold", 2: "easy", 3: "compromised", 4: "strengthB", 6: "long" },
  7: { 0: "strengthA", 1: "threshold", 2: "easy", 3: "compromised", 4: "strengthB", 5: "erg", 6: "long" },
};

export const FOCUS: Record<PhaseId, string> = {
  base: "Aerobic engine + strength foundation",
  build: "Threshold up, compromised running in",
  specific: "Race-specific: half sims, race pace on tired legs",
  taper: "Freshen up: keep intensity, drop volume",
};

export function phaseSpans(n: number): PhaseSpan[] {
  const taper = n >= 10 ? 2 : 1;
  let specific = Math.max(2, Math.round(n * 0.25));
  let build = Math.max(1, Math.round(n * 0.35));
  let base = n - taper - specific - build;
  while (base < 1 && build > 1) { build--; base++; }
  while (base < 1 && specific > 1) { specific--; base++; }
  const spans: PhaseSpan[] = [];
  let w = 0;
  for (const [id, len] of [["base", base], ["build", build], ["specific", specific], ["taper", taper]] as const) {
    if (len > 0) spans.push({ id, startWeek: w, endWeek: w + len - 1 });
    w += len;
  }
  return spans;
}

/**
 * 3:1 rhythm that reacts to adjustments: a forced deload or a credited
 * (de-facto) easy week resets the count, so the next deload lands 4 weeks later.
 * Never in the taper or the week before it.
 */
export function deloadSchedule(n: number, taperStart: number, adj: Adjustments = {}): Set<number> {
  const forced = new Set((adj.forceDeload ?? []).map((w) => w - 1));
  const credited = new Set((adj.creditDeload ?? []).map((w) => w - 1));
  const out = new Set<number>();
  let since = 0;
  for (let w = 0; w < n; w++) {
    const allowed = w > 0 && w < taperStart - 1;
    const deload = allowed && (forced.has(w) || (since >= 3 && !credited.has(w)));
    if (deload) out.add(w);
    since = deload || credited.has(w) ? 0 : since + 1;
  }
  return out;
}

function templateFor(p: AthleteProfile): Partial<Record<Dow, Slot>> {
  const t = { ...TEMPLATES[p.daysPerWeek] };
  if (p.longRunDay === 5) { const sat = t[5]; t[5] = t[6]; t[6] = sat; if (!t[6]) delete t[6]; if (!t[5]) delete t[5]; }
  return t;
}

function draftFor(slot: Slot, c: Ctx): SessionDraft {
  switch (slot) {
    case "threshold": return threshold(c);
    case "compromised": return compromised(c);
    case "long": return long(c);
    case "easy": return easy(c);
    case "strengthA": return strength(c, "A");
    case "strengthB": return strength(c, "B");
    case "strengthFull": return strength(c, "Full");
    case "erg": return ergRecovery(c);
  }
}

export function generatePlan(p: AthleteProfile, adj: Adjustments = {}): Plan {
  const start = p.startDate;
  const firstMonday = mondayOf(start);
  const raceMonday = mondayOf(p.raceDate);
  const n = Math.floor(daysBetween(firstMonday, raceMonday) / 7) + 1;
  if (n < 4) throw new Error("Race is less than 4 weeks away: too soon for a structured block.");
  if (n > 30) throw new Error("Race is more than 30 weeks away: pick a nearer race or start later.");

  const z = paceZones(p.thresholdPaceSec);
  const phases = phaseSpans(n);
  const phaseOf = (w: number) => phases.find((s) => w >= s.startWeek && w <= s.endWeek)!;
  const taperStart = phases.find((s) => s.id === "taper")!.startWeek;
  const deloads = deloadSchedule(n, taperStart, adj);
  const isDeload = (w: number) => deloads.has(w);
  // Held progression: each hold of a kind inside the phase delays that kind by one step.
  const lag = (kind: KeyKind, w: number, phaseStart: number) =>
    (adj.hold ?? []).filter((h) => h.kind === kind && h.week - 1 > phaseStart && h.week - 1 <= w).length;
  const fullSimWeek = [n - 4, n - 5, n - 3].find((w) => w >= 0 && phaseOf(w)?.id === "specific" && !isDeload(w));
  // Low-mileage athletes start below the template and ramp to it by ~60% of the block;
  // higher-mileage athletes keep their extra volume throughout.
  const volStart = Math.min(1.3, Math.max(0.75, p.weeklyRunKm / 30));
  const volAt = (w: number) => volStart + (Math.max(1, volStart) - volStart) * Math.min(1, w / (n * 0.6));
  const template = templateFor(p);
  const raceDow = dowOf(p.raceDate);

  const weeks: Week[] = [];
  for (let w = 0; w < n; w++) {
    const span = phaseOf(w);
    const len = span.endWeek - span.startWeek + 1;
    const ctx: Ctx = {
      p, z, phase: span.id,
      prog: len > 1 ? (w - span.startWeek) / (len - 1) : 1,
      alt: w - span.startWeek,
      deload: isDeload(w),
      vol: span.id === "taper" ? volAt(w) * 0.8 : volAt(w),
      taperWeek: span.id === "taper" ? (w === n - 1 ? 2 : 1) : undefined,
      fullSim: w === fullSimWeek,
    };
    const monday = addDays(firstMonday, w * 7);

    let drafts: [Dow, SessionDraft][];
    if (w === n - 1) {
      const plan: [number, () => SessionDraft][] = [
        [raceDow - 6, () => strength(ctx, "Full")],
        [raceDow - 5, () => easy(ctx)],
        [raceDow - 4, () => compromised(ctx)],
        [raceDow - 2, () => threshold(ctx)],
        [raceDow - 1, () => shakeout(ctx)],
        [raceDow, () => raceDay(ctx)],
      ];
      drafts = plan.filter(([d]) => d >= 0).map(([d, f]) => [d as Dow, f()]);
    } else {
      drafts = (Object.entries(template) as [string, Slot][]).map(([d, slot]) => {
        if (slot !== "threshold" && slot !== "compromised") return [Number(d) as Dow, draftFor(slot, ctx)];
        const idx = Math.max(0, w - span.startWeek - lag(slot, w, span.startWeek));
        const kctx: Ctx = { ...ctx, alt: idx, prog: len > 1 ? idx / (len - 1) : 1 };
        return [Number(d) as Dow, draftFor(slot, kctx)];
      });
    }

    const sessions: Session[] = drafts
      .map(([dow, d]) => {
        const date = addDays(monday, dow);
        const est = estimateBlocks(d.blocks, z);
        return { ...d, id: `w${w + 1}-d${dow}-${d.kind}`, date, dow, week: w + 1, phase: span.id,
          estMinutes: est.minutes, runKm: est.runKm } satisfies Session;
      })
      .filter((s) => s.date >= start)
      .sort((a, b) => a.dow - b.dow);

    weeks.push({
      index: w + 1,
      startDate: monday,
      phase: span.id,
      focus: ctx.deload
        ? (adj.forceDeload ?? []).includes(w + 1) ? "Deload, pulled forward: recover, then rebuild" : "Deload: absorb the last three weeks"
        : w === n - 1 ? "Race week" : FOCUS[span.id],
      deload: ctx.deload,
      sessions,
      runKm: Math.round(sessions.reduce((a, s) => a + s.runKm, 0)),
      hours: Math.round((sessions.reduce((a, s) => a + s.estMinutes, 0) / 60) * 10) / 10,
    });
  }

  return { profile: p, zones: z, phases, weeks, estimate: estimateFinish(p, z), adjustments: adj, engineVersion: ENGINE_VERSION };
}

export function allSessions(plan: Plan): Session[] {
  return plan.weeks.flatMap((w) => w.sessions);
}

export function weekForDate(plan: Plan, iso: string): Week | undefined {
  const monday = mondayOf(iso);
  return plan.weeks.find((w) => w.startDate === monday);
}
