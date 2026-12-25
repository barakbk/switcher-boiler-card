import { hhmmToMinutes, minutesToTime } from "./time";
import { domainOf, type HassLike } from "./types";

/**
 * Programs are Home Assistant schedule helpers carrying a device's program label. Each block is
 * one run; its `data` carries `enabled`, for a one-time run `date` ("YYYY-MM-DD", the local
 * date of that block), and any settings of the device's own (rooms, mode, temperature…). The
 * device's automation runs a dated block only on its date, so a one-time run never repeats
 * even though the schedule itself is weekly. A card shows rows: days (or the date) + start
 * time + length (+ settings).
 */
export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

const DAY = 24 * 60;

/** What differs between one device's programs and another's. */
export interface ProgramKind {
  /** The label that marks the schedule helpers as this device's programs. */
  label: string;
  /** The label's name, when a card has to create it. */
  labelName: string;
  /** Schedules are named "<prefix>Morning"; cards show "Morning". */
  prefix: string;
  /** The icon of the schedules (and the label) a card creates. */
  icon: string;
  /** The longest run, in minutes (at most a day). */
  maxMinutes: number;
  /** The step of the length list, in minutes. */
  lengthStep: number;
  /** A new run's length, in minutes. */
  defaultMinutes: number;
}

/** A Switcher boiler: each run turns the boiler on for the length of its block. */
export const BOILER_PROGRAMS: ProgramKind = {
  label: "boiler_program",
  labelName: "Boiler program",
  prefix: "Boiler · ",
  icon: "mdi:water-boiler",
  maxMinutes: 150,
  lengthStep: 5,
  defaultMinutes: 60,
};

/**
 * A robot vacuum: each run starts a cleaning at the block's start. The block's length means
 * nothing to the vacuum (it cleans until done), so every run is a short fixed block.
 */
export const VACUUM_PROGRAMS: ProgramKind = {
  label: "vacuum_program",
  labelName: "Vacuum program",
  prefix: "Vacuum · ",
  icon: "mdi:robot-vacuum",
  maxMinutes: 15,
  lengthStep: 15,
  defaultMinutes: 15,
};

/** The boiler's longest run (its automation limits a run to the same). */
export const MAX_PROGRAM_MINUTES = BOILER_PROGRAMS.maxMinutes;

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
  /** The device's own settings for this run, kept in the block's data. Left out when there are none. */
  settings?: ProgramSettings;
}

/** Home Assistant refuses anything but plain values in a block's data: a list is kept as text ("3,12"). */
export type ProgramSettings = Record<string, string | number | boolean>;

/** Block data keys that belong to the program itself, never to a device's settings. */
const OWN_KEYS = new Set(["enabled", "date"]);

/** A block's settings: its data less `enabled` and `date`; undefined when nothing is left. */
export function settingsOf(data: Record<string, unknown> | undefined): ProgramSettings | undefined {
  if (!data) return undefined;
  const entries = Object.entries(data).filter(([k]) => !OWN_KEYS.has(k));
  return entries.length > 0 ? (Object.fromEntries(entries) as ProgramSettings) : undefined;
}

