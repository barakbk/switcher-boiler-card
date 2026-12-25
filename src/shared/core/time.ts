import type { HassEntityState } from "./types";

/**
 * Seconds until the boiler turns off, from the Switcher's `shutdown_time` sensor (a timestamp).
 * null when the sensor has no time (boiler off), is unavailable, or can't be parsed.
 * Never negative: a time in the past (clock drift, a late update) counts as 0.
 */
export function remainingSeconds(shutdown: HassEntityState | undefined, nowMs: number): number | null {
  if (!shutdown) return null;
  const t = Date.parse(shutdown.state);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.round((t - nowMs) / 1000));
}

/** "37:05" under an hour, "1:02:03" from an hour up. */
export function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** Minutes → "HH:MM", the format `switcher_kis.set_auto_off` takes. */
export function minutesToHHMM(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** "HH:MM" or "HH:MM:SS" → minutes since midnight; null if invalid. "24:00" is allowed (end of day). */
export function hhmmToMinutes(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = m[3] === undefined ? 0 : Number(m[3]);
  if (min > 59 || sec > 59) return null;
  if (h > 24 || (h === 24 && (min > 0 || sec > 0))) return null;
  return h * 60 + min;
}

/** Minutes since midnight → "HH:MM:SS" (1440 → "24:00:00"). */
export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`;
}

/** The auto-off sensor reports minutes as a number string ("120.0"). */
export function autoOffMinutes(state: HassEntityState | undefined): number | null {
  if (!state) return null;
  const n = Number(state.state);
  return Number.isFinite(n) && state.state.trim() !== "" ? Math.round(n) : null;
}

/** Local clock time of a timestamp in a given time zone, "HH:MM". */
export function clockTime(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone }).format(ms);
}

/** When it's next `hh:mm` locally, on the minute (from one minute to a day ahead). */
export function nextClockAt(hhmm: string, nowMs: number, timeZone?: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const want = Number(m[1]) * 60 + Number(m[2]);
  const base = nowMs - (nowMs % 60_000);
  const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone }).formatToParts(base);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  let diff = want - ((get("hour") % 24) * 60 + get("minute"));
  if (diff <= 0) diff += 1440;
  // On a night the clocks change, the wall clock and the real minutes differ by an hour: check
  // the answer against the clock and move it by that hour if it misses.
  const target = `${String(Math.floor(want / 60)).padStart(2, "0")}:${m[2]}`;
  for (const adj of [0, -60, 60]) {
    const d = diff + adj;
    if (d >= 1 && clockTime(base + d * 60_000, timeZone) === target) return base + d * 60_000;
  }
  return base + diff * 60_000;
}

const fmtDate = (opts: Intl.DateTimeFormatOptions, timeZone?: string) => new Intl.DateTimeFormat("en-GB", { ...opts, timeZone });

/** "2026-12-17" in the given time zone. */
export function localDate(ms: number, timeZone?: string): string {
  const p = fmtDate({ year: "numeric", month: "2-digit", day: "2-digit" }, timeZone).formatToParts(ms);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Days from one "YYYY-MM-DD" to another, by the calendar (a 23- or 25-hour day still counts as one). */
export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** "Today 05:01", "Yesterday 23:40", "Sun 07:30" (within a week ahead or behind), or "12 August". */
export function relativeTime(ms: number, nowMs: number, timeZone?: string): string {
  const days = dayDiff(localDate(nowMs, timeZone), localDate(ms, timeZone));
  const time = clockTime(ms, timeZone);
  if (days === 0) return `Today ${time}`;
  if (days === -1) return `Yesterday ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  if (Math.abs(days) < 6) return `${fmtDate({ weekday: "short" }, timeZone).format(ms)} ${time}`;
  return fmtDate({ day: "numeric", month: "long" }, timeZone).format(ms);
}
