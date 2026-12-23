import { html, LitElement, nothing, type TemplateResult } from "lit";
import {
  autoOffCall, autoOffChoices, boilerCall, boilerStatus, findBoilerEntities, firstSwitcher, formatDuration, pendingDone,
  readAutoOff, readNumber, runningPreset, runSoFar, type BoilerEntities, type BoilerPending, type BoilerStatus,
} from "./shared/core/boiler";
import { runCalls } from "./shared/core/commands";
import { entityName } from "./shared/core/discovery";
import { costByDay, findPriceEntity, formatMoney, priceCurrency } from "./shared/core/energy-cost";
import {
  buildRuns, currentRunStart, dateOf, dayHeading, energyByDay, formatLength, KIND_LABEL, programName, runDetail, startOfDate, summariseDays, userNames,
  type HistoryPoint, type LogbookEntry, type Run, type RunKind, type StatHour,
} from "./shared/core/history";
import {
  addDays, blocksToRows, configFor, dateLabel, daysLabel, DEFAULT_PROGRAM_LABEL, defaultProgramName, displayName, isDate,
  lengthChoices, localNow, nameTaken, nextOccurrence, onceIsOver, onceStartPassed, PROGRAM_PREFIX, programEntities, rowsToBlocks,
  scheduleName, setRowEnabled, splitFinished, startFromNow, validateRows, VALIDATION_TEXT, WEEK_FROM_SUNDAY, weekdayOf,
  type LocalNow, type ProgramRow, type ScheduleConfig, type Weekday,
} from "./shared/core/programs";
import { clockTime, formatRemaining } from "./shared/core/time";
import { isAvailable, type HassLike } from "./shared/core/types";
import { commitFor, DEFAULT_ANCHORS, ringFill, TIMER_MAX, WHEEL_MAX, type WheelCommit } from "./shared/core/wheel";
import { defineOnce } from "./shared/ui/define";
import { errorText, ToastController } from "./shared/ui/feedback";
import { sharedStyles } from "./shared/ui/shared-styles";
import { boilerStyles } from "./styles";
import type { WheelValueEvent } from "./wheel";
import "./wheel";

export const BOILER_CARD_VERSION = "0.10.1";

export interface BoilerCardConfig {
  type: string;
  /** The Switcher switch. Every sensor is found through its device. Default: the first Switcher. */
  entity?: string;
  title?: string;
  anchors?: number[];
  presets?: number[];
  /** What the centre button starts, in minutes. */
  center_minutes?: number;
  /** The label that marks schedule helpers as boiler programs. */
  program_label?: string;
  /** The automation that runs the programs, checked so the card can say when programs won't run. */
  automation?: string;
  show_programs?: boolean;
  /** The History tab. Default: shown. */
  show_history?: boolean;
  /** The electricity price per kWh, for costs on the History tab. Default: the one sensor priced per kWh. */
  price?: string;
}

/** The History tab lists this many days, today included. */
export const HISTORY_DAYS = 10;
/** How far back the logbook is read for the start of the run going now. */
export const RUN_LOOKBACK_MS = 24 * 3600_000;
/** Days of runs listed before "Show more": the week chart above already covers them all. */
export const HISTORY_FIRST_DAYS = 3;
/** The week chart and its totals. */
const WEEK_DAYS = 7;
/** Read the history again this long after a change of the boiler's state (it settles first). */
const HISTORY_REFRESH_MS = 3000;
/** Opening the tab again after this long reads the history again. */
const HISTORY_STALE_MS = 60_000;

type Tab = "control" | "history";
type HistoryFilter = RunKind | "all";

interface HistoryData {
  entries: LogbookEntry[];
  shutdown: HistoryPoint[];
  power: StatHour[];
  /** The cost total's hourly growth, when the boiler has one. */
  cost: StatHour[];
  /** User names from the user list (admins only). */
  users: Record<string, string>;
  loadedAt: number;
}

interface HistoryState {
  loading: boolean;
  error: string | null;
  data: HistoryData | null;
}

const KIND_ORDER: readonly RunKind[] = ["scheduled", "manual", "outside"];

/** Small line icons for the three kinds (drawn here: the card loads no icon set). */
const KIND_ICON: Record<RunKind, TemplateResult> = {
  scheduled: html`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"></rect><path d="M4 10h16M9 3v4M15 3v4M12 13v3l2 1"></path></svg>`,
  manual: html`<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M4 21c1-4 4-6 8-6s7 2 8 6"></path></svg>`,
  outside: html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v8M7 6.5a7 7 0 1 0 10 0"></path></svg>`,
};

export const DEFAULT_AUTOMATION = "automation.boiler_run_programs";
export const DEFAULT_PRESETS: readonly number[] = [15, 30, 45, 60];
/** The Switcher reports the new shutdown time about 4 s after a command (Phase 0, P6). */
export const PENDING_TIMEOUT_MS = 10_000;
const PROGRAM_ICON = "mdi:water-boiler";

const DAY_SHORT: Record<Weekday, string> = {
  sunday: "Sun", monday: "Mon", tuesday: "Tue", wednesday: "Wed", thursday: "Thu", friday: "Fri", saturday: "Sat",
};

interface Draft {
  name: string;
  /** A one-time run on `date` instead of a weekly run on `days`. */
  once: boolean;
  days: Weekday[];
  date: string;
  start: string;
  minutes: number;
  enabled: boolean;
}

interface Sheet {
  /** null: a new program. */
  entityId: string | null;
  /** Which run of the program is being edited; null: a new run. */
  row: number | null;
  draft: Draft;
  errors: string[];
  confirmDelete: boolean;
  busy: boolean;
}

export class LocalBoilerCard extends LitElement {
  static override properties = {
    _config: { state: true },
    _drag: { state: true },
    _sheet: { state: true },
    _configs: { state: true },
    _tab: { state: true },
    _history: { state: true },
    _filter: { state: true },
    _allDays: { state: true },
  };

  static override styles = [sharedStyles, boilerStyles];

  declare _config: BoilerCardConfig | undefined;
  declare _drag: number | undefined;
  declare _sheet: Sheet | null;
  /** Stored program schedules (admins only); null until loaded. */
  declare _configs: ScheduleConfig[] | null;
  declare _tab: Tab;
  /** The History tab's data: read when the tab is opened, never before. */
  declare _history: HistoryState;
  declare _filter: HistoryFilter;
  /** Every day's runs listed, after "Show more". */
  declare _allDays: boolean;

  /** Number of renders, for the "no needless re-render" test. */
  renderCount = 0;
  /** The clock (replaceable in tests). */
  clock: () => number = () => Date.now();

  private _hass?: HassLike;
  private ents: BoilerEntities | null = null;
  private relevant = new Set<string>();
  private programIds: string[] = [];
  private pending: BoilerPending | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private autoOffPending: { minutes: number; timer: ReturnType<typeof setTimeout> } | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private toasts = new ToastController(this);
  private loading: Promise<void> | null = null;
  private historyLoading: Promise<void> | null = null;
  private historyTimer: ReturnType<typeof setTimeout> | null = null;
  /** The run's start from the logbook, read once for each value of the switch's last_changed. */
  private runStart: { key: string; at: number | null } | null = null;

