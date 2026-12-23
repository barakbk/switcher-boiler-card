import { addDays, displayName, localNow, nameFromEntityId, scheduleName } from "./programs";
import { UNAVAILABLE_STATES, type HassLike } from "./types";

/**
 * Boiler history, built from what Home Assistant already records (nothing new is stored):
 * - the logbook of the switch: each on/off, and the context that caused it (a user, an automation);
 * - the shutdown-time sensor's history: what end time the run was given;
 * - the power sensor's hourly statistics: energy (a time-weighted hourly mean × 1 h = Wh).
 */

/** One entry of `logbook/get_events` (the fields used here). */
export interface LogbookEntry {
  state: string;
  /** Seconds since the epoch. */
  when: number;
  context_user_id?: string | null;
  context_event_type?: string;
  context_domain?: string;
  context_service?: string;
  context_entity_id?: string;
  context_name?: string;
  context_source?: string;
}

/** One point of `history/history_during_period` with `minimal_response` (state, last update in seconds). */
export interface HistoryPoint {
  s: string;
  lu?: number;
  lc?: number;
}

/** One hour of `recorder/statistics_during_period` (start in ms, mean in W). */
export interface StatHour {
  start: number;
  mean?: number | null;
  /** How much a total grew during the hour (statistics type "change"). */
  change?: number | null;
}

export type RunKind = "scheduled" | "manual" | "outside";

export const KIND_LABEL: Record<RunKind, string> = { scheduled: "Scheduled", manual: "Manual", outside: "Outside HA" };

export interface Run {
  start: number;
  end: number;
  /** Still on: `end` is now. */
  running: boolean;
  kind: RunKind;
  /** Who started it: a user's name, an automation's name; null when it came from outside Home Assistant. */
  who: string | null;
  /** The program (schedule) that started it. */
  program: string | null;
  /** The length it was given (from the shutdown time set as it started), in minutes. */
  planned: number | null;
  /** Turned off more than a minute before its planned end. */
  stoppedEarly: boolean;
}

export interface Naming {
  /** A Home Assistant user's name, from their id. */
  user(id: string): string | null;
  /** A program's name, from its schedule entity id. */
  program(entityId: string): string | null;
}

/** How long after the switch turns on the shutdown time may appear and still belong to that start. */
const PLAN_WINDOW_MS = 20_000;
/** Turned off this much before the planned end: "stopped early". */
const EARLY_MS = 60_000;

function classify(e: LogbookEntry, naming: Naming): Pick<Run, "kind" | "who" | "program"> {
  if (e.context_event_type === "automation_triggered" || (!e.context_user_id && (e.context_domain === "automation" || e.context_domain === "script"))) {
    const schedule = /schedule\.[a-z0-9_]+/.exec(e.context_source ?? "")?.[0];
    return { kind: "scheduled", who: e.context_name ?? null, program: schedule ? naming.program(schedule) : null };
  }
  if (e.context_user_id) return { kind: "manual", who: naming.user(e.context_user_id) ?? "Someone", program: null };
  // Changed by something in Home Assistant with no user (another integration): still not from the device.
  if (e.context_event_type) return { kind: "manual", who: e.context_name ?? "Home Assistant", program: null };
  return { kind: "outside", who: null, program: null };
}

/** The last end time set within moments of the start (a quick re-time on the wheel replaces the first). */
function plannedMinutes(start: number, shutdown: readonly HistoryPoint[]): number | null {
  let planned: number | null = null;
  for (const p of shutdown) {
    const at = (p.lu ?? p.lc ?? 0) * 1000;
    if (at < start - 2000 || at > start + PLAN_WINDOW_MS) continue;
    const end = Date.parse(p.s);
    if (!Number.isNaN(end) && end > start) planned = Math.round((end - start) / 60_000);
  }
  return planned;
}

/**
 * Runs from the switch's logbook, oldest first. A short "unavailable" in the middle of a run
 * (the Switcher dropping off Wi-Fi) doesn't split it; a run that never came back ends there.
 */
export function buildRuns(entries: readonly LogbookEntry[], shutdown: readonly HistoryPoint[], nowMs: number, naming: Naming): Run[] {
  const runs: Run[] = [];
  let open: Run | null = null;
  let lostAt: number | null = null;
  const close = (end: number) => {
    if (!open) return;
    open.end = Math.max(open.start, end);
    open.running = false;
    open.stoppedEarly = open.planned !== null && open.end < open.start + open.planned * 60_000 - EARLY_MS;
    runs.push(open);
    open = null;
    lostAt = null;
  };
  for (const e of [...entries].sort((a, b) => a.when - b.when)) {
    const at = e.when * 1000;
    if (e.state === "on") {
      if (open) {
        lostAt = null; // back after a drop-out: the same run
        continue;
      }
      open = { start: at, end: at, running: true, ...classify(e, naming), planned: plannedMinutes(at, shutdown), stoppedEarly: false };
    } else if (UNAVAILABLE_STATES.has(e.state)) {
      if (open && lostAt === null) lostAt = at;
    } else if (open) {
      close(lostAt ?? at);
    }
  }
  if (open) {
    if (lostAt !== null) close(lostAt);
    else {
      const o: Run = open;
      o.end = Math.max(o.start, nowMs);
      runs.push(o);
    }
  }
  return runs;
}

/**
 * When the run going now started, from the switch's logbook: a short drop-out or a Home Assistant
 * restart in the middle doesn't count as a new start (the switch's last_changed would).
 * Null when the logbook shows no run going on.
 */
