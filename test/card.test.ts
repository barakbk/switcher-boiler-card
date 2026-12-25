// @vitest-environment happy-dom
/**
 * The card against a made-up Home Assistant: one Switcher water heater with its sensors, two
 * programs and the automation that runs them. Nothing here comes from a real home.
 */
import { afterEach, describe, expect, it } from "vitest";
import "../src/local-boiler-card";

type Call = { domain: string; service: string; data?: Record<string, unknown>; target?: { entity_id: string[] } };
type Card = HTMLElement & { hass: unknown; setConfig(c: Record<string, unknown>): void; updateComplete: Promise<boolean> };

const NOW = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

function makeHass(opts: { admin?: boolean; on?: boolean; automation?: "on" | "off" | null } = {}) {
  const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({
    entity_id, state, attributes, last_changed: iso(NOW - 25 * 60_000), last_updated: iso(NOW - 25 * 60_000),
  });
  const sw = (entity_id: string, extra: Record<string, unknown> = {}) => ({ entity_id, platform: "switcher_kis", device_id: "heater", labels: [], ...extra });
  const states: Record<string, ReturnType<typeof st>> = {
    "switch.water_heater": st("switch.water_heater", opts.on === false ? "off" : "on", { friendly_name: "Water heater" }),
    "sensor.water_heater_remaining_time": st("sensor.water_heater_remaining_time", iso(NOW + 35 * 60_000), { device_class: "timestamp" }),
    "sensor.water_heater_auto_shutdown": st("sensor.water_heater_auto_shutdown", "120"),
    "sensor.water_heater_power": st("sensor.water_heater_power", "2410", { device_class: "power", unit_of_measurement: "W" }),
    "schedule.boiler_weekday_mornings": st("schedule.boiler_weekday_mornings", "off", { friendly_name: "Boiler · Weekday mornings", next_event: iso(NOW + 16 * 3600_000) }),
  };
  if (opts.automation !== null) states["automation.boiler_run_programs"] = st("automation.boiler_run_programs", opts.automation ?? "on");
  const calls: Call[] = [];
  const ws: string[] = [];
  const hass = {
    states,
    entities: {
      "switch.water_heater": sw("switch.water_heater", { name: "Water heater" }),
      "sensor.water_heater_remaining_time": sw("sensor.water_heater_remaining_time", { translation_key: "shutdown_time" }),
      "sensor.water_heater_auto_shutdown": sw("sensor.water_heater_auto_shutdown", { translation_key: "auto_off" }),
      "sensor.water_heater_power": sw("sensor.water_heater_power"),
      "schedule.boiler_weekday_mornings": { entity_id: "schedule.boiler_weekday_mornings", platform: "schedule", labels: ["boiler_program"] },
      "automation.boiler_run_programs": { entity_id: "automation.boiler_run_programs", platform: "automation", labels: [] },
    },
    devices: { heater: { id: "heater", name: "Water heater" } },
    areas: {},
    user: { is_admin: opts.admin ?? true, name: "Test user", id: "user1" },
    config: { time_zone: "UTC" },
    callService: async (domain: string, service: string, data?: Record<string, unknown>, target?: { entity_id: string[] }) => void calls.push({ domain, service, data, target }),
    callWS: async (msg: { type: string }) => {
      ws.push(msg.type);
      if (msg.type === "schedule/list") {
        const block = [{ from: "06:15:00", to: "06:45:00" }];
        return [{ id: "boiler_weekday_mornings", name: "Boiler · Weekday mornings", monday: block, tuesday: block, wednesday: block, thursday: block, friday: block }];
      }
      return msg.type.startsWith("recorder/") || msg.type.startsWith("history/") ? {} : [];
    },
  };
  return { hass, calls, ws };
}

let card: Card | null = null;
afterEach(() => {
  card?.remove();
  card = null;
});

async function mount(hass: unknown, config: Record<string, unknown> = { entity: "switch.water_heater" }) {
  card = document.createElement("switcher-heater-card") as unknown as Card;
  card.setConfig({ type: "custom:switcher-heater-card", ...config });
  card.hass = hass;
  document.body.append(card);
  for (let i = 0; i < 5; i++) {
    await card.updateComplete;
    await new Promise((r) => setTimeout(r, 0));
  }
  return card;
}
const text = (c: Card) => c.shadowRoot!.textContent!.replace(/\s+/g, " ");
const buttons = (c: Card) => [...c.shadowRoot!.querySelectorAll("button")];

describe("Switcher heater card", () => {
  it("registers itself for the card picker under its public name", () => {
    expect(customElements.get("switcher-heater-card")).toBeDefined();
    expect(customElements.get("switcher-heater-wheel")).toBeDefined();
    const entry = (window as unknown as { customCards: { type: string; name: string }[] }).customCards.find((c) => c.type === "switcher-heater-card");
    expect(entry?.name).toBe("Switcher heater");
  });

  it("rejects a bad configuration", () => {
    const c = document.createElement("switcher-heater-card") as unknown as Card;
    expect(() => c.setConfig({ type: "custom:switcher-heater-card", presets: [15, 200] })).toThrow(/presets/);
    expect(() => c.setConfig({ type: "custom:switcher-heater-card", center_minutes: 0 })).toThrow(/center_minutes/);
  });

  it("picks the first Switcher for a new card", () => {
    const ctor = customElements.get("switcher-heater-card") as unknown as { getStubConfig(h: unknown): unknown };
    expect(ctor.getStubConfig(makeHass().hass)).toEqual({ entity: "switch.water_heater" });
    expect(ctor.getStubConfig({ ...makeHass().hass, entities: {} })).toEqual({});
  });

  it("shows the switch's name, the time left, readings and the programs", async () => {
    const c = await mount(makeHass().hass);
    const t = text(c);
    expect(t).toContain("Water heater");
    expect(t).toMatch(/3[45]:\d\d/); // about 35 minutes left
    expect(t).toContain("2,410 W");
    expect(t).toContain("Weekday mornings");
    expect(t).toContain("Mon–Fri");
    expect(t).not.toContain("Programs won't run");
  });

  it("a quick timer starts the Switcher's own timer", async () => {
    const { hass, calls } = makeHass({ on: false });
    const c = await mount(hass);
    buttons(c).find((b) => b.textContent!.trim() === "30 min")!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toContainEqual({ domain: "switcher_kis", service: "turn_on_with_timer", data: { timer_minutes: 30 }, target: { entity_id: ["switch.water_heater"] } });
  });

  it("warns when the automation that runs the programs is missing or off", async () => {
    expect(text(await mount(makeHass({ automation: null }).hass))).toContain("Programs won't run");
    card!.remove();
    expect(text(await mount(makeHass({ automation: "off" }).hass))).toContain("Programs are paused");
  });

  it("users who aren't admins can't add programs, and the card doesn't ask for admin-only data", async () => {
    const { hass, ws } = makeHass({ admin: false });
    const c = await mount(hass);
    expect(buttons(c).some((b) => b.textContent!.trim() === "Add")).toBe(false);
    expect(ws).not.toContain("schedule/list");
  });

  it("says what to do when no Switcher is found", async () => {
    const { hass } = makeHass();
    const c = await mount({ ...hass, entities: {}, states: {} }, {});
    expect(text(c)).toContain("No Switcher boiler found");
  });
});