  constructor() {
    super();
    this._config = undefined;
    this._drag = undefined;
    this._sheet = null;
    this._configs = null;
    this._tab = "control";
    this._history = { loading: false, error: null, data: null };
    this._filter = "all";
    this._allDays = false;
  }

  // ------------------------------------------------------------------ Home Assistant API

  setConfig(config: BoilerCardConfig): void {
    if (!config || typeof config !== "object") throw new Error("Invalid configuration");
    // Anchors are places on one round (they repeat on every round); quick timers go up to the longest timer.
    for (const [key, max] of [["anchors", WHEEL_MAX], ["presets", TIMER_MAX]] as const) {
      const v = config[key];
      if (v !== undefined && v !== null && (!Array.isArray(v) || v.some((n) => typeof n !== "number" || n < 0 || n > max))) {
        throw new Error(`${key} must be a list of minutes from 0 to ${max}`);
      }
    }
    const c = config.center_minutes;
    if (c !== undefined && (typeof c !== "number" || c < 1 || c > 150)) throw new Error("center_minutes must be 1 to 150");
    this._config = { ...config };
    this.recompute();
  }

  set hass(hass: HassLike) {
    const old = this._hass;
    this._hass = hass;
    let changed = false;
    if (!old || old.entities !== hass.entities || old.devices !== hass.devices) {
      this.recompute();
      changed = true;
    } else {
      for (const id of this.relevant) {
        if (old.states[id] !== hass.states[id]) {
          changed = true;
          break;
        }
      }
    }
    // A run started or ended while the history is open: read it again once the state settles.
    if (this._tab === "history" && this.ents && old && old.states[this.ents.switch] !== hass.states[this.ents.switch]) {
      if (this.historyTimer) clearTimeout(this.historyTimer);
      this.historyTimer = setTimeout(() => {
        this.historyTimer = null;
        void this.loadHistory();
      }, HISTORY_REFRESH_MS);
    }
    if (this.pending && this.ents && pendingDone(hass, this.ents, this.pending)) this.setPending(null);
    if (this.autoOffPending && this.ents && readAutoOff(hass, this.ents) === this.autoOffPending.minutes) {
      clearTimeout(this.autoOffPending.timer);
      this.autoOffPending = null;
      changed = true;
    }
    if (changed) this.requestUpdate();
  }

  get hass(): HassLike | undefined {
    return this._hass;
  }

