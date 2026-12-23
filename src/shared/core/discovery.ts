import { domainOf, type HassLike } from "./types";

export interface DiscoveryConfig {
  /** Show one area only. */
  area?: string | null;
  /** Areas listed here come first, in this order. */
  area_order?: string[];
  exclude_areas?: string[];
  /** Only lights from these integrations (e.g. ["wiz"]). Empty or unset: all lights. */
  platforms?: string[];
  /** Put lights without an area into an "Other lights" room. Default true. */
  include_unassigned?: boolean;
}

export interface Room {
  /** null for the "Other lights" room. */
  area_id: string | null;
  name: string;
  /** Light entity IDs, ordered by display name. */
  lights: string[];
  /** `number` entities with translation_key `effect_speed` on the room's light devices. */
  speedEntities: string[];
}

export const OTHER_ROOM_NAME = "Other lights";

/** Area of an entity: its own area, else its device's area (the WiZ case). */
export function entityArea(hass: Pick<HassLike, "entities" | "devices">, entityId: string): string | null {
  const entry = hass.entities[entityId];
  if (!entry) return null;
  if (entry.area_id) return entry.area_id;
  const device = entry.device_id ? hass.devices[entry.device_id] : undefined;
  return device?.area_id ?? null;
}

/** Display name of an entity: friendly_name, else registry name, else the object id. */
export function entityName(hass: Pick<HassLike, "states" | "entities">, entityId: string): string {
  const friendly = hass.states[entityId]?.attributes["friendly_name"];
  if (typeof friendly === "string" && friendly.trim()) return friendly.trim();
  const name = hass.entities[entityId]?.name;
  if (name) return name;
  return entityId.slice(entityId.indexOf(".") + 1);
}

/**
 * Drop the area name from the start of a light's name: "Study Desk Lamp" → "Desk Lamp".
 * Leaves the name alone if nothing would be left.
 */
export function shortName(name: string, areaName: string | null | undefined): string {
  if (!areaName) return name;
  const lower = name.toLowerCase();
  const prefix = areaName.toLowerCase();
  if (lower.startsWith(prefix)) {
    const rest = name.slice(areaName.length).replace(/^[\s:·\-–—/]+/, "").trim();
    if (rest) return rest.charAt(0).toUpperCase() + rest.slice(1);
  }
  return name;
}

function isCandidateLight(hass: HassLike, entityId: string, platforms: string[] | undefined): boolean {
  const entry = hass.entities[entityId];
  if (!entry || domainOf(entityId) !== "light") return false;
  if (entry.hidden) return false;
  if (entry.entity_category) return false;
  if (platforms && platforms.length > 0 && !platforms.includes(entry.platform)) return false;
  return true;
}

function compareAreas(hass: HassLike, a: string, b: string): number {
  const fa = hass.areas[a]?.floor_id;
  const fb = hass.areas[b]?.floor_id;
  if (fa !== fb) {
    const la = fa ? (hass.floors?.[fa]?.level ?? 0) : Number.POSITIVE_INFINITY;
    const lb = fb ? (hass.floors?.[fb]?.level ?? 0) : Number.POSITIVE_INFINITY;
    if (la !== lb) return la - lb;
  }
  const na = hass.areas[a]?.name ?? a;
  const nb = hass.areas[b]?.name ?? b;
  return na.localeCompare(nb);
}

/** Group the lights into rooms by area. Pure: same input, same output. */
export function discoverRooms(hass: HassLike, config: DiscoveryConfig = {}): Room[] {
  const exclude = new Set(config.exclude_areas ?? []);
  const includeUnassigned = config.include_unassigned ?? true;
  const byArea = new Map<string | null, string[]>();

  for (const entityId of Object.keys(hass.entities)) {
    if (!isCandidateLight(hass, entityId, config.platforms)) continue;
    let area = entityArea(hass, entityId);
    if (area && !hass.areas[area]) area = null; // area was deleted
    if (area && exclude.has(area)) continue;
    if (!area && !includeUnassigned) continue;
    if (config.area && area !== config.area) continue;
    const list = byArea.get(area) ?? [];
    list.push(entityId);
    byArea.set(area, list);
  }

  // Speed entities by device.
  const speedByDevice = new Map<string, string[]>();
  for (const entry of Object.values(hass.entities)) {
    if (entry.translation_key !== "effect_speed" || domainOf(entry.entity_id) !== "number" || !entry.device_id) continue;
    const list = speedByDevice.get(entry.device_id) ?? [];
    list.push(entry.entity_id);
    speedByDevice.set(entry.device_id, list);
  }

  const order = config.area_order ?? [];
  const areaIds = [...byArea.keys()].filter((a): a is string => a !== null);
  areaIds.sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return compareAreas(hass, a, b);
  });

  const rooms: Room[] = [];
  const build = (areaId: string | null): Room => {
    const lights = [...(byArea.get(areaId) ?? [])].sort((a, b) =>
      entityName(hass, a).localeCompare(entityName(hass, b)),
    );
    const speedEntities = lights.flatMap((l) => {
      const device = hass.entities[l]?.device_id;
      return device ? (speedByDevice.get(device) ?? []) : [];
    });
    return {
      area_id: areaId,
      name: areaId ? (hass.areas[areaId]?.name ?? areaId) : OTHER_ROOM_NAME,
      lights,
      speedEntities,
    };
  };
  for (const a of areaIds) rooms.push(build(a));
  if (byArea.has(null)) rooms.push(build(null));
  return rooms;
}

/** Entities that share a device with `entityId` (the boiler's sensors are found this way). */
export function deviceSiblings(hass: Pick<HassLike, "entities">, entityId: string): string[] {
  const device = hass.entities[entityId]?.device_id;
  if (!device) return [];
  return Object.values(hass.entities)
    .filter((e) => e.device_id === device && e.entity_id !== entityId)
    .map((e) => e.entity_id);
}
