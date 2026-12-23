import { describe, expect, it } from "vitest";
import { costByDay, findPriceEntity, formatMoney, priceCurrency } from "../src/shared/core/energy-cost";

const TZ = "Europe/Athens"; // UTC+2 in December
const H = 3600_000;
/** 19 Dec 2026, 00:00 in that time zone. */
const DAY = Date.parse("2026-12-18T22:00:00Z");

const states = (entries: Record<string, string>) =>
  ({ states: Object.fromEntries(Object.entries(entries).map(([id, unit]) => [id, { entity_id: id, state: "1", attributes: { unit_of_measurement: unit } }])) }) as never;

describe("energy cost", () => {
  it("finds the one sensor priced per kWh, unless one is configured", () => {
    const hass = states({ "sensor.electricity_price": "ILS/kWh", "sensor.boiler_power": "W", "input_number.base": "agorot/kWh" });
    expect(findPriceEntity(hass)).toBe("sensor.electricity_price");
    expect(findPriceEntity(hass, "sensor.other")).toBe("sensor.other");
    expect(priceCurrency(hass, "sensor.electricity_price")).toBe("ILS");
    expect(priceCurrency(hass, "sensor.boiler_power")).toBeNull();
  });

  it("two prices per kWh: neither is picked", () => {
    expect(findPriceEntity(states({ "sensor.a": "ILS/kWh", "sensor.b": "EUR/kWh" }))).toBeNull();
    expect(findPriceEntity(states({}))).toBeNull();
  });

  it("charges each hour at the price, per local day", () => {
    const power = [
      { start: DAY - 2 * H, mean: 2500 }, // 18 Dec, 22:00: 2.5 kWh
      { start: DAY + 6 * H, mean: 2000 }, // 19 Dec: 2 kWh
      { start: DAY + 7 * H, mean: 0 },
      { start: DAY + 8 * H, mean: null },
    ];
    const out = costByDay(power, [], 0.6, TZ);
    expect(out.get("2026-12-18")).toBeCloseTo(1.5);
    expect(out.get("2026-12-19")).toBeCloseTo(1.2);
    expect(out.size).toBe(2);
  });

  it("uses the cost total's own hours once it has them, but not its first (partial) hour", () => {
    const power = [6, 7, 8].map((h) => ({ start: DAY + h * H, mean: 1000 }));
    const cost = [
      { start: DAY + 7 * H, change: 0.1 }, // the hour it was created in: partial
      { start: DAY + 8 * H, change: 0.75 }, // charged at a later price
    ];
    // 06:00 and 07:00 at today's price (0.6 each), 08:00 from the cost total.
    expect(costByDay(power, cost, 0.6, TZ).get("2026-12-19")).toBeCloseTo(0.6 + 0.6 + 0.75);
  });

  it("formats money: cents below 100, whole units from 100", () => {
    expect(formatMoney(7.123, "ILS", "en")).toBe("₪7.12");
    expect(formatMoney(142.4, "ILS", "en")).toBe("₪142");
    expect(formatMoney(0, "ILS", "en")).toBe("₪0.00");
    expect(formatMoney(3, "XYZ1", "en")).toBe("3.00 XYZ1");
  });
});