  getCardSize(): number {
    return 9;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6, rows: "auto" };
  }

  static getConfigForm() {
    return {
      schema: [
        { name: "entity", required: true, selector: { entity: { filter: { integration: "switcher_kis", domain: "switch" } } } },
        { name: "title", selector: { text: {} } },
        { name: "center_minutes", selector: { number: { min: 1, max: 150, mode: "box", unit_of_measurement: "min" } } },
        { name: "show_programs", selector: { boolean: {} } },
        { name: "show_history", selector: { boolean: {} } },
        { name: "price", selector: { entity: { filter: { domain: "sensor" } } } },
        { name: "automation", selector: { entity: { filter: { domain: "automation" } } } },
      ],
    };
  }

  static getStubConfig(hass?: HassLike) {
    const entity = hass ? firstSwitcher(hass) : null;
    return entity ? { entity } : {};
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.syncTicker();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    for (const t of [this.pendingTimer, this.autoOffPending?.timer, this.historyTimer]) if (t) clearTimeout(t);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.pendingTimer = this.tickTimer = this.historyTimer = null;
    // Nothing can clear these while the card is away; the next state shows what really happened.
    this.autoOffPending = null;
    this.pending = null;
  }

  // ------------------------------------------------------------------ derived data

  private get label(): string {
    return this._config?.program_label ?? DEFAULT_PROGRAM_LABEL;
  }

  private get automation(): string {
    return this._config?.automation ?? DEFAULT_AUTOMATION;
  }

  private get admin(): boolean {
    return this._hass?.user?.is_admin === true;
  }

  private recompute(): void {
    const hass = this._hass;
    if (!hass || !this._config) return;
    const entity = this._config.entity ?? firstSwitcher(hass);
    this.ents = entity ? findBoilerEntities(hass, entity) : null;
    const ids = new Set<string>([this.automation]);
    if (this.ents) {
      for (const id of Object.values(this.ents)) if (id) ids.add(id);
    }
    const price = findPriceEntity(hass, this._config.price);
    if (price) ids.add(price);
    const programs = this._config.show_programs === false ? [] : programEntities(hass, this.label);
    programs.forEach((p) => ids.add(p));
    this.relevant = ids;
    const programsChanged = programs.join() !== this.programIds.join();
    this.programIds = programs;
    if (programsChanged || this._configs === null) void this.loadConfigs();
  }

  /** Read the stored schedules (admins only: the schedule API needs admin rights). */
  loadConfigs(): Promise<void> {
    const hass = this._hass;
    if (!hass || !this.admin || this.programIds.length === 0) return Promise.resolve();
    const run = (async () => {
      try {
        this._configs = await hass.callWS<ScheduleConfig[]>({ type: "schedule/list" });
      } catch (err) {
        this.showToast(`Couldn't read the programs${errorText(err) ? `: ${errorText(err)}` : ""}`);
      }
    })();
    this.loading = run;
    return run;
  }

  /** Resolves once the programs have been read (for tests). */
  get programsLoaded(): Promise<void> {
    return this.loading ?? Promise.resolve();
  }

  /** Resolves once the history has been read (for tests). */
  get historyLoaded(): Promise<void> {
    return this.historyLoading ?? Promise.resolve();
  }

  private get timeZone(): string | undefined {
    return this._hass?.config?.time_zone;
  }

  /**
   * Read the history: the switch's logbook (who or what turned it on), the shutdown time's
   * history (the length each run was given) and the power's hourly statistics (energy).
   * The logbook and the statistics go back to the 1st of the month as well, for the month's totals.
   * Only the logbook is needed; without the others the card shows less.
   */
  loadHistory(): Promise<void> {
    const hass = this._hass;
    const ents = this.ents;
    if (!hass || !ents) return Promise.resolve();
    const now = this.clock();
    const first = addDays(dateOf(now, this.timeZone), -(HISTORY_DAYS - 1));
    const range = { start_time: new Date(startOfDate(first, this.timeZone)).toISOString(), end_time: new Date(now).toISOString() };
    const monthFirst = `${dateOf(now, this.timeZone).slice(0, 8)}01`;
    const totalsStart = new Date(Math.min(startOfDate(first, this.timeZone), startOfDate(monthFirst, this.timeZone))).toISOString();
    this._history = { ...this._history, loading: true, error: null };
    const optional = async <T>(run: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await run();
      } catch {
        return fallback;
      }
    };
    const run = (async () => {
      try {
        const [entries, shutdown, { power, cost }, users] = await Promise.all([
          hass.callWS<LogbookEntry[]>({ type: "logbook/get_events", ...range, start_time: totalsStart, entity_ids: [ents.switch] }),
          optional(async () => {
            if (!ents.shutdownTime) return [];
            const r = await hass.callWS<Record<string, HistoryPoint[]>>({
              type: "history/history_during_period", ...range, entity_ids: [ents.shutdownTime],
              minimal_response: true, no_attributes: true, significant_changes_only: false,
            });
            return r[ents.shutdownTime] ?? [];
          }, [] as HistoryPoint[]),
          optional(async () => {
            if (!ents.power) return { power: [], cost: [] };
            // Hourly statistics are kept for good, so energy also covers this month from its first day.
            // The cost total, when there is one, comes in the same read: its hourly growth is each hour's cost.
            const ids = ents.cost ? [ents.power, ents.cost] : [ents.power];
            const r = await hass.callWS<Record<string, { start: number | string; mean?: number | null; change?: number | null }[]>>({
              type: "recorder/statistics_during_period", ...range, start_time: totalsStart, statistic_ids: ids, period: "hour",
              types: ents.cost ? ["mean", "change"] : ["mean"],
            });
            const hours = (id: string | null) =>
              (id ? r[id] ?? [] : []).map((h) => ({ start: typeof h.start === "string" ? Date.parse(h.start) : h.start, mean: h.mean ?? null, change: h.change ?? null }));
            return { power: hours(ents.power), cost: hours(ents.cost) };
          }, { power: [] as StatHour[], cost: [] as StatHour[] }),
          // Names of users who aren't people in Home Assistant (admins only).
          optional(async () => {
            if (!this.admin) return {};
            const list = await hass.callWS<{ id: string; name: string }[]>({ type: "config/auth/list" });
            return Object.fromEntries(list.map((u) => [u.id, u.name]));
          }, {} as Record<string, string>),
        ]);
        this._history = { loading: false, error: null, data: { entries, shutdown, power, cost, users, loadedAt: this.clock() } };
      } catch (err) {
        this._history = { ...this._history, loading: false, error: `Couldn't read the history${errorText(err) ? `: ${errorText(err)}` : ""}` };
      }
    })();
    this.historyLoading = run;
    return run;
  }

  private setTab(tab: Tab, focus = false): void {
    if (this._tab !== tab) this._tab = tab;
    if (tab === "history") {
      const data = this._history.data;
      if (!this._history.loading && (!data || this.clock() - data.loadedAt > HISTORY_STALE_MS)) void this.loadHistory();
    }
    if (focus) void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>(`[role="tab"][data-tab="${tab}"]`)?.focus());
  }

  private onTabKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next: Tab = e.key === "Home" ? "control" : e.key === "End" ? "history" : this._tab === "control" ? "history" : "control";
    this.setTab(next, true);
  };

  private status(): BoilerStatus | null {
    return this._hass && this.ents ? boilerStatus(this._hass, this.ents, this.clock()) : null;
  }

  private time(ms: number): string {
    return clockTime(ms, this._hass?.config?.time_zone);
  }

  /** Today's date and time of day where the boiler is (Home Assistant's time zone). */
  private now(): LocalNow {
    return localNow(this.clock(), this._hass?.config?.time_zone);
  }

  /**
   * When the run going now started. The switch's last_changed is the first guess, but a restart or a
   * short Wi-Fi drop-out resets it, so the start is read once from the logbook for each new
   * last_changed (the same reading the History tab uses). Null when the boiler isn't on.
   */
  private runStartAt(): number | null {
    const sw = this.ents ? this._hass?.states[this.ents.switch] : undefined;
    if (!sw || sw.state !== "on") return null;
    const changed = Date.parse(sw.last_changed);
    if (this.runStart?.key === sw.last_changed && this.runStart.at !== null) return Math.min(this.runStart.at, changed);
    return Number.isNaN(changed) ? null : changed;
  }

  private syncRunStart(): void {
    const hass = this._hass;
    const sw = this.ents ? hass?.states[this.ents.switch] : undefined;
    if (!hass || !sw || sw.state !== "on" || !this.isConnected) return;
    // Only the Control tab shows it; switching back to Control reads it then.
    if (this._tab === "history" && this._config?.show_history !== false) return;
    if (this.runStart?.key === sw.last_changed) return;
    const key = sw.last_changed;
    this.runStart = { key, at: null };
    const now = this.clock();
    void hass
      .callWS<LogbookEntry[]>({
        type: "logbook/get_events",
        start_time: new Date(now - RUN_LOOKBACK_MS).toISOString(),
        end_time: new Date(now).toISOString(),
        entity_ids: [sw.entity_id],
      })
      .then((entries) => {
        if (this.runStart?.key !== key) return;
        this.runStart = { key, at: currentRunStart(entries, this.clock()) };
        this.requestUpdate();
      })
      .catch(() => {
        // The switch's last change stays the guess.
      });
  }

  /** Tick once a second while the boiler is on: the countdown, and the time it has been on. */
  private syncTicker(): void {
    const s = this.status();
    const ticking = this.isConnected && s?.kind === "running";
    if (ticking && !this.tickTimer) this.tickTimer = setInterval(() => this.requestUpdate(), 1000);
    if (!ticking && this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  // ------------------------------------------------------------------ feedback

  private showToast(text: string): void {
    this.toasts.show(text);
  }

  private setPending(pending: BoilerPending | null): void {
    this.pending = pending;
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    if (pending) {
      this.pendingTimer = setTimeout(() => {
        if (this.pending !== pending) return;
        this.pending = null;
        this.showToast("The boiler didn't respond. Check that it's online.");
        this.requestUpdate();
      }, PENDING_TIMEOUT_MS);
    }
    this.requestUpdate();
  }

  // ------------------------------------------------------------------ boiler actions

  private async act(commit: WheelCommit): Promise<void> {
    const hass = this._hass;
    const ents = this.ents;
    const status = this.status();
    if (!hass || !ents || !status) return;
    if (status.kind === "offline") {
      this.showToast("The boiler isn't responding");
      return;
    }
    // Already off, and nothing on its way: nothing to send.
    if (commit.action === "off" && status.kind === "off" && this.pending?.action !== "timer") {
      this.requestUpdate();
      return;
    }
    const pending: BoilerPending =
      commit.action === "off" ? { action: "off" } : { action: "timer", minutes: commit.minutes, endMs: this.clock() + commit.minutes * 60_000 };
    this.setPending(pending);
    try {
      await runCalls(hass, [boilerCall(ents.switch, commit)]);
    } catch (err) {
      if (this.pending === pending) this.setPending(null);
      this.showToast(`Couldn't reach the boiler${errorText(err) ? `: ${errorText(err)}` : ""}`);
    }
  }

  private isOn(status: BoilerStatus): boolean {
    if (this.pending) return this.pending.action === "timer";
    return status.kind === "running";
  }

  private centrePress(status: BoilerStatus): void {
    void this.act(this.isOn(status) ? { action: "off" } : { action: "timer", minutes: this._config?.center_minutes ?? WHEEL_MAX });
  }

  private onWheelChanging = (e: CustomEvent<WheelValueEvent>) => {
    this._drag = e.detail.minutes;
  };

  private onWheelChanged = (e: CustomEvent<WheelValueEvent>) => {
    this._drag = undefined;
    void this.act(commitFor(e.detail.minutes));
  };

  private onWheelCancel = () => {
    this._drag = undefined;
  };

  private async setAutoOff(minutes: number): Promise<void> {
    const hass = this._hass;
    const ents = this.ents;
    if (!hass || !ents) return;
    if (this.autoOffPending) clearTimeout(this.autoOffPending.timer);
    const timer = setTimeout(() => {
      if (this.autoOffPending?.timer !== timer) return;
      this.autoOffPending = null;
      this.showToast("The boiler didn't confirm the new auto-off");
      this.requestUpdate();
    }, PENDING_TIMEOUT_MS);
    this.autoOffPending = { minutes, timer };
    this.requestUpdate();
    try {
      await runCalls(hass, [autoOffCall(ents.switch, minutes)]);
    } catch (err) {
      clearTimeout(timer);
      this.autoOffPending = null;
      this.showToast(`Couldn't change the auto-off${errorText(err) ? `: ${errorText(err)}` : ""}`);
      this.requestUpdate();
    }
  }

  private moreInfo(entityId: string): void {
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  // ------------------------------------------------------------------ program actions

  private rowsOf(entityId: string): { config: ScheduleConfig; rows: ProgramRow[] } | null {
    if (!this._hass || !this._configs) return null;
    const config = configFor(this._hass, entityId, this._configs);
    return config ? { config, rows: blocksToRows(config) } : null;
  }

  private async writeProgram(config: ScheduleConfig, name: string, rows: ProgramRow[]): Promise<void> {
    await this._hass!.callWS({
      type: "schedule/update",
      schedule_id: config.id,
      name,
      icon: config.icon ?? PROGRAM_ICON,
      ...rowsToBlocks(rows),
    });
  }

  private async toggleRow(entityId: string, index: number): Promise<void> {
    const found = this.rowsOf(entityId);
    if (!found) return;
    const current = found.rows[index]!;
    const rows = setRowEnabled(found.rows, index, !current.enabled);
    // Show the change at once; the stored copy is read back after the write.
    this._configs = this._configs!.map((c) => (c === found.config ? { ...c, ...rowsToBlocks(rows) } : c));
    try {
      await this.writeProgram(found.config, found.config.name, rows);
    } catch (err) {
      this.showToast(`Couldn't change the program${errorText(err) ? `: ${errorText(err)}` : ""}`);
    }
    await this.loadConfigs();
  }

  private openSheet(entityId: string | null, row: number | null): void {
    let draft: Draft;
    const found = entityId ? this.rowsOf(entityId) : null;
    const existing = found && row !== null ? found.rows[row] : undefined;
    const now = this.now();
    if (found && existing) {
      // A one-time run that finished while it was being opened: offer the next possible date.
      const over = onceIsOver(existing, now);
      const date = existing.date && !over ? existing.date : nextOccurrence(existing.start, now);
      draft = {
        name: displayName(found.config.name), once: !!existing.date, days: [...existing.days], date, start: existing.start,
        minutes: existing.minutes, enabled: over ? true : existing.enabled,
      };
    } else {
      // A new program starts from now: the next minute, on that minute's day.
      const { start, date } = startFromNow(now);
      draft = {
        name: found ? displayName(found.config.name) : "", once: false, days: [weekdayOf(date)], date,
        start, minutes: 60, enabled: true,
      };
    }
    this._sheet = { entityId, row: existing ? row : null, draft, errors: [], confirmDelete: false, busy: false };
  }

  /** Weekly ↔ once. A fresh switch to "once" picks the next time the start comes round. */
  private setOnce(once: boolean): void {
    const draft = this._sheet!.draft;
    if (draft.once === once) return;
    this.editDraft(once ? { once, date: nextOccurrence(draft.start, this.now()) } : { once });
  }

  private closeSheet = () => {
    this._sheet = null;
  };

  private editDraft(patch: Partial<Draft>): void {
    if (!this._sheet) return;
    this._sheet = { ...this._sheet, draft: { ...this._sheet.draft, ...patch }, errors: [], confirmDelete: false };
  }

  private toggleDay(day: Weekday): void {
    const days = this._sheet!.draft.days;
    this.editDraft({ days: days.includes(day) ? days.filter((d) => d !== day) : [...days, day] });
  }

  private async save(): Promise<void> {
    const sheet = this._sheet;
    const hass = this._hass;
    if (!sheet || !hass || sheet.busy) return;
    const { draft } = sheet;
    const once = draft.once && isDate(draft.date);
    const row: ProgramRow = once
      ? { days: [weekdayOf(draft.date)], date: draft.date, start: draft.start, minutes: Number(draft.minutes), enabled: draft.enabled }
      : { days: draft.days, start: draft.start, minutes: Number(draft.minutes), enabled: draft.enabled };
    const found = sheet.entityId ? this.rowsOf(sheet.entityId) : null;
    if (sheet.entityId && !found) {
      this._sheet = { ...sheet, errors: ["This program can't be edited here (it isn't stored in the Home Assistant interface)."] };
      return;
    }
    const rows = found ? [...found.rows] : [];
    if (sheet.row !== null) rows[sheet.row] = row;
    else rows.push(row);
    const errors = new Set(validateRows(rows).map((e) => VALIDATION_TEXT[e.code]));
    if (draft.once && !once) errors.add(VALIDATION_TEXT["bad-date"]);
    else if (once && !errors.has(VALIDATION_TEXT["bad-time"]) && onceStartPassed(row, this.now())) {
      errors.add("That time has already passed. Pick a later time or another day.");
    }
    // Left empty: a new program gets the next free default name, an existing one keeps its own.
    const others = this.programNames(sheet.entityId);
    const typed = draft.name.trim();
    const name = typed || (found ? displayName(found.config.name) : defaultProgramName(draft.once, others));
    if (typed && nameTaken(typed, others)) errors.add(`There's already a program called “${typed}”.`);
    if (errors.size > 0) {
      this._sheet = { ...sheet, errors: [...errors] };
      return;
    }
    this._sheet = { ...sheet, busy: true, errors: [] };
    try {
      if (found) {
        const full = found.config.name.startsWith(PROGRAM_PREFIX) || !found.config.name ? PROGRAM_PREFIX + name : name;
        await this.writeProgram(found.config, full, rows);
      } else {
        await this.createProgram(PROGRAM_PREFIX + name, rows);
      }
      this._sheet = null;
      await this.loadConfigs();
    } catch (err) {
      this._sheet = { ...sheet, busy: false, errors: [`Couldn't save${errorText(err) ? `: ${errorText(err)}` : ""}`] };
    }
  }

  /** A new program: a schedule helper, then the program label (never hidden: hidden ones don't run). */
  private async createProgram(name: string, rows: ProgramRow[]): Promise<void> {
    const hass = this._hass!;
    const label = this.label;
    const labels = await hass.callWS<{ label_id: string }[]>({ type: "config/label_registry/list" });
    if (!labels.some((l) => l.label_id === label)) {
      await hass.callWS({ type: "config/label_registry/create", name: label === DEFAULT_PROGRAM_LABEL ? "Boiler program" : label, icon: PROGRAM_ICON });
    }
    const created = await hass.callWS<{ id: string }>({ type: "schedule/create", name, icon: PROGRAM_ICON, ...rowsToBlocks(rows) });
    const entityId = await this.waitForSchedule(created.id, name);
    const current = this._hass!.entities[entityId]?.labels ?? [];
    await hass.callWS({ type: "config/entity_registry/update", entity_id: entityId, labels: [...new Set([...current, label])] });
  }

  private async waitForSchedule(id: string, name: string): Promise<string> {
    for (let i = 0; i < 50; i++) {
      const hass = this._hass!;
      if (hass.entities[`schedule.${id}`]) return `schedule.${id}`;
      const byName = Object.keys(hass.entities).find((e) => e.startsWith("schedule.") && scheduleName(hass, e) === name && !hass.entities[e]!.labels.includes(this.label));
      if (byName) return byName;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("the new program didn't appear in Home Assistant");
  }

  /** The names of the programs, as the card shows them, leaving out `except` (the one being edited). */
  private programNames(except: string | null): string[] {
    const hass = this._hass!;
    return this.programIds.filter((id) => id !== except).map((id) => displayName(scheduleName(hass, id)));
  }

  /** Programs whose removal is under way or failed: not tried again until the programs are read again. */
  private removing = new Set<string>();

  /**
   * One-time runs that have finished are removed: the run from its program, or the whole program
   * (the schedule helper) when nothing else is left in it. Admins only (the schedule API needs
   * admin rights), and never the program open in the sheet. Another dashboard may get there
   * first; reading the programs again shows that.
   */
  private removeFinished(): void {
    const hass = this._hass;
    if (!hass || !this.admin || !this._configs) return;
    const now = this.now();
    for (const id of this.programIds) {
      if (this._sheet?.entityId === id) continue;
      const found = this.rowsOf(id);
      if (!found || this.removing.has(found.config.id)) continue;
      const { keep, finished } = splitFinished(found.rows, now);
      if (finished.length === 0) continue;
      this.removing.add(found.config.id);
      const scheduleId = found.config.id;
      void (async () => {
        let error: unknown = null;
        try {
          if (keep.length === 0) await hass.callWS({ type: "schedule/delete", schedule_id: scheduleId });
          else await this.writeProgram(found.config, found.config.name, keep);
        } catch (err) {
          error = err;
        }
        // Read the programs again before letting go, so a render in between doesn't try twice.
        await this.loadConfigs();
        const after = this._configs?.find((c) => c.id === scheduleId);
        // Already gone (another dashboard removed it) is fine; still there after an error is worth saying.
        if (error && after && splitFinished(blocksToRows(after), this.now()).finished.length > 0) {
          this.showToast(`Couldn't remove the finished program ${displayName(found.config.name)}${errorText(error) ? `: ${errorText(error)}` : ""}`);
          return; // stays in `removing`: not tried again until the card is opened again
        }
        this.removing.delete(scheduleId);
      })();
    }
  }

  private async deleteRun(): Promise<void> {
    const sheet = this._sheet;
    if (!sheet || !sheet.entityId || sheet.row === null || sheet.busy) return;
    if (!sheet.confirmDelete) {
      this._sheet = { ...sheet, confirmDelete: true };
      return;
    }
    const found = this.rowsOf(sheet.entityId);
    if (!found) return;
    this._sheet = { ...sheet, busy: true };
    try {
      if (found.rows.length <= 1) {
        await this._hass!.callWS({ type: "schedule/delete", schedule_id: found.config.id });
      } else {
        await this.writeProgram(found.config, found.config.name, found.rows.filter((_, i) => i !== sheet.row));
      }
      this._sheet = null;
      await this.loadConfigs();
    } catch (err) {
      this._sheet = { ...sheet, busy: false, confirmDelete: false, errors: [`Couldn't delete${errorText(err) ? `: ${errorText(err)}` : ""}`] };
    }
  }

  // ------------------------------------------------------------------ rendering

  protected override updated(): void {
    this.syncTicker();
    this.syncRunStart();
    this.removeFinished();
    // A select keeps the option the user picked; show what the device confirmed instead.
    const select = this.renderRoot.querySelector<HTMLSelectElement>(".reading select");
    if (select && this.ents && this._hass) {
      const shown = this.autoOffPending?.minutes ?? readAutoOff(this._hass, this.ents);
      if (shown !== null && select.value !== String(shown)) select.value = String(shown);
    }
    const dialog = this.renderRoot.querySelector("dialog");
    if (dialog && !dialog.open) dialog.showModal();
  }

  override render() {
    this.renderCount++;
    const hass = this._hass;
    const config = this._config;
    if (!hass || !config) return nothing;
    const title = config.title ?? (this.ents ? entityName(hass, this.ents.switch) : "Boiler");
    const status = this.status();
    if (!this.ents || !status) {
      return html`<ha-card><div class="header"><h2 class="title">${title}</h2></div>
        <div class="empty">No Switcher found. Choose its switch in the card settings.</div></ha-card>`;
    }
    const on = this.isOn(status);
    const stateText = status.kind === "offline" ? "Not responding" : this.pending ? (this.pending.action === "off" ? "Turning off…" : "Starting…") : on ? "On" : "Off";
    const tabs = config.show_history !== false;
    const tab = tabs ? this._tab : "control";
    const control = html`${this.renderWheel(status)}
      ${this.renderPresets(status)}
      ${this.renderReadings(status)}
      ${config.show_programs === false ? nothing : this.renderPrograms()}`;
    return html`<ha-card>
      <div class="header">
        <h2 class="title">${title}</h2>
        <span class="state ${on ? "on" : ""}" role="status">${stateText}</span>
      </div>
      ${tabs
        ? html`<div class="tabs" role="tablist" aria-label="${title} views" @keydown=${this.onTabKey}>
              ${(["control", "history"] as const).map(
                (t) => html`<button
                  class="tab"
                  role="tab"
                  id="tab-${t}"
                  data-tab=${t}
                  aria-selected=${tab === t ? "true" : "false"}
                  aria-controls="panel"
                  tabindex=${tab === t ? "0" : "-1"}
                  @click=${() => this.setTab(t)}
                >${t === "control" ? "Control" : "History"}</button>`,
              )}
            </div>
            <div id="panel" role="tabpanel" aria-labelledby="tab-${tab}">${tab === "control" ? control : this.renderHistory()}</div>`
        : control}
      ${this.toasts.render()}
      ${this._sheet ? this.renderSheet(this._sheet) : nothing}
    </ha-card>`;
  }

  private renderWheel(status: BoilerStatus): TemplateResult {
    const centre = this._config?.center_minutes ?? WHEEL_MAX;
    const offline = status.kind === "offline";
    const drag = this._drag;
    const pending = this.pending;
    let minutes = 0;
    let fraction = 0;
    let big = "Off";
    let unit = "";
    let sub = `Tap for ${formatDuration(centre)}`;
    let valueText = "Off";
    let soFarLine = "";
    if (offline) {
      big = "Not responding";
      sub = status.lastSeen ? `Last seen ${this.time(Date.parse(status.lastSeen))}` : "Not found";
    } else if (drag !== undefined) {
      minutes = drag;
      fraction = drag / WHEEL_MAX;
      big = drag === 0 ? "Off" : String(drag);
      unit = drag === 0 ? "" : "min";
      sub = drag === 0 ? "Let go to turn off" : "Let go to start";
    } else if (pending?.action === "timer") {
      minutes = Math.min(TIMER_MAX, pending.minutes);
      fraction = minutes / WHEEL_MAX;
      big = String(pending.minutes);
      unit = "min";
      sub = "Starting…";
      valueText = `Starting for ${pending.minutes} minutes`;
    } else if (pending?.action === "off") {
      sub = "Turning off…";
    } else if (status.kind === "running") {
      const rem = status.remaining;
      const start = this.runStartAt();
      const soFar = start === null ? null : runSoFar(this.clock() - start, rem);
      if (rem !== null) {
        fraction = ringFill(rem);
        minutes = Math.min(TIMER_MAX, Math.ceil(rem / 60));
        big = formatRemaining(rem);
        sub = `Off at ${this.time(this.clock() + rem * 1000)}`;
        valueText = status.overMax ? `${Math.ceil(rem / 60)} minutes left, more than the wheel shows` : `${minutes} minutes left`;
        // With an end time, the third line is this run's time so far and in all.
        soFarLine = soFar?.text ?? "";
      } else {
        fraction = 1;
        minutes = WHEEL_MAX;
        // No end time: the third line is only how long it has been on.
        big = "On";
        const auto = readAutoOff(this._hass!, this.ents!);
        sub = auto !== null ? `Turns off after ${formatDuration(auto)}` : "No end time";
        soFarLine = soFar?.text ?? "";
        valueText = "On, no end time";
      }
      if (soFar) valueText += `, ${soFar.spoken}`;
    }
    return html`<switcher-boiler-wheel
      label="Boiler timer"
      .minutes=${minutes}
      .fraction=${fraction}
      .anchors=${this._config?.anchors ?? DEFAULT_ANCHORS}
      value-text=${valueText}
      ?disabled=${offline}
      @wheel-changing=${this.onWheelChanging}
      @wheel-changed=${this.onWheelChanged}
      @wheel-cancel=${this.onWheelCancel}
    >
      <button class="power ${this.isOn(status) ? "on" : ""}" ?disabled=${offline} @click=${() => this.centrePress(status)}>
        ${soFarLine ? html`<span class="so-far">${soFarLine}</span>` : nothing}
        <span class="big ${offline ? "words" : big.length > 5 ? "long" : ""}">${big}${unit ? html`<span class="unit"> ${unit}</span>` : nothing}</span>
        <span class="sub">${sub}</span>
        <span class="sr">${this.isOn(status) ? ". Turns the boiler off" : `. Starts the boiler for ${formatDuration(centre)}`}</span>
      </button>
    </switcher-boiler-wheel>`;
  }

  private renderPresets(status: BoilerStatus): TemplateResult {
    const presets = this._config?.presets ?? DEFAULT_PRESETS;
    const running = this.pending
      ? this.pending.action === "timer" ? this.pending.minutes : null
      : runningPreset(this._hass!, this.ents!, presets);
    return html`<div class="presets" role="group" aria-label="Quick timers">
      ${presets.map(
        (p) => html`<button
          class="preset"
          aria-pressed=${running === p ? "true" : "false"}
          ?disabled=${status.kind === "offline"}
          @click=${() => void this.act({ action: "timer", minutes: p })}
        >${p} min</button>`,
      )}
    </div>`;
  }

  private renderReadings(status: BoilerStatus): TemplateResult {
    const hass = this._hass!;
    const ents = this.ents!;
    const power = readNumber(hass, ents.power);
    const current = readNumber(hass, ents.current);
    const autoOff = this.autoOffPending?.minutes ?? readAutoOff(hass, ents);
    return html`<div class="readings">
      ${ents.power
        ? html`<div class="reading"><span class="label">Power</span><span class="value">${power === null ? "–" : `${Math.round(power).toLocaleString("en-US")} W`}</span></div>`
        : nothing}
      ${ents.current
        ? html`<div class="reading"><span class="label">Current</span><span class="value">${current === null ? "–" : `${current.toFixed(1)} A`}</span></div>`
        : nothing}
      ${ents.autoOff
        ? html`<label class="reading">
            <span class="label">Auto-off</span>
            <select
              aria-label="Auto-off: how long the boiler runs when started on the device"
              ?disabled=${status.kind === "offline" || autoOff === null}
              @change=${(e: Event) => void this.setAutoOff(Number((e.target as HTMLSelectElement).value))}
            >
              ${autoOff === null ? html`<option value="" selected>–</option>` : nothing}
              ${autoOffChoices(autoOff).map((m) => html`<option value=${m} ?selected=${m === autoOff}>${formatDuration(m)}</option>`)}
            </select>
          </label>`
        : nothing}
    </div>`;
  }

  private renderPrograms(): TemplateResult {
    const hass = this._hass!;
    const ids = this.programIds;
    const admin = this.admin;
    const auto = hass.states[this.automation];
    let banner: TemplateResult | typeof nothing = nothing;
    if (ids.length > 0 && auto?.state !== "on") {
      banner = html`<div class="banner" role="note">
        <span>${!auto
          ? "Programs won't run: the automation that starts them is missing."
          : "Programs are paused: the automation that runs them is off."}</span>
        ${auto ? html`<button @click=${() => this.moreInfo(this.automation)}>Open</button>` : nothing}
      </div>`;
    }
    // Runs by start time, then programs shown read-only. A one-time run that has finished isn't
    // shown: it's being removed (and a program with nothing else in it goes with it).
    const now = this.now();
    const sorted: { key: string; item: TemplateResult }[] = [];
    for (const id of ids) {
      const found = admin ? this.rowsOf(id) : null;
      if (found && found.rows.length > 0) {
        found.rows.forEach((row, i) => {
          if (row.date && onceIsOver(row, now)) return;
          sorted.push({ key: `0|${row.start}`, item: this.renderProgramRow(id, found.config, row, i) });
        });
      } else sorted.push({ key: "1", item: this.renderReadOnlyProgram(id) });
    }
    // Array sort is stable: equal keys keep the program-name order.
    const items = sorted.sort((a, b) => a.key.localeCompare(b.key)).map((s) => s.item);
    return html`<section class="section" aria-labelledby="programs-title">
      <div class="section-head">
        <h3 class="section-title" id="programs-title">Programs</h3>
        ${admin ? html`<button class="pill" @click=${() => this.openSheet(null, null)}>Add</button>` : nothing}
      </div>
      ${banner}
      ${items.length > 0 ? html`<ul class="programs">${items}</ul>` : html`<div class="empty">No programs yet.</div>`}
    </section>`;
  }

  private hiddenWarning(id: string) {
    return this._hass!.entities[id]?.hidden ? html`<span class="warn">Hidden in Home Assistant, so it won't run</span>` : nothing;
  }

  private renderProgramRow(id: string, config: ScheduleConfig, row: ProgramRow, index: number): TemplateResult {
    const name = displayName(config.name);
    const on = row.enabled;
    const days = row.date ? `Once · ${dateLabel(row.date, this.now())}` : daysLabel(row.days);
    const meta = `${row.minutes} min · ${name}`;
    return html`<li class="program ${on ? "" : "disabled"}" data-program=${id}>
      <button class="program-open" @click=${() => this.openSheet(id, index)}>
        <span class="time">${row.start}</span>
        <span class="what">
          <span class="days">${days}</span>
          <span class="meta">${meta}</span>
          ${this.hiddenWarning(id)}
        </span>
        <span class="sr">, ${on ? "on" : "off"}. Edit</span>
      </button>
      <button
        class="switch"
        role="switch"
        aria-checked=${on ? "true" : "false"}
        aria-label="${name}, ${days} ${row.start}"
        @click=${() => void this.toggleRow(id, index)}
      ></button>
    </li>`;
  }

  private renderReadOnlyProgram(id: string): TemplateResult {
    const hass = this._hass!;
    const s = hass.states[id];
    const name = displayName(scheduleName(hass, id));
    const next = typeof s?.attributes["next_event"] === "string" ? Date.parse(s.attributes["next_event"]) : NaN;
    let meta = "No upcoming runs";
    if (s?.state === "on") meta = "Running now";
    else if (!isAvailable(s)) meta = "Not responding";
    else if (!Number.isNaN(next)) {
      const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: hass.config?.time_zone }).format(next);
      meta = `Next run ${day} ${this.time(next)}`;
    }
    return html`<li class="program" data-program=${id}>
      <div class="program-open">
        <span class="what"><span class="days">${name}</span><span class="meta">${meta}</span>${this.hiddenWarning(id)}</span>
      </div>
    </li>`;
  }

  // ------------------------------------------------------------------ history

  private renderHistory(): TemplateResult {
    const { loading, error, data } = this._history;
    if (!data) {
      return error
        ? html`<div class="banner" role="alert"><span>${error}</span><button @click=${() => void this.loadHistory()}>Try again</button></div>`
        : html`<div class="empty" role="status">${loading ? "Loading history…" : ""}</div>`;
    }
    const hass = this._hass!;
    const tz = this.timeZone;
    const now = this.clock();
    const today = dateOf(now, tz);
    const first = addDays(today, -(HISTORY_DAYS - 1));
    const weekFirst = addDays(today, -(WEEK_DAYS - 1));
    const monthFirst = `${today.slice(0, 8)}01`;
    const allRuns = buildRuns(data.entries, data.shutdown, now, {
      user: userNames(hass, data.users),
      program: (id) => programName(hass, id),
    });
    const runs = allRuns.filter((r) => dateOf(r.end, tz) >= first);
    const days = summariseDays(runs, first, today, tz);
    const week = days.filter((d) => d.date >= weekFirst);
    const energy = energyByDay(data.power, tz);
    const weekMinutes = week.reduce((a, d) => a + d.total, 0);
    const weekRuns = runs.filter((r) => dateOf(r.start, tz) >= weekFirst).length;
    const kwhFrom = (from: string) => [...energy].reduce((a, [d, kwh]) => (d >= from ? a + kwh : a), 0);
    // Heating time for each total, from every run read (back to the 1st of the month).
    const totalsFirst = monthFirst < first ? monthFirst : first;
    const allDays = summariseDays(allRuns.filter((r) => dateOf(r.end, tz) >= totalsFirst), totalsFirst, today, tz);
    const minutesFrom = (from: string) => allDays.reduce((a, d) => (d.date >= from ? a + d.total : a), 0);
    const summary = [`last ${WEEK_DAYS} days`, `${weekRuns} ${weekRuns === 1 ? "run" : "runs"}`];
    const kwh = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} kWh`;
    // Cost needs the price per kWh; the boiler's own cost total, when it has one, prices the hours it covers.
    const priceId = findPriceEntity(hass, this._config?.price);
    const price = readNumber(hass, priceId);
    const currency = priceCurrency(hass, priceId);
    const costs = price !== null && currency ? costByDay(data.power, data.cost, price, tz) : null;
    const money = (from: string) => {
      if (!costs || !currency) return null;
      return formatMoney([...costs].reduce((a, [d, c]) => (d >= from ? a + c : a), 0), currency, "en");
    };
    const hasEnergy = energy.size > 0;
    const totals = ([
      ["Today", today],
      [`Last ${WEEK_DAYS} days`, weekFirst],
      ["This month", monthFirst],
    ] as const).map(([label, from]) => ({
      label,
      time: formatLength(minutesFrom(from) * 60_000),
      energy: hasEnergy ? kwh(kwhFrom(from)) : null,
      cost: hasEnergy ? money(from) : null,
    }));

    const filter = this._filter;
    const shown = runs.filter((r) => filter === "all" || r.kind === filter);
    const longest = Math.max(1, ...shown.map((r) => r.end - r.start));
    const byDay = new Map<string, Run[]>();
    for (const r of [...shown].reverse()) {
      const d = dateOf(r.start, tz) < first ? first : dateOf(r.start, tz);
      byDay.set(d, [...(byDay.get(d) ?? []), r]);
    }
    return html`<div class="history">
      ${error ? html`<div class="banner" role="alert"><span>${error}</span><button @click=${() => void this.loadHistory()}>Try again</button></div>` : nothing}
      <div class="week-head">
        <span class="week-total">${formatLength(weekMinutes * 60_000)}</span>
        <span class="week-sub">${summary.join(" · ")}</span>
      </div>
      ${this.renderWeek(week, today)}
      <dl class="energy" aria-label=${costs ? "Heating time, energy used and what it cost; energy is estimated from the power readings" : hasEnergy ? "Heating time and energy used; energy is estimated from the power readings" : "Heating time"}>
        ${totals.map(
          (t) => html`<div>
            <dt>${t.label}</dt>
            <dd>${t.time}</dd>
            ${t.energy ? html`<dd class="sub">${t.energy}</dd>` : nothing}
            ${t.cost ? html`<dd class="sub">${t.cost}</dd>` : nothing}
          </div>`,
        )}
      </dl>
      <div class="legend" aria-hidden="true">
        ${KIND_ORDER.map((k) => html`<span><i class="swatch k-${k}"></i>${KIND_LABEL[k]}</span>`)}
      </div>
      <div class="filters" role="group" aria-label="Show">
        ${(["all", ...KIND_ORDER] as const).map(
          (f) => html`<button class="chip" aria-pressed=${filter === f ? "true" : "false"} @click=${() => (this._filter = f)}>
            ${f === "all" ? "All" : KIND_LABEL[f]}
          </button>`,
        )}
      </div>
      ${byDay.size === 0
        ? html`<div class="empty">${filter === "all" ? `No runs in the last ${HISTORY_DAYS} days.` : `No ${KIND_LABEL[filter].toLowerCase()} runs in the last ${HISTORY_DAYS} days.`}</div>`
        : [...byDay].slice(0, this._allDays ? undefined : HISTORY_FIRST_DAYS).map(([date, list]) => {
            const day = days.find((d) => d.date === date);
            const segments = (day?.segments ?? []).filter((s) => filter === "all" || s.kind === filter);
            const total = segments.reduce((a, s) => a + s.to - s.from, 0);
            return html`<section class="day-group" aria-label=${dayHeading(date, today)}>
              <div class="day-head"><span>${dayHeading(date, today)}</span><span>${formatLength(total * 60_000)}</span></div>
              <div class="strip" aria-hidden="true">
                ${segments.map(
                  (s) => html`<i class="k-${s.kind}" style="left:${((s.from / 1440) * 100).toFixed(2)}%;width:${Math.max(0.4, ((s.to - s.from) / 1440) * 100).toFixed(2)}%"></i>`,
                )}
              </div>
              <div class="ticks" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
              <ul class="runs">${list.map((r) => this.renderRun(r, longest))}</ul>
            </section>`;
          })}
      ${!this._allDays && byDay.size > HISTORY_FIRST_DAYS
        ? html`<button class="more" @click=${() => (this._allDays = true)}>Show ${byDay.size - HISTORY_FIRST_DAYS} more ${byDay.size - HISTORY_FIRST_DAYS === 1 ? "day" : "days"}</button>`
        : nothing}
      <div class="foot">${loading ? "Updating…" : `Showing the last ${HISTORY_DAYS} days`}</div>
    </div>`;
  }

  private renderWeek(week: { date: string; minutes: Record<RunKind, number>; total: number }[], today: string): TemplateResult {
    const top = Math.max(60, ...week.map((d) => d.total));
    const short = (date: string) => DAY_SHORT[weekdayOf(date)];
    const label = week.map((d) => `${short(d.date)} ${formatLength(d.total * 60_000)}`).join(", ");
    return html`<div class="week" role="img" aria-label="Heating time per day: ${label}">
      ${week.map(
        (d) => html`<div class="col ${d.date === today ? "today" : ""}">
          <div class="bar">
            ${[...KIND_ORDER].reverse().map((k) =>
              d.minutes[k] > 0 ? html`<i class="k-${k}" style="height:${((d.minutes[k] / top) * 100).toFixed(1)}%"></i>` : nothing,
            )}
          </div>
          <span class="day-label">${short(d.date)}</span>
        </div>`,
      )}
    </div>`;
  }

  private renderRun(r: Run, longest: number): TemplateResult {
    const length = r.end - r.start;
    const when = r.running ? `${this.time(r.start)} – now` : length < 60_000 ? this.time(r.start) : `${this.time(r.start)} – ${this.time(r.end)}`;
    return html`<li class="run">
      <span class="kind-icon k-${r.kind}">${KIND_ICON[r.kind]}</span>
      <span class="run-main">
        <span class="run-time">${when} <span class="badge k-${r.kind}">${KIND_LABEL[r.kind]}</span></span>
        <span class="run-detail">${runDetail(r)}</span>
        <span class="run-bar" aria-hidden="true"><i class="k-${r.kind}" style="width:${Math.max(2, (length / longest) * 100).toFixed(1)}%"></i></span>
      </span>
      <span class="run-length">${r.running ? html`<span class="live">On</span>` : nothing}${formatLength(length)}</span>
    </li>`;
  }

  private renderSheet(sheet: Sheet): TemplateResult {
    const { draft } = sheet;
    const isNew = sheet.entityId === null;
    const editingRun = sheet.row !== null;
    // A new program left unnamed gets the next free default name; the field shows it greyed out.
    const fallback = isNew ? defaultProgramName(draft.once, this.programNames(null)) : "";
    const onBackdrop = (e: MouseEvent) => {
      const d = e.currentTarget as HTMLDialogElement;
      const r = d.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (e.target === d && !inside) d.close();
    };
    return html`<dialog class="sheet" aria-labelledby="sheet-title" @close=${this.closeSheet} @click=${onBackdrop}>
      <h3 id="sheet-title" tabindex="-1" autofocus>${isNew ? "New program" : editingRun ? "Edit program" : "Add a run"}</h3>
      <label class="field">
        <span>Name</span>
        <input
          type="text"
          name="name"
          autocomplete="off"
          maxlength="40"
          placeholder=${fallback}
          aria-describedby=${isNew ? "name-hint" : nothing}
          .value=${draft.name}
          @input=${(e: Event) => this.editDraft({ name: (e.target as HTMLInputElement).value })}
        />
      </label>
      ${isNew ? html`<p class="hint" id="name-hint">Leave empty to use “${fallback}”.</p>` : nothing}
      <fieldset class="field">
        <legend>Repeat</legend>
        <div class="repeat-pick">
          <button class="seg" type="button" name="weekly" aria-pressed=${draft.once ? "false" : "true"} @click=${() => this.setOnce(false)}>Weekly</button>
          <button class="seg" type="button" name="once" aria-pressed=${draft.once ? "true" : "false"} @click=${() => this.setOnce(true)}>Once</button>
        </div>
      </fieldset>
      ${draft.once
        ? html`<label class="field">
            <span>Date</span>
            <input
              type="date"
              name="date"
              min=${this.now().date}
              .value=${draft.date}
              @input=${(e: Event) => this.editDraft({ date: (e.target as HTMLInputElement).value })}
            />
          </label>`
        : html`<fieldset class="field">
            <legend>Days</legend>
            <div class="days-pick">
              ${WEEK_FROM_SUNDAY.map(
                (d) => html`<button
                  class="day"
                  type="button"
                  aria-pressed=${draft.days.includes(d) ? "true" : "false"}
                  @click=${() => this.toggleDay(d)}
                >${DAY_SHORT[d]}</button>`,
              )}
            </div>
          </fieldset>`}
      <label class="field">
        <span>Start</span>
        <input
          type="time"
          name="start"
          step="60"
          .value=${draft.start}
          @input=${(e: Event) => this.editDraft({ start: (e.target as HTMLInputElement).value })}
        />
      </label>
      <label class="field">
        <span>Length</span>
        <select name="length" @change=${(e: Event) => this.editDraft({ minutes: Number((e.target as HTMLSelectElement).value) })}>
          ${lengthChoices(draft.minutes).map((m) => html`<option value=${m} ?selected=${m === draft.minutes}>${m} min</option>`)}
        </select>
      </label>
      <div class="row-toggle">
        <span id="sheet-enabled">On</span>
        <button
          class="switch"
          type="button"
          role="switch"
          aria-labelledby="sheet-enabled"
          aria-checked=${draft.enabled ? "true" : "false"}
          @click=${() => this.editDraft({ enabled: !draft.enabled })}
        ></button>
      </div>
      ${sheet.errors.length > 0 ? html`<div role="alert"><ul class="errors">${sheet.errors.map((e) => html`<li>${e}</li>`)}</ul></div>` : nothing}
      <div class="actions">
        ${editingRun
          ? html`<button class="btn danger grow ${sheet.confirmDelete ? "confirm" : ""}" type="button" ?disabled=${sheet.busy} @click=${() => void this.deleteRun()}>
              ${sheet.confirmDelete ? "Tap again to delete" : "Delete"}
            </button>`
          : nothing}
        <button class="btn" type="button" @click=${() => this.closeSheet()}>Cancel</button>
        <button class="btn primary" type="button" ?disabled=${sheet.busy} @click=${() => void this.save()}>${sheet.busy ? "Saving…" : "Save"}</button>
      </div>
    </dialog>`;
  }
}

defineOnce("switcher-boiler-card", LocalBoilerCard);

declare global {
  interface HTMLElementTagNameMap {
    "switcher-boiler-card": LocalBoilerCard;
  }
  interface Window {
    customCards?: import("./shared/ui/define").CustomCardEntry[];
  }
}

window.customCards = window.customCards ?? [];
if (!window.customCards.some((c) => c.type === "switcher-boiler-card")) {
  window.customCards.push({
    type: "switcher-boiler-card",
    name: "Switcher boiler",
    description: "Switcher water heater: a 60-minute wheel, quick timers, auto-off and weekly programs. Works without the cloud.",
    preview: true,
  });
}
