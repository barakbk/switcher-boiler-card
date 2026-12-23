import type { RGB } from "./colour";

export type SceneGroup = "Whites" | "Functional" | "Progressive" | "Dynamic" | "Seasonal" | "Other";

export const SCENE_GROUPS: readonly SceneGroup[] = ["Whites", "Functional", "Progressive", "Dynamic", "Seasonal", "Other"];

export interface SceneInfo {
  group: SceneGroup;
  /** Colour used for the chip and the room tint. */
  rgb: RGB;
  icon: string;
}

/** Key used to compare scene names across bulbs: "Wake-up", "Wake up" and "wake_up" match. */
export function sceneKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// The WiZ scene catalogue (names as the WiZ integration reports them).
const CATALOGUE: Record<string, SceneInfo> = {
  "Warm white": { group: "Whites", rgb: [255, 180, 107], icon: "mdi:white-balance-incandescent" },
  "Daylight": { group: "Whites", rgb: [255, 228, 206], icon: "mdi:white-balance-sunny" },
  "Cool white": { group: "Whites", rgb: [235, 238, 255], icon: "mdi:snowflake" },
  "Golden white": { group: "Whites", rgb: [255, 196, 120], icon: "mdi:white-balance-incandescent" },
  "White": { group: "Whites", rgb: [255, 244, 229], icon: "mdi:lightbulb-outline" },
  "Night light": { group: "Whites", rgb: [255, 138, 40], icon: "mdi:weather-night" },
  "Focus": { group: "Functional", rgb: [240, 240, 255], icon: "mdi:target" },
  "Relax": { group: "Functional", rgb: [255, 170, 90], icon: "mdi:sofa" },
  "TV time": { group: "Functional", rgb: [120, 120, 255], icon: "mdi:television" },
  "Cozy": { group: "Functional", rgb: [255, 150, 70], icon: "mdi:fireplace" },
  "True colors": { group: "Functional", rgb: [255, 240, 230], icon: "mdi:palette" },
  "Plantgrowth": { group: "Functional", rgb: [200, 80, 255], icon: "mdi:sprout" },
  "Wake-up": { group: "Progressive", rgb: [255, 200, 120], icon: "mdi:weather-sunset-up" },
  "Bedtime": { group: "Progressive", rgb: [255, 140, 60], icon: "mdi:bed" },
  "Dim-to-warm": { group: "Progressive", rgb: [255, 160, 80], icon: "mdi:brightness-6" },
  "Ocean": { group: "Dynamic", rgb: [0, 150, 255], icon: "mdi:waves" },
  "Romance": { group: "Dynamic", rgb: [255, 60, 120], icon: "mdi:heart" },
  "Sunset": { group: "Dynamic", rgb: [255, 110, 40], icon: "mdi:weather-sunset" },
  "Party": { group: "Dynamic", rgb: [255, 0, 200], icon: "mdi:party-popper" },
  "Fireplace": { group: "Dynamic", rgb: [255, 90, 20], icon: "mdi:fire" },
  "Forest": { group: "Dynamic", rgb: [40, 200, 80], icon: "mdi:pine-tree" },
  "Pastel colors": { group: "Dynamic", rgb: [255, 180, 220], icon: "mdi:palette-swatch" },
  "Deep dive": { group: "Dynamic", rgb: [0, 80, 200], icon: "mdi:diving-scuba" },
  "Jungle": { group: "Dynamic", rgb: [60, 180, 40], icon: "mdi:palm-tree" },
  "Mojito": { group: "Dynamic", rgb: [120, 230, 120], icon: "mdi:glass-cocktail" },
  "Club": { group: "Dynamic", rgb: [180, 0, 255], icon: "mdi:music" },
  "Candlelight": { group: "Dynamic", rgb: [255, 140, 50], icon: "mdi:candle" },
  "Pulse": { group: "Dynamic", rgb: [255, 220, 180], icon: "mdi:pulse" },
  "Steampunk": { group: "Dynamic", rgb: [255, 150, 60], icon: "mdi:cog" },
  "Alarm": { group: "Dynamic", rgb: [255, 40, 40], icon: "mdi:alarm-light" },
  "Snowy sky": { group: "Dynamic", rgb: [200, 230, 255], icon: "mdi:weather-snowy" },
  "Spring": { group: "Seasonal", rgb: [160, 230, 120], icon: "mdi:flower" },
  "Summer": { group: "Seasonal", rgb: [255, 200, 60], icon: "mdi:white-balance-sunny" },
  "Fall": { group: "Seasonal", rgb: [230, 120, 40], icon: "mdi:leaf-maple" },
  "Christmas": { group: "Seasonal", rgb: [220, 30, 30], icon: "mdi:pine-tree" },
  "Halloween": { group: "Seasonal", rgb: [255, 120, 0], icon: "mdi:halloween" },
  "Diwali": { group: "Seasonal", rgb: [255, 170, 30], icon: "mdi:lamp" },
};

const BY_KEY = new Map(Object.entries(CATALOGUE).map(([name, info]) => [sceneKey(name), info]));

const UNKNOWN: SceneInfo = { group: "Other", rgb: [255, 220, 180], icon: "mdi:lightbulb" };

export function sceneInfo(name: string): SceneInfo {
  return BY_KEY.get(sceneKey(name)) ?? UNKNOWN;
}

/** Group scene names for the full list, each group in catalogue order then alphabetical. */
export function groupScenes(names: string[]): { group: SceneGroup; scenes: string[] }[] {
  const order = new Map(Object.keys(CATALOGUE).map((n, i) => [sceneKey(n), i]));
  const groups = new Map<SceneGroup, string[]>();
  for (const name of names) {
    const g = sceneInfo(name).group;
    const list = groups.get(g) ?? [];
    list.push(name);
    groups.set(g, list);
  }
  return SCENE_GROUPS.filter((g) => groups.has(g)).map((group) => ({
    group,
    scenes: (groups.get(group) ?? []).sort((a, b) => {
      const ia = order.get(sceneKey(a)) ?? Number.MAX_SAFE_INTEGER;
      const ib = order.get(sceneKey(b)) ?? Number.MAX_SAFE_INTEGER;
      return ia !== ib ? ia - ib : a.localeCompare(b);
    }),
  }));
}

/** `true` if `name` matches one of the patterns; `*` matches any run of characters, case is ignored. */
export function matchesPattern(name: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => {
    const re = new RegExp(
      "^" + p.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$",
      "i",
    );
    return re.test(name);
  });
}

export const DEFAULT_HIDDEN_EFFECTS: readonly string[] = ["Rhythm", "Custom Mode *"];
