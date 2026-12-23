import type { ServiceCall } from "./commands";
import { deviceSiblings } from "./discovery";
import { autoOffMinutes, minutesToHHMM, remainingSeconds } from "./time";
import { TIMER_MAX, type WheelCommit } from "./wheel";
import { domainOf, isAvailable, UNAVAILABLE_STATES, type HassLike } from "./types";

export interface BoilerEntities {
  switch: string;
  shutdownTime: string | null;
  autoOff: string | null;
  power: string | null;
  current: string | null;
  /** The running cost total (a money sensor on the boiler's device, e.g. an Integral helper). */
  cost: string | null;
}

/**
 * Find the boiler's sensors from the switch alone, through its device.
 * `remaining_time` is deliberately never used (deprecated, removed in 2027.6).
 */
export function findBoilerEntities(hass: Pick<HassLike, "entities" | "states">, switchId: string): BoilerEntities {
  const siblings = deviceSiblings(hass, switchId).filter((e) => domainOf(e) === "sensor");
  const byKey = (key: string) => siblings.find((e) => hass.entities[e]?.translation_key === key) ?? null;
  const byClass = (cls: string) => siblings.find((e) => hass.states[e]?.attributes["device_class"] === cls) ?? null;
  return {
    switch: switchId,
    shutdownTime: byKey("shutdown_time") ?? byClass("timestamp"),
    autoOff: byKey("auto_off"),
    power: byClass("power"),
    current: byClass("current"),
    // A running money total, not a meter that resets each month (those carry `last_reset`).
    cost: siblings.find((e) => {
      const a = hass.states[e]?.attributes;
      return a?.["device_class"] === "monetary" && a["last_reset"] === undefined;
    }) ?? null,
  };
}

export type BoilerStatus =
  | { kind: "offline"; lastSeen: string | null }
  | { kind: "off" }
  | { kind: "running"; remaining: number | null; overMax: boolean };

export function boilerStatus(hass: Pick<HassLike, "states">, ents: BoilerEntities, nowMs: number): BoilerStatus {
  const sw = hass.states[ents.switch];
  if (!sw) return { kind: "offline", lastSeen: null };
  if (UNAVAILABLE_STATES.has(sw.state)) return { kind: "offline", lastSeen: sw.last_changed };
  if (sw.state !== "on") return { kind: "off" };
  const remaining = ents.shutdownTime ? remainingSeconds(hass.states[ents.shutdownTime], nowMs) : null;
  return { kind: "running", remaining, overMax: remaining !== null && remaining > TIMER_MAX * 60 };
}

export function readNumber(hass: Pick<HassLike, "states">, entityId: string | null): number | null {
  if (!entityId) return null;
  const s = hass.states[entityId];
  if (!isAvailable(s) || s.state.trim() === "") return null;
  const n = Number(s.state);
  return Number.isFinite(n) ? n : null;
}

export function readAutoOff(hass: Pick<HassLike, "states">, ents: BoilerEntities): number | null {
  return ents.autoOff ? autoOffMinutes(hass.states[ents.autoOff]) : null;
}

/** How far a shutdown time may be from the expected one and still count as the same run. */
export const END_TOLERANCE_MS = 90_000;

/**
 * The preset the current run was set to: the shutdown time is that many minutes after the moment
 * it was last set (the sensor's last change). Works for runs started on any phone, and for re-timing.
 */
export function runningPreset(hass: Pick<HassLike, "states">, ents: BoilerEntities, presets: readonly number[]): number | null {
  if (hass.states[ents.switch]?.state !== "on" || !ents.shutdownTime) return null;
  const s = hass.states[ents.shutdownTime];
  if (!s) return null;
  const end = Date.parse(s.state);
  const set = Date.parse(s.last_changed);
  if (Number.isNaN(end) || Number.isNaN(set)) return null;
  return presets.find((p) => Math.abs(end - set - p * 60_000) <= END_TOLERANCE_MS) ?? null;
}

export type BoilerPending = { action: "off" } | { action: "timer"; minutes: number; endMs: number };

