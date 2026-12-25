/**
 * The parts of Home Assistant's frontend `hass` object the cards use.
 * Kept minimal so the core can be tested with plain objects.
 */

export type Attributes = Record<string, unknown>;

export interface HassEntityState {
  entity_id: string;
  state: string;
  attributes: Attributes;
  last_changed: string;
  last_updated: string;
}

/** Entry of `hass.entities` (the frontend's display registry). Disabled entities are absent. */
export interface HassEntityEntry {
  entity_id: string;
  device_id?: string | null;
  area_id?: string | null;
  platform: string;
  translation_key?: string | null;
  hidden?: boolean;
  labels: string[];
  entity_category?: string | null;
  name?: string | null;
}

export interface HassDevice {
  id: string;
  area_id?: string | null;
  name?: string | null;
  name_by_user?: string | null;
  model?: string | null;
}

export interface HassArea {
  area_id: string;
  name: string;
  floor_id?: string | null;
  icon?: string | null;
}

export interface HassFloor {
  floor_id: string;
  name: string;
  level?: number | null;
}

export interface ServiceTarget {
  entity_id: string[];
}

export interface HassLike {
  states: Record<string, HassEntityState>;
  entities: Record<string, HassEntityEntry>;
  devices: Record<string, HassDevice>;
  areas: Record<string, HassArea>;
  floors?: Record<string, HassFloor>;
  user?: { is_admin: boolean; name?: string; id?: string } | null;
  /** `state` is RUNNING once everything has loaded; until then entities can still be missing. */
  config?: { time_zone?: string; version?: string; state?: string };
  callService(domain: string, service: string, data?: Attributes, target?: ServiceTarget): Promise<unknown>;
  callWS<T = unknown>(msg: { type: string; [key: string]: unknown }): Promise<T>;
  /** REST calls (the frontend's `hass.callApi`); saving an automation's config goes this way. */
  callApi?<T = unknown>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T>;
}

export const UNAVAILABLE_STATES: ReadonlySet<string> = new Set(["unavailable", "unknown"]);

export function isAvailable(state: HassEntityState | undefined): state is HassEntityState {
  return !!state && !UNAVAILABLE_STATES.has(state.state);
}

export function domainOf(entityId: string): string {
  const dot = entityId.indexOf(".");
  return dot === -1 ? "" : entityId.slice(0, dot);
}
