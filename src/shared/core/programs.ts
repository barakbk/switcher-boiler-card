import { hhmmToMinutes, minutesToTime } from "./time";
import { domainOf, type HassLike } from "./types";

/**
 * Boiler programs are Home Assistant schedule helpers. Each block is one run; its `data`
 * carries `enabled`, and for a one-time run `date` ("YYYY-MM-DD", the local date of that
 * block). The automation runs a dated block only on its date, so a one-time run never
 * repeats even though the schedule itself is weekly. The card shows rows: days (or the
 * date) + start time + length.
 */
export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const MAX_PROGRAM_MINUTES = 150;
const DAY = 24 * 60;

export interface ScheduleBlock {
  from: string;
  to: string;
  data?: Record<string, unknown>;
}

export type ScheduleConfig = { id: string; name: string; icon?: string } & Partial<Record<Weekday, ScheduleBlock[]>>;

export interface ProgramRow {
  days: Weekday[];
  /** "HH:MM" */
  start: string;
  minutes: number;
  enabled: boolean;
  /** Set for a one-time run: its local date, "YYYY-MM-DD". `days` is then that date's weekday. */
  date?: string;
}

export type ValidationError =
  | { code: "no-days"; row: number }
  | { code: "bad-time"; row: number }
  | { code: "length"; row: number }
  | { code: "bad-date"; row: number }
  | { code: "overlap"; day: Weekday };

const dayIndex = (d: Weekday) => WEEKDAYS.indexOf(d);
const nextDay = (d: Weekday): Weekday => WEEKDAYS[(dayIndex(d) + 1) % 7] as Weekday;
const hhmm = (minutes: number) => minutesToTime(minutes).slice(0, 5);

// ------------------------------------------------------------------ dates (one-time runs)

/** A real calendar date written "YYYY-MM-DD". */
export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(date: string): Weekday {
  return WEEK_FROM_SUNDAY[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
}

/** Today's date and the minutes since midnight, in Home Assistant's time zone. */
export interface LocalNow {
  date: string;
  minutes: number;
}

export function localNow(ms: number, timeZone?: string): LocalNow {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone,
  }).formatToParts(ms);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** The next time "HH:MM" comes round: today if it's still ahead, else tomorrow. */
export function nextOccurrence(start: string, now: LocalNow): string {
  const m = hhmmToMinutes(start);
  return m !== null && m > now.minutes ? now.date : addDays(now.date, 1);
}

/**
 * Where a new program starts: the next whole minute from now (so a one-time run can still be
 * saved for today), on that minute's date. Just before midnight that is 00:00 tomorrow.
 */
export function startFromNow(now: LocalNow): { start: string; date: string } {
  const next = now.minutes + 1;
  const m = next % DAY;
  const pad = (n: number) => String(n).padStart(2, "0");
  return { start: `${pad(Math.floor(m / 60))}:${pad(m % 60)}`, date: next >= DAY ? addDays(now.date, 1) : now.date };
}

/** A one-time run's start has come (or its date is gone): too late to save it. */
export function onceStartPassed(row: Pick<ProgramRow, "date" | "start">, now: LocalNow): boolean {
  if (!row.date) return false;
  const start = hhmmToMinutes(row.start);
  return row.date < now.date || (row.date === now.date && (start === null || start <= now.minutes));
}

/** A one-time run that has finished (or whose time went by): shown as off. */
export function onceIsOver(row: Pick<ProgramRow, "date" | "start" | "minutes">, now: LocalNow): boolean {
  if (!row.date) return false;
  const start = hhmmToMinutes(row.start);
  if (start === null) return true;
  const end = start + row.minutes;
  const endDate = addDays(row.date, Math.floor(end / DAY));
  return endDate < now.date || (endDate === now.date && end % DAY <= now.minutes);
}

