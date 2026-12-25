// Checks a card's settings (its YAML). A setting of the wrong kind throws with its name and what
// it should be: Home Assistant shows that as the card's error, instead of a card with parts
// missing. An empty setting is let through: the visual editor leaves those behind.
import { domainOf } from "./types";

export type ConfigRule =
  | "text"
  | "flag"
  /** A list of names. */
  | "list"
  /** An entity from one of these domains. */
  | { entity: readonly string[]; orFalse?: boolean }
  /** Names each with an entity; `optional` ones may be left out. */
  | { entities: readonly string[]; optional?: readonly string[]; orFalse?: boolean }
  /** Names each with a text, all optional. */
  | { texts: readonly string[] };

const isEntityId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(v);
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const a = (word: string) => `${/^[aeiou]/.test(word) ? "an" : "a"} ${word}`;

function problem(value: unknown, rule: ConfigRule): string | null {
  if (rule === "text") return typeof value === "string" || typeof value === "number" ? null : "must be text";
  if (rule === "flag") return typeof value === "boolean" ? null : "must be true or false";
  if (rule === "list") return Array.isArray(value) ? null : "must be a list";
  if ("orFalse" in rule && rule.orFalse && value === false) return null;
  const orFalse = "orFalse" in rule && rule.orFalse ? ", or false" : "";
  if ("entity" in rule) {
    if (isEntityId(value) && rule.entity.includes(domainOf(value))) return null;
    return `must be ${rule.entity.map((d) => a(`${d} entity`)).join(" or ")}${orFalse}`;
  }
  if ("texts" in rule) {
    if (!isMap(value)) return `must have named settings (${rule.texts.join(", ")})`;
    const bad = Object.entries(value).find(([, v]) => v !== null && v !== undefined && typeof v !== "string");
    return bad ? `has a ${bad[0]} that isn't text` : null;
  }
  if (!isMap(value)) return `must name its entities (${rule.entities.join(", ")})${orFalse}`;
  const missing = rule.entities.filter((k) => !isEntityId(value[k]));
  if (missing.length) return `needs an entity for ${missing.join(", ")}`;
  const bad = (rule.optional ?? []).find((k) => value[k] !== undefined && value[k] !== null && value[k] !== "" && !isEntityId(value[k]));
  return bad ? `needs an entity for ${bad}` : null;
}

/** Throws on the first setting that isn't what its rule says. */
export function checkConfig<T extends object>(config: T | null | undefined, rules: Partial<Record<keyof T, ConfigRule>>): asserts config is T {
  if (!isMap(config)) throw new Error("Invalid configuration");
  for (const [key, rule] of Object.entries(rules) as [string, ConfigRule][]) {
    const value = (config as Record<string, unknown>)[key];
    if (value === undefined || value === null || value === "") continue;
    const p = problem(value, rule);
    if (p) throw new Error(`${key} ${p}`);
  }
}
