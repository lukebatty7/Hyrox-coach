import type { Dow } from "./types.js";

const DAY = 86_400_000;

/** Parse yyyy-mm-dd as a UTC date (no timezone drift). */
export function parseISO(d: string): Date {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

export function toISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  return toISO(new Date(parseISO(iso).getTime() + n * DAY));
}

/** Monday = 0 … Sunday = 6 */
export function dowOf(iso: string): Dow {
  return ((parseISO(iso).getUTCDay() + 6) % 7) as Dow;
}

export function mondayOf(iso: string): string {
  return addDays(iso, -dowOf(iso));
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / DAY);
}

/** COROS uses yyyyMMdd */
export function toCorosDate(iso: string): string {
  return iso.replaceAll("-", "");
}

export const DOW_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