/** "Today", "Tomorrow", or "Fri 19 Dec". */
export function dateLabel(date: string, now: LocalNow): string {
  if (date === now.date) return "Today";
  if (date === addDays(now.date, 1)) return "Tomorrow";
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

interface Run {
  day: Weekday;
  start: number;
  minutes: number;
  enabled: boolean;
  date?: string;
}

/** Blocks → runs, joining a block that ends at midnight with the next day's block from 00:00. */
export function blocksToRuns(config: Partial<Record<Weekday, ScheduleBlock[]>>): Run[] {
  type B = { day: Weekday; from: number; to: number; enabled: boolean; date?: string; used: boolean };
  const blocks: B[] = [];
  for (const day of WEEKDAYS) {
    for (const b of config[day] ?? []) {
      const from = hhmmToMinutes(b.from);
      let to = hhmmToMinutes(b.to);
      if (from === null || to === null) continue;
      if (to === 0) to = DAY;
      if (to <= from) continue;
      const date = b.data?.["date"];
      blocks.push({ day, from, to, enabled: b.data?.["enabled"] !== false, ...(isDate(date) ? { date } : {}), used: false });
    }
  }
  const runs: Run[] = [];
  // First the runs that cross midnight (a block to 24:00 plus the next day's block from 00:00),
  // so a Sunday-night run isn't split by Monday being listed first.
  for (const b of blocks) {
    if (b.to !== DAY || b.from === 0) continue;
    // A one-time run past midnight continues on the next date.
    const contDate = b.date ? addDays(b.date, 1) : undefined;
    const cont = blocks.find(
      (n) => !n.used && n !== b && n.day === nextDay(b.day) && n.from === 0 && n.to < DAY && n.enabled === b.enabled && n.date === contDate,
    );
    if (!cont) continue;
    b.used = true;
    cont.used = true;
    runs.push({ day: b.day, start: b.from, minutes: b.to - b.from + cont.to, enabled: b.enabled, ...(b.date ? { date: b.date } : {}) });
  }
  for (const b of blocks) {
    if (b.used) continue;
    b.used = true;
    runs.push({ day: b.day, start: b.from, minutes: b.to - b.from, enabled: b.enabled, ...(b.date ? { date: b.date } : {}) });
  }
  return runs;
}

/**
 * Runs → rows, merging weekly runs with the same start, length and switch into one row of days.
 * One-time runs stay rows of their own.
 */
export function blocksToRows(config: Partial<Record<Weekday, ScheduleBlock[]>>): ProgramRow[] {
  const rows = new Map<string, ProgramRow>();
  for (const r of blocksToRuns(config)) {
    const key = `${r.start}|${r.minutes}|${r.enabled}|${r.date ?? ""}`;
    const row = rows.get(key) ?? { days: [], start: hhmm(r.start), minutes: r.minutes, enabled: r.enabled, ...(r.date ? { date: r.date } : {}) };
    if (!row.days.includes(r.day)) row.days.push(r.day);
    rows.set(key, row);
  }
  const list = [...rows.values()];
  for (const row of list) row.days.sort((a, b) => dayIndex(a) - dayIndex(b));
  // Weekly rows first, by time; then one-time rows by date and time.
  return list.sort(
    (a, b) =>
      Number(!!a.date) - Number(!!b.date) ||
      (a.date ?? "").localeCompare(b.date ?? "") ||
      a.start.localeCompare(b.start) ||
      dayIndex(a.days[0]!) - dayIndex(b.days[0]!),
  );
}

export function validateRows(rows: ProgramRow[]): ValidationError[] {
  const errors: ValidationError[] = [];
  rows.forEach((row, i) => {
    if (row.date !== undefined && (!isDate(row.date) || row.days.length !== 1 || row.days[0] !== weekdayOf(row.date))) {
      errors.push({ code: "bad-date", row: i });
    } else if (row.days.length === 0) errors.push({ code: "no-days", row: i });
    const start = hhmmToMinutes(row.start);
    if (start === null || start >= DAY) errors.push({ code: "bad-time", row: i });
    if (!Number.isInteger(row.minutes) || row.minutes < 1 || row.minutes > MAX_PROGRAM_MINUTES) errors.push({ code: "length", row: i });
  });
  if (errors.length > 0) return errors;
  const perDay = rowsToBlocks(rows);
  for (const day of WEEKDAYS) {
    const spans = (perDay[day] ?? [])
      .map((b) => [hhmmToMinutes(b.from) as number, hhmmToMinutes(b.to) as number] as const)
      .sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++) {
      if (spans[i]![0] < spans[i - 1]![1]) {
        errors.push({ code: "overlap", day });
        break;
      }
    }
  }
  return errors;
}

