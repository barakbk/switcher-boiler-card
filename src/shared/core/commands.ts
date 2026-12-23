import { effectNameFor, supportsColour, supportsWhite } from "./capabilities";
import type { HS } from "./colour";
import { isAvailable, type Attributes, type HassLike } from "./types";

/** One Home Assistant action call, always aimed at an explicit list of entities. */
export interface ServiceCall {
  domain: string;
  service: string;
  data: Attributes;
  target: { entity_id: string[] };
}

type States = Pick<HassLike, "states">;

export function availableOnly(hass: States, entities: string[]): string[] {
  return entities.filter((e) => isAvailable(hass.states[e]));
}

function call(domain: string, service: string, entities: string[], data: Attributes = {}): ServiceCall[] {
  return entities.length === 0 ? [] : [{ domain, service, data, target: { entity_id: [...entities] } }];
}

export function turnOn(hass: States, lights: string[]): ServiceCall[] {
  return call("light", "turn_on", availableOnly(hass, lights));
}

export function turnOff(hass: States, lights: string[]): ServiceCall[] {
  return call("light", "turn_off", availableOnly(hass, lights));
}

/** Dim the lights that are on; if none are on, switch every available light on at that level. */
export function setBrightness(hass: States, lights: string[], pct: number): ServiceCall[] {
  const level = Math.min(100, Math.max(1, Math.round(pct)));
  const available = availableOnly(hass, lights);
  const on = available.filter((l) => hass.states[l]?.state === "on");
  return call("light", "turn_on", on.length > 0 ? on : available, { brightness_pct: level });
}

/** Apply a scene. Lights are grouped by the exact name each one uses for it. */
export function applyScene(hass: States, lights: string[], scene: string): ServiceCall[] {
  const byName = new Map<string, string[]>();
  for (const l of availableOnly(hass, lights)) {
    const name = effectNameFor(hass, l, scene);
    if (!name) continue;
    const list = byName.get(name) ?? [];
    list.push(l);
    byName.set(name, list);
  }
  return [...byName.entries()].flatMap(([name, ls]) => call("light", "turn_on", ls, { effect: name }));
}

/** White temperature; Home Assistant clamps it to each bulb's own range. */
export function setWhite(hass: States, lights: string[], kelvin: number): ServiceCall[] {
  const targets = availableOnly(hass, lights).filter((l) => supportsWhite(hass, l));
  return call("light", "turn_on", targets, { color_temp_kelvin: Math.round(kelvin) });
}

/** Colour, sent only to the lights that support it. */
export function setColour(hass: States, lights: string[], hs: HS): ServiceCall[] {
  const targets = availableOnly(hass, lights).filter((l) => supportsColour(hass, l));
  return call("light", "turn_on", targets, { hs_color: [Math.round(hs[0] * 10) / 10, Math.round(hs[1] * 10) / 10] });
}

/** Effect speed on the speed entities that are currently available (they exist only during dynamic scenes). */
export function setSpeed(hass: States, speedEntities: string[], value: number): ServiceCall[] {
  const targets = availableOnly(hass, speedEntities);
  return call("number", "set_value", targets, { value: Math.round(value) });
}

/** Sends the calls together. For calls that don't depend on each other, such as one room's lights. */
export async function runCalls(hass: Pick<HassLike, "callService">, calls: ServiceCall[]): Promise<void> {
  await Promise.all(calls.map((c) => hass.callService(c.domain, c.service, c.data, c.target)));
}

/**
 * Sends the calls one after another, each after the previous one has finished, and stops at the
 * first that fails. For calls whose order matters, such as a pause starting its timer before the
 * "paused until resumed" switch goes off (otherwise an automation sees no pause in between).
 */
export async function runCallsInOrder(hass: Pick<HassLike, "callService">, calls: ServiceCall[]): Promise<void> {
  for (const c of calls) await hass.callService(c.domain, c.service, c.data, c.target);
}

/**
 * Throttle for a drag: sends at most once per `ms`, and always sends the last value.
 * `flush()` sends a pending value at once (on release).
 */
export function createThrottle<T>(send: (value: T) => void, ms: number) {
  let last = Number.NEGATIVE_INFINITY;
  let pending: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const fire = () => {
    timer = null;
    if (!pending) return;
    const { value } = pending;
    pending = null;
    last = Date.now();
    send(value);
  };

  return {
    push(value: T) {
      pending = { value };
      const wait = last + ms - Date.now();
      if (wait <= 0) {
        if (timer) clearTimeout(timer);
        fire();
      } else if (!timer) {
        timer = setTimeout(fire, wait);
      }
    },
    flush() {
      if (timer) clearTimeout(timer);
      fire();
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}