export function currentRunStart(entries: readonly LogbookEntry[], nowMs: number): number | null {
  const runs = buildRuns(entries, [], nowMs, { user: () => null, program: () => null });
  const last = runs.at(-1);
  return last?.running ? last.start : null;
}

// ------------------------------------------------------------------ days

export interface DaySegment {
  /** Minutes since local midnight. */
  from: number;
  to: number;
  kind: RunKind;
}

/** Local date and minute of day (with seconds) of a moment. */
function localPoint(ms: number, timeZone?: string): { date: string; minute: number } {
  const n = localNow(ms, timeZone);
  return { date: n.date, minute: n.minutes + (ms % 60_000) / 60_000 };
}

/** A run cut at local midnights: the parts of it on each date. */
export function splitByDay(run: Pick<Run, "start" | "end" | "kind">, timeZone?: string): { date: string; seg: DaySegment }[] {
  const out: { date: string; seg: DaySegment }[] = [];
  let at = run.start;
  for (let guard = 0; at < run.end && guard < 30; guard++) {
    const p = localPoint(at, timeZone);
    const left = (run.end - at) / 60_000;
    const to = Math.min(24 * 60, p.minute + left);
    out.push({ date: p.date, seg: { from: p.minute, to, kind: run.kind } });
    at += (to - p.minute) * 60_000;
  }
  return out;
}

export interface DaySummary {
  date: string;
  /** Minutes on, by kind. */
  minutes: Record<RunKind, number>;
  total: number;
  segments: DaySegment[];
}

const zero = (): Record<RunKind, number> => ({ scheduled: 0, manual: 0, outside: 0 });

/** One summary per date from `first` to `last` (inclusive), in order. */
export function summariseDays(runs: readonly Run[], first: string, last: string, timeZone?: string): DaySummary[] {
  const days = new Map<string, DaySummary>();
  for (let d = first, i = 0; d <= last && i < 400; d = addDays(d, 1), i++) days.set(d, { date: d, minutes: zero(), total: 0, segments: [] });
  for (const run of runs) {
    for (const { date, seg } of splitByDay(run, timeZone)) {
      const day = days.get(date);
      if (!day) continue;
      day.minutes[seg.kind] += seg.to - seg.from;
      day.total += seg.to - seg.from;
      day.segments.push(seg);
    }
  }
  return [...days.values()];
}

/** Energy per local date, in kWh, from hourly mean power (W). */
export function energyByDay(hours: readonly StatHour[], timeZone?: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const h of hours) {
    if (typeof h.mean !== "number" || !Number.isFinite(h.mean) || h.mean <= 0) continue;
    const date = localNow(h.start, timeZone).date;
    out.set(date, (out.get(date) ?? 0) + h.mean / 1000);
  }
  return out;
}

/** The local date of a moment. */
export function dateOf(ms: number, timeZone?: string): string {
  return localNow(ms, timeZone).date;
}

/**
 * Local midnight that starts `date` (as a moment). Found by stepping back from noon of that day,
 * so it's right across daylight-saving changes.
 */
export function startOfDate(date: string, timeZone?: string): number {
  let guess = Date.parse(`${date}T12:00:00Z`);
  for (let i = 0; i < 3; i++) {
    const p = localPoint(guess, timeZone);
    const dayShift = p.date === date ? 0 : p.date < date ? 24 * 60 : -24 * 60;
    guess -= (p.minute - dayShift) * 60_000;
  }
  return guess;
}

// ------------------------------------------------------------------ names

/**
 * Users' names: the signed-in user, people (person entities) linked to a user, and, for admins,
 * the user list (passed in as `extra`).
 */
export function userNames(hass: Pick<HassLike, "states" | "user">, extra: Record<string, string> = {}): (id: string) => string | null {
  const map = new Map<string, string>(Object.entries(extra));
  for (const s of Object.values(hass.states)) {
    if (!s.entity_id.startsWith("person.")) continue;
    const id = s.attributes["user_id"];
    const name = s.attributes["friendly_name"];
    if (typeof id === "string" && typeof name === "string") map.set(id, name);
  }
  const me = hass.user;
  if (me?.id && me.name) map.set(me.id, me.name);
  return (id) => map.get(id) ?? null;
}

/** A program's name; for a deleted one, made from its entity id ("schedule.boiler_weekend_soak" → "Weekend soak"). */
export function programName(hass: Pick<HassLike, "entities" | "states">, entityId: string): string {
  if (hass.entities[entityId] || hass.states[entityId]) return displayName(scheduleName(hass, entityId));
  // The program is gone (a finished one-time program is removed): name it from its ID.
  return nameFromEntityId(entityId);
}

// ------------------------------------------------------------------ text

/** "22 s", "2 min", "1 h 6 min". */
export function formatLength(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}

/** "Today, Thu 17 Dec", "Yesterday, Wed 16 Dec", "Mon 14 Dec". */
export function dayHeading(date: string, today: string): string {
  const label = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
  if (date === today) return `Today, ${label}`;
  if (date === addDays(today, -1)) return `Yesterday, ${label}`;
  return label;
}

/** The line under a run's time: who or what started it, and how it ended. */
export function runDetail(run: Run): string {
  const parts: string[] = [];
  if (run.kind === "scheduled") parts.push(run.program ?? run.who ?? "Automation");
  else if (run.kind === "manual") parts.push(run.who ?? "Someone");
  else parts.push("Switcher app or button");
  if (run.planned !== null) {
    const set = `set ${formatLength(run.planned * 60_000)}`;
    // A program's length is known, and a device run that ran its course shows it on the right.
    if (run.stoppedEarly) parts.push(`${set}, stopped early`);
    else if (run.kind === "manual") parts.push(set);
  }
  return parts.join(" · ");
}