/** Rows → a full week of blocks (every day present, as `schedule/update` replaces the whole week). */
export function rowsToBlocks(rows: ProgramRow[]): Record<Weekday, ScheduleBlock[]> {
  const out = Object.fromEntries(WEEKDAYS.map((d) => [d, [] as ScheduleBlock[]])) as Record<Weekday, ScheduleBlock[]>;
  for (const row of rows) {
    const start = hhmmToMinutes(row.start);
    if (start === null) continue;
    const end = start + row.minutes;
    const data = row.date ? { enabled: row.enabled, date: row.date } : { enabled: row.enabled };
    // Past midnight, a one-time run's second block is dated the next day, the day it runs.
    const contData = row.date ? { enabled: row.enabled, date: addDays(row.date, 1) } : data;
    for (const day of row.days) {
      if (end <= DAY) {
        out[day].push({ from: minutesToTime(start), to: minutesToTime(end), data });
      } else {
        out[day].push({ from: minutesToTime(start), to: minutesToTime(DAY), data });
        out[nextDay(day)].push({ from: minutesToTime(0), to: minutesToTime(end - DAY), data: contData });
      }
    }
  }
  for (const d of WEEKDAYS) out[d].sort((a, b) => a.from.localeCompare(b.from));
  return out;
}

/** Turn one row on or off without touching the others. */
export function setRowEnabled(rows: ProgramRow[], index: number, enabled: boolean): ProgramRow[] {
  return rows.map((r, i) => (i === index ? { ...r, enabled } : r));
}

/**
 * A program's rows split into those still to come or weekly (`keep`) and the one-time runs
 * that have finished (`finished`): those are removed, so a one-time program never lingers.
 */
export function splitFinished(rows: ProgramRow[], now: LocalNow): { keep: ProgramRow[]; finished: ProgramRow[] } {
  const keep: ProgramRow[] = [];
  const finished: ProgramRow[] = [];
  for (const r of rows) (r.date && onceIsOver(r, now) ? finished : keep).push(r);
  return { keep, finished };
}

// ------------------------------------------------------------------ default names

/** What a program is called when its name is left empty: weekly, and one-time. */
export const DEFAULT_PROGRAM_NAMES = { weekly: "New program", once: "One-time program" } as const;

/**
 * The first free default name: "New program", then "New program (2)", "New program (3)" …
 * (the lowest number not taken, so a deleted one's number is used again). `taken` holds the
 * names of the other programs, as the card shows them; case is ignored.
 */
