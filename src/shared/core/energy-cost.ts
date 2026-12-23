import { dateOf, type StatHour } from "./history";
import type { HassLike } from "./types";

/** A price per kWh's unit, as Home Assistant's Energy settings use it: "<currency>/kWh". */
const PRICE_UNIT = /^([A-Z]{3})\/kWh$/;

/**
 * The electricity price: the configured sensor, or else the one sensor priced per kWh.
 * Null when none is set and there isn't exactly one to pick.
 */
export function findPriceEntity(hass: Pick<HassLike, "states">, configured?: string): string | null {
  if (configured) return configured;
  const found = Object.keys(hass.states).filter(
    (id) => id.startsWith("sensor.") && PRICE_UNIT.test(String(hass.states[id]?.attributes["unit_of_measurement"] ?? "")),
  );
  return found.length === 1 ? found[0]! : null;
}

/** The currency of a price sensor ("ILS" for "ILS/kWh"), or null. */
export function priceCurrency(hass: Pick<HassLike, "states">, priceId: string | null): string | null {
  if (!priceId) return null;
  return PRICE_UNIT.exec(String(hass.states[priceId]?.attributes["unit_of_measurement"] ?? ""))?.[1] ?? null;
}

/**
 * Cost per local day. Each hour with energy is charged from the cost total's own statistics when
 * it has them (the price in force at the time); hours before it existed, and its first (partial)
 * hour, are charged at today's price.
 */
export function costByDay(power: readonly StatHour[], cost: readonly StatHour[], price: number, timeZone?: string): Map<string, number> {
  const recorded = [...cost].filter((h) => typeof h.change === "number" && Number.isFinite(h.change)).sort((a, b) => a.start - b.start);
  const byHour = new Map(recorded.slice(1).map((h) => [h.start, h.change as number]));
  const out = new Map<string, number>();
  for (const h of power) {
    if (typeof h.mean !== "number" || !Number.isFinite(h.mean) || h.mean <= 0) continue;
    const amount = byHour.get(h.start) ?? (h.mean / 1000) * price;
    const date = dateOf(h.start, timeZone);
    out.set(date, (out.get(date) ?? 0) + amount);
  }
  return out;
}

/** "₪7.12", or whole units from 100 up ("₪142"). */
export function formatMoney(amount: number, currency: string, locale?: string): string {
  const digits = Math.abs(amount) < 100 ? 2 : 0;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
  } catch {
    return `${amount.toFixed(digits)} ${currency}`;
  }
}