/** Whether Home Assistant now shows what a command asked for. */
export function pendingDone(hass: Pick<HassLike, "states">, ents: BoilerEntities, pending: BoilerPending): boolean {
  const state = hass.states[ents.switch]?.state;
  if (pending.action === "off") return state === "off";
  if (state !== "on") return false;
  if (!ents.shutdownTime) return true;
  const end = Date.parse(hass.states[ents.shutdownTime]?.state ?? "");
  return !Number.isNaN(end) && Math.abs(end - pending.endMs) <= END_TOLERANCE_MS;
}

/** The service call for letting go of the wheel, a preset or the centre button. */
export function boilerCall(switchId: string, commit: WheelCommit): ServiceCall {
  const target = { entity_id: [switchId] };
  return commit.action === "off"
    ? { domain: "switch", service: "turn_off", data: {}, target }
    : { domain: "switcher_kis", service: "turn_on_with_timer", data: { timer_minutes: commit.minutes }, target };
}

/** The Switcher accepts an auto-off from 1 hour up to 23:59. */
export const AUTO_OFF_MIN = 60;
export const AUTO_OFF_MAX = 23 * 60 + 59;

export function autoOffCall(switchId: string, minutes: number): ServiceCall {
  const m = Math.min(AUTO_OFF_MAX, Math.max(AUTO_OFF_MIN, Math.round(minutes)));
  return { domain: "switcher_kis", service: "set_auto_off", data: { auto_off: minutesToHHMM(m) }, target: { entity_id: [switchId] } };
}

/** Choices for the auto-off picker: every half hour from 1 to 6 hours, plus the current value. */
export function autoOffChoices(current: number | null): number[] {
  const list: number[] = [];
  for (let m = AUTO_OFF_MIN; m <= 6 * 60; m += 30) list.push(m);
  if (current !== null && current >= AUTO_OFF_MIN && current <= AUTO_OFF_MAX && !list.includes(current)) list.push(current);
  return list.sort((a, b) => a - b);
}

/** "2 h", "1 h 30 min", "45 min". */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest} min`;
  return rest === 0 ? `${h} h` : `${h} h ${rest} min`;
}

/**
 * How long this run has been on, and how long it will be on in all: "On 18 of 55 min",
 * "On 65 of 120 min" (always minutes, so it fits on one line inside the wheel; a run is at most
 * 150), "On 0 of 55 min" in its first minute; with no end time "On for 1 h 12 min".
 * Whole minutes: the seconds are already in the big countdown above it.
 */
export function runSoFar(elapsedMs: number, remainingSeconds: number | null): { text: string; spoken: string } {
  const on = Math.max(0, Math.floor(elapsedMs / 60_000));
  if (remainingSeconds === null) {
    const d = on < 1 ? "less than a minute" : formatDuration(on);
    return { text: on < 1 ? "Just started" : `On for ${d}`, spoken: on < 1 ? "just started" : `on for ${spokenMinutes(on)}` };
  }
  const total = Math.max(on, Math.round((elapsedMs + remainingSeconds * 1000) / 60_000));
  const spoken = on < 1 ? `just started, ${spokenMinutes(total)} in all` : `on for ${spokenMinutes(on)} of ${spokenMinutes(total)}`;
  return { text: `On ${on} of ${total} min`, spoken };
}

function spokenMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h === 0 ? "" : `${h} ${h === 1 ? "hour" : "hours"}`;
  const mins = m === 0 && h > 0 ? "" : `${m} ${m === 1 ? "minute" : "minutes"}`;
  return [hours, mins].filter(Boolean).join(" ");
}

/** Find the first Switcher switch, for a card added without an entity. */
export function firstSwitcher(hass: Pick<HassLike, "entities">): string | null {
  const ids = Object.values(hass.entities)
    .filter((e) => e.platform === "switcher_kis" && domainOf(e.entity_id) === "switch")
    .map((e) => e.entity_id)
    .sort();
  return ids[0] ?? null;
}