export function defaultProgramName(once: boolean, taken: Iterable<string>): string {
  const base = once ? DEFAULT_PROGRAM_NAMES.once : DEFAULT_PROGRAM_NAMES.weekly;
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} (${n})`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** A name another program already has (case ignored), so two programs never share one. */
export function nameTaken(name: string, taken: Iterable<string>): boolean {
  const n = name.trim().toLowerCase();
  return [...taken].some((t) => t.trim().toLowerCase() === n);
}

/**
 * A readable name from a program's entity ID, for a program that's gone (History still lists
 * its runs): "schedule.boiler_one_time_program_2" → "One-time program (2)",
 * "schedule.boiler_new_program" → "New program".
 */
export function nameFromEntityId(entityId: string): string {
  const slug = entityId.slice(entityId.indexOf(".") + 1).replace(/^boiler_/, "");
  for (const base of Object.values(DEFAULT_PROGRAM_NAMES)) {
    const m = new RegExp(`^${base.toLowerCase().replace(/[^a-z0-9]+/g, "_")}(?:_(\\d+))?$`).exec(slug);
    if (m) return m[1] && m[1] !== "1" ? `${base} (${m[1]})` : base;
  }
  const words = slug.replace(/_/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : entityId;
}

/**
 * Minutes for a run that starts now and ends at the block's end (`next_event`), as the
 * automation computes it: rounded, limited to 1–150.
 */
export function runMinutes(nextEventIso: string, nowMs: number): number | null {
  const end = Date.parse(nextEventIso);
  if (Number.isNaN(end)) return null;
  const m = Math.round((end - nowMs) / 60000);
  return Math.min(MAX_PROGRAM_MINUTES, Math.max(1, m));
}

/** The automation never shortens a run already going: skip if the boiler already ends later. */
export function wouldShorten(currentShutdownIso: string | null | undefined, newEndMs: number): boolean {
  if (!currentShutdownIso) return false;
  const current = Date.parse(currentShutdownIso);
  return !Number.isNaN(current) && current > newEndMs;
}

export const DEFAULT_PROGRAM_LABEL = "boiler_program";
/** Program schedules are named "Boiler · Early shower"; the card shows "Early shower". */
export const PROGRAM_PREFIX = "Boiler · ";

/** Schedule helpers carrying the program label, ordered by name. Hidden ones are included (and flagged). */
export function programEntities(hass: Pick<HassLike, "entities" | "states">, label: string): string[] {
  return Object.values(hass.entities)
    .filter((e) => domainOf(e.entity_id) === "schedule" && e.labels.includes(label))
    .map((e) => e.entity_id)
    .sort((a, b) => scheduleName(hass, a).localeCompare(scheduleName(hass, b)));
}

export function scheduleName(hass: Pick<HassLike, "entities" | "states">, entityId: string): string {
  const fromState = hass.states[entityId]?.attributes["friendly_name"];
  return hass.entities[entityId]?.name ?? (typeof fromState === "string" ? fromState : entityId.slice(entityId.indexOf(".") + 1));
}

export function displayName(name: string): string {
  return name.startsWith(PROGRAM_PREFIX) ? name.slice(PROGRAM_PREFIX.length) || name : name;
}

/** The stored schedule behind an entity: same id as the entity's object id, else the same name. */
export function configFor(
  hass: Pick<HassLike, "entities" | "states">,
  entityId: string,
  configs: readonly ScheduleConfig[],
): ScheduleConfig | undefined {
  const objectId = entityId.slice(entityId.indexOf(".") + 1);
  return configs.find((c) => c.id === objectId) ?? configs.find((c) => c.name === scheduleName(hass, entityId));
}

/** Choices for a program's length: every 5 minutes up to 150, plus the current value. */
export function lengthChoices(current: number | null): number[] {
  const list: number[] = [];
  for (let m = 5; m <= MAX_PROGRAM_MINUTES; m += 5) list.push(m);
  if (current !== null && Number.isInteger(current) && current >= 1 && current <= MAX_PROGRAM_MINUTES && !list.includes(current)) list.push(current);
  return list.sort((a, b) => a - b);
}

export const VALIDATION_TEXT: Record<ValidationError["code"], string> = {
  "no-days": "Pick at least one day.",
  "bad-time": "Enter a start time.",
  length: `The length must be 1 to ${MAX_PROGRAM_MINUTES} minutes.`,
  "bad-date": "Pick a date.",
  overlap: "This overlaps another run of the same program.",
};

/** Sunday-first order, as the Switcher app shows the week. */
export const WEEK_FROM_SUNDAY: readonly Weekday[] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** Short label for a set of days, starting the week on Sunday: "Sun–Thu", "Every day", "Mon, Wed". */
export function daysLabel(days: Weekday[]): string {
  const order: Weekday[] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const short: Record<Weekday, string> = {
    sunday: "Sun", monday: "Mon", tuesday: "Tue", wednesday: "Wed", thursday: "Thu", friday: "Fri", saturday: "Sat",
  };
  const set = new Set(days);
  if (set.size === 7) return "Every day";
  if (set.size === 0) return "No days";
  const idx = order.map((d, i) => (set.has(d) ? i : -1)).filter((i) => i >= 0);
  const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1);
  if (contiguous && idx.length >= 3) return `${short[order[idx[0]!]!]}–${short[order[idx[idx.length - 1]!]!]}`;
  return idx.map((i) => short[order[i]!]).join(", ");
}