/** The same text for equal settings whatever their key order, to compare and group runs. */
export function settingsKey(settings: ProgramSettings | undefined): string {
  return settings ? JSON.stringify(Object.entries(settings).sort(([a], [b]) => a.localeCompare(b))) : "";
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

/** Minutes since a one-time run's slot ended; negative while it's still to end, null for a weekly run. */
export function sinceEnd(row: Pick<ProgramRow, "date" | "start" | "minutes">, now: LocalNow): number | null {
  if (!row.date) return null;
  const start = hhmmToMinutes(row.start);
  if (start === null) return Infinity;
  return (Date.parse(now.date) - Date.parse(row.date)) / 60_000 + now.minutes - start - row.minutes;
}

/** A one-time run that has finished (or whose time went by). */
export function onceIsOver(row: Pick<ProgramRow, "date" | "start" | "minutes">, now: LocalNow): boolean {
  return (sinceEnd(row, now) ?? -1) >= 0;
}

/** Why a run didn't happen, from its program's logbook (the programs' automations write it), or null. */
export function missedReason(entries: { message?: unknown }[]): string | null {
  for (const e of [...entries].reverse()) {
    const m = typeof e.message === "string" ? /^didn't run: (.+)$/.exec(e.message) : null;
    if (m) return m[1]!;
  }
  return null;
}

/** The moment a local date and time (minutes since midnight) happens in `timeZone`. */
export function localToMs(date: string, minutes: number, timeZone?: string): number {
  const asUtc = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  // The zone's offset at a moment: its local clock read as UTC, less the moment itself.
  const offset = (ms: number) => {
    const p = localNow(ms, timeZone);
    return Date.parse(`${p.date}T00:00:00Z`) + p.minutes * 60_000 - (ms - (ms % 60_000));
  };
  const first = asUtc - offset(asUtc);
  // Once more with the offset at that moment, for a day the clocks change.
  return asUtc - offset(first);
}

/**
 * When the next run that will really start begins: switched-on runs only, a weekly one on its
 * days, a one-time one on its date. Null when none is ahead (within the coming week).
 */
export function nextRunAt(rows: readonly ProgramRow[], nowMs: number, timeZone?: string): number | null {
  const now = localNow(nowMs, timeZone);
  let best: number | null = null;
  for (const row of rows) {
    const start = hhmmToMinutes(row.start);
    if (!row.enabled || start === null) continue;
    const dates = row.date ? [row.date] : Array.from({ length: 8 }, (_, i) => addDays(now.date, i)).filter((d) => row.days.includes(weekdayOf(d)));
    for (const date of dates) {
      if (date < now.date || (date === now.date && start <= now.minutes)) continue;
      const at = localToMs(date, start, timeZone);
      if (best === null || at < best) best = at;
      break;
    }
  }
  return best;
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
  settings?: ProgramSettings;
}

/** Blocks → runs, joining a block that ends at midnight with the next day's block from 00:00. */
export function blocksToRuns(config: Partial<Record<Weekday, ScheduleBlock[]>>): Run[] {
  type B = { day: Weekday; from: number; to: number; enabled: boolean; date?: string; settings?: ProgramSettings; key: string; used: boolean };
  const blocks: B[] = [];
  for (const day of WEEKDAYS) {
    for (const b of config[day] ?? []) {
      const from = hhmmToMinutes(b.from);
      let to = hhmmToMinutes(b.to);
      if (from === null || to === null) continue;
      if (to === 0) to = DAY;
      if (to <= from) continue;
      const date = b.data?.["date"];
      const settings = settingsOf(b.data);
      blocks.push({
        day, from, to, enabled: b.data?.["enabled"] !== false, ...(isDate(date) ? { date } : {}), ...(settings ? { settings } : {}),
        key: settingsKey(settings), used: false,
      });
    }
  }
  const extra = (b: B) => ({ ...(b.date ? { date: b.date } : {}), ...(b.settings ? { settings: b.settings } : {}) });
  const runs: Run[] = [];
  // First the runs that cross midnight (a block to 24:00 plus the next day's block from 00:00),
  // so a Sunday-night run isn't split by Monday being listed first.
  for (const b of blocks) {
    if (b.to !== DAY || b.from === 0) continue;
    // A one-time run past midnight continues on the next date.
    const contDate = b.date ? addDays(b.date, 1) : undefined;
    const cont = blocks.find(
      (n) =>
        !n.used && n !== b && n.day === nextDay(b.day) && n.from === 0 && n.to < DAY && n.enabled === b.enabled && n.date === contDate && n.key === b.key,
    );
    if (!cont) continue;
    b.used = true;
    cont.used = true;
    runs.push({ day: b.day, start: b.from, minutes: b.to - b.from + cont.to, enabled: b.enabled, ...extra(b) });
  }
  for (const b of blocks) {
    if (b.used) continue;
    b.used = true;
    runs.push({ day: b.day, start: b.from, minutes: b.to - b.from, enabled: b.enabled, ...extra(b) });
  }
  return runs;
}

/**
 * Runs → rows, merging weekly runs with the same start, length, switch and settings into one
 * row of days. One-time runs stay rows of their own.
 */
export function blocksToRows(config: Partial<Record<Weekday, ScheduleBlock[]>>): ProgramRow[] {
  const rows = new Map<string, ProgramRow>();
  for (const r of blocksToRuns(config)) {
    const key = `${r.start}|${r.minutes}|${r.enabled}|${r.date ?? ""}|${settingsKey(r.settings)}`;
    const row = rows.get(key) ?? {
      days: [], start: hhmm(r.start), minutes: r.minutes, enabled: r.enabled,
      ...(r.date ? { date: r.date } : {}), ...(r.settings ? { settings: r.settings } : {}),
    };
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

/** `maxMinutes`: the kind's longest run (default: the boiler's). */
export function validateRows(rows: ProgramRow[], maxMinutes: number = MAX_PROGRAM_MINUTES): ValidationError[] {
  const errors: ValidationError[] = [];
  rows.forEach((row, i) => {
    if (row.date !== undefined && (!isDate(row.date) || row.days.length !== 1 || row.days[0] !== weekdayOf(row.date))) {
      errors.push({ code: "bad-date", row: i });
    } else if (row.days.length === 0) errors.push({ code: "no-days", row: i });
    const start = hhmmToMinutes(row.start);
    if (start === null || start >= DAY) errors.push({ code: "bad-time", row: i });
    if (!Number.isInteger(row.minutes) || row.minutes < 1 || row.minutes > Math.min(maxMinutes, DAY)) errors.push({ code: "length", row: i });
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
    // Settings first, so a stray `enabled` or `date` among them can't override the run's own.
    const settings = settingsOf(row.settings) ?? {};
    const data = row.date ? { ...settings, enabled: row.enabled, date: row.date } : { ...settings, enabled: row.enabled };
    // Past midnight, a one-time run's second block is dated the next day, the day it runs.
    const contData = row.date ? { ...settings, enabled: row.enabled, date: addDays(row.date, 1) } : data;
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
 * "schedule.boiler_new_program" → "New program". The kind's prefix ("Boiler · " → "boiler_") is dropped.
 */
export function nameFromEntityId(entityId: string, kind: ProgramKind = BOILER_PROGRAMS): string {
  const prefixSlug = slugOf(kind.prefix);
  const objectId = entityId.slice(entityId.indexOf(".") + 1);
  const slug = prefixSlug && objectId.startsWith(`${prefixSlug}_`) ? objectId.slice(prefixSlug.length + 1) : objectId;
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

/** Lower case, with every run of other characters as one "_" (as Home Assistant makes object IDs). */
function slugOf(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

/** The boiler's program label. */
export const DEFAULT_PROGRAM_LABEL = BOILER_PROGRAMS.label;
/** Boiler program schedules are named "Boiler · Early shower"; the card shows "Early shower". */
export const PROGRAM_PREFIX = BOILER_PROGRAMS.prefix;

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

/** A program's name without the kind's prefix: "Boiler · Early shower" → "Early shower". */
export function displayName(name: string, prefix: string = PROGRAM_PREFIX): string {
  return prefix && name.startsWith(prefix) ? name.slice(prefix.length) || name : name;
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

/**
 * Choices for a program's length: every step up to the kind's longest run, plus the current
 * value (boiler: every 5 minutes up to 150).
 */
export function lengthChoices(current: number | null, kind: Pick<ProgramKind, "maxMinutes" | "lengthStep"> = BOILER_PROGRAMS): number[] {
  const max = Math.min(kind.maxMinutes, DAY);
  const list: number[] = [];
  for (let m = kind.lengthStep; m <= max; m += kind.lengthStep) list.push(m);
  if (current !== null && Number.isInteger(current) && current >= 1 && current <= max && !list.includes(current)) list.push(current);
  return list.sort((a, b) => a - b);
}

/** "1 to 150 minutes", "1 minute to 3 hours", "1 minute to 2 h 30 min": the allowed lengths, in a message. */
function lengthRange(minutes: number): string {
  if (minutes <= 180) return `1 to ${minutes} minutes`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `1 minute to ${m === 0 ? `${h} hours` : `${h} h ${m} min`}`;
}

/** What to tell the user about a validation error, for a kind whose longest run is `maxMinutes`. */
export function validationText(code: ValidationError["code"], maxMinutes: number = MAX_PROGRAM_MINUTES): string {
  switch (code) {
    case "no-days":
      return "Pick at least one day.";
    case "bad-time":
      return "Enter a start time.";
    case "length":
      return `The length must be ${lengthRange(Math.min(maxMinutes, DAY))}.`;
    case "bad-date":
      return "Pick a date.";
    case "overlap":
      return "This overlaps another run of the same program.";
  }
}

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
