import { DEFAULT_HIDDEN_EFFECTS, matchesPattern, sceneKey } from "./scenes";
import type { HassLike } from "./types";

export const COLOUR_MODES: ReadonlySet<string> = new Set(["hs", "rgb", "rgbw", "rgbww", "xy"]);

export interface KelvinRange {
  min: number;
  max: number;
}

export interface RoomCapabilities {
  /** Scenes every light in the room supports, minus hidden ones (names from the first light). */
  effects: string[];
  /** White range every light supports, or null if they don't overlap or none supports white. */
  kelvin: KelvinRange | null;
  /** Lights that support colour. */
  colourLights: string[];
  /** Lights that support colour temperature. */
  whiteLights: string[];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export function supportedColorModes(hass: Pick<HassLike, "states">, entityId: string): string[] {
  return stringList(hass.states[entityId]?.attributes["supported_color_modes"]);
}

export function effectList(hass: Pick<HassLike, "states">, entityId: string): string[] {
  return stringList(hass.states[entityId]?.attributes["effect_list"]);
}

export function supportsColour(hass: Pick<HassLike, "states">, entityId: string): boolean {
  return supportedColorModes(hass, entityId).some((m) => COLOUR_MODES.has(m));
}

export function supportsWhite(hass: Pick<HassLike, "states">, entityId: string): boolean {
  return supportedColorModes(hass, entityId).includes("color_temp");
}

export function kelvinRange(hass: Pick<HassLike, "states">, entityId: string): KelvinRange | null {
  const a = hass.states[entityId]?.attributes;
  const min = a?.["min_color_temp_kelvin"];
  const max = a?.["max_color_temp_kelvin"];
  return typeof min === "number" && typeof max === "number" ? { min, max } : null;
}

/**
 * What the room as a whole can do. Uses every light, available or not: Home Assistant keeps
 * the capability attributes of an unavailable light, so a bulb switched off at the wall doesn't
 * shrink the room's scene list.
 */
export function roomCapabilities(
  hass: Pick<HassLike, "states">,
  lights: string[],
  hiddenEffects: readonly string[] = DEFAULT_HIDDEN_EFFECTS,
): RoomCapabilities {
  const withEffects = lights.map((l) => effectList(hass, l)).filter((l) => l.length > 0);
  let effects: string[] = [];
  if (withEffects.length > 0 && withEffects.length === lights.length) {
    const [first, ...rest] = withEffects as [string[], ...string[][]];
    const restKeys = rest.map((list) => new Set(list.map(sceneKey)));
    effects = first.filter((name) => restKeys.every((keys) => keys.has(sceneKey(name))));
    effects = effects.filter((name) => !matchesPattern(name, hiddenEffects));
  }

  const whiteLights = lights.filter((l) => supportsWhite(hass, l));
  let kelvin: KelvinRange | null = null;
  const ranges = whiteLights.map((l) => kelvinRange(hass, l)).filter((r): r is KelvinRange => r !== null);
  if (ranges.length > 0) {
    const min = Math.max(...ranges.map((r) => r.min));
    const max = Math.min(...ranges.map((r) => r.max));
    kelvin = min <= max ? { min, max } : null;
  }

  return {
    effects,
    kelvin,
    colourLights: lights.filter((l) => supportsColour(hass, l)),
    whiteLights,
  };
}

/** The name a given light uses for a scene (names may differ slightly between bulb models). */
export function effectNameFor(hass: Pick<HassLike, "states">, entityId: string, scene: string): string | null {
  const key = sceneKey(scene);
  return effectList(hass, entityId).find((n) => sceneKey(n) === key) ?? null;
}

/** White presets inside a range: the classic WiZ steps that fit, always including both ends. */
export function whitePresets(range: KelvinRange): number[] {
  const steps = [2200, 2700, 3000, 4000, 5000, 6500];
  const inside = steps.filter((k) => k > range.min && k < range.max);
  return [range.min, ...inside, range.max];
}
