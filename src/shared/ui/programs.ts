import { css, html, nothing, type ReactiveController, type ReactiveControllerHost, type TemplateResult } from "lit";
import {
  blocksToRows, configFor, dateLabel, daysLabel, defaultProgramName, displayName, isDate, lengthChoices, localNow, nameTaken,
  nextOccurrence, onceIsOver, onceStartPassed, programEntities, rowsToBlocks, scheduleName, setRowEnabled, splitFinished,
  startFromNow, validateRows, validationText, WEEK_FROM_SUNDAY, weekdayOf,
  type LocalNow, type ProgramKind, type ProgramRow, type ProgramSettings, type ScheduleConfig, type Weekday,
} from "../core/programs";
import { clockTime } from "../core/time";
import { isAvailable, type HassLike } from "../core/types";
import { errorText } from "./feedback";

/**
 * A device's programs: the list (each run with its switch), and the sheet that adds, edits and
 * deletes runs. Programs are schedule helpers with the kind's label (core/programs.ts); the
 * device's automation runs them. Editing needs admin rights (the schedule API is admin-only):
 * other users see each program read-only, with its next run.
 *
 * A device adds its own settings to each run through `ProgramFields` (the boiler has none).
 */

export interface ProgramsHost extends ReactiveControllerHost {
  readonly hass: HassLike | undefined;
  readonly isConnected: boolean;
  readonly renderRoot: HTMLElement | DocumentFragment;
  clock: () => number;
  toast(text: string): void;
  dispatchEvent(event: Event): boolean;
}

/** What a device adds to each run. */
export interface ProgramFields {
  /** A new run's settings. */
  initial(): ProgramSettings | undefined;
  /** The settings' fields in the sheet, after the length. `edit` replaces the settings. */
  render(settings: ProgramSettings | undefined, edit: (settings: ProgramSettings | undefined) => void): TemplateResult;
  /** What's wrong with the settings, in the user's words; empty when nothing is. */
  validate?(settings: ProgramSettings | undefined): string[];
  /** The run's line in the list, before the program's name. Default: "60 min". */
  meta?(row: ProgramRow): string;
}

export interface ProgramsOptions {
  kind: ProgramKind;
  /** The label, if the card's config names another than the kind's. */
  label?: string;
  /** The automation that runs the programs: the list says when it's missing or off. */
  automation: string;
  /** The length field's name in the sheet. Default: "Length". */
  lengthLabel?: string;
  fields?: ProgramFields;
}

interface Draft {
  name: string;
  /** A one-time run on `date` instead of a weekly run on `days`. */
  once: boolean;
  days: Weekday[];
  date: string;
  start: string;
  minutes: number;
  enabled: boolean;
  settings: ProgramSettings | undefined;
}

export interface ProgramSheet {
  /** null: a new program. */
  entityId: string | null;
  /** Which run of the program is being edited; null: a new run. */
  row: number | null;
  draft: Draft;
  errors: string[];
  confirmDelete: boolean;
  busy: boolean;
}

const DAY_SHORT: Record<Weekday, string> = {
  sunday: "Sun", monday: "Mon", tuesday: "Tue", wednesday: "Wed", thursday: "Thu", friday: "Fri", saturday: "Sat",
};

export class ProgramsController implements ReactiveController {
  /** Stored program schedules (admins only); null until read. */
  configs: ScheduleConfig[] | null = null;
  sheet: ProgramSheet | null = null;
  /** The programs' entity IDs, ordered by name. */
  ids: string[] = [];
  private loading: Promise<void> | null = null;
  /** The newest read: an older one that answers later is ignored. */
  private readSeq = 0;
  /** Writes started or waiting, and how many have ever started: a read that overlaps a write is ignored. */
  private writing = 0;
  private writeGen = 0;
  /** Writes go one at a time, in the order they were made. */
  private chain: Promise<unknown> = Promise.resolve();
  /** Programs whose removal is under way or failed: not tried again until the programs are read again. */
  private removing = new Set<string>();

  constructor(
    private host: ProgramsHost,
    public options: ProgramsOptions,
  ) {
    host.addController(this);
  }

  get label(): string {
    return this.options.label ?? this.options.kind.label;
  }

  private get prefix(): string {
    return this.options.kind.prefix;
  }

  private get admin(): boolean {
    return this.host.hass?.user?.is_admin === true;
  }

  /** Today's date and time of day where the device is (Home Assistant's time zone). */
  private now(): LocalNow {
    return localNow(this.host.clock(), this.host.hass?.config?.time_zone);
  }

  /**
   * Call when the registries or the config change: finds the programs (none when `shown` is
   * false) and reads them again if the list changed. Returns their IDs, for the host to watch.
   */
  sync(hass: HassLike, shown = true): string[] {
    const ids = shown ? programEntities(hass, this.label) : [];
    const changed = ids.join() !== this.ids.join();
    this.ids = ids;
    if (changed || this.configs === null) void this.load();
    return ids;
  }

  /**
   * Read the stored schedules (admins only: the schedule API needs admin rights). A read that
   * a newer read overtook, or that overlapped a write, is dropped: it may miss a change the
   * card already shows. Every write is followed by a read, so the last one brings the truth.
   */
  load(): Promise<void> {
    const hass = this.host.hass;
    if (!hass || !this.admin || this.ids.length === 0) return Promise.resolve();
    const seq = ++this.readSeq;
    const gen = this.writeGen;
    const quiet = this.writing === 0;
    const current = () => seq === this.readSeq && quiet && this.writing === 0 && gen === this.writeGen;
    const run = (async () => {
      try {
        const configs = await hass.callWS<ScheduleConfig[]>({ type: "schedule/list" });
        if (!current()) return;
        this.configs = configs;
        this.host.requestUpdate();
      } catch (err) {
        if (current()) this.host.toast(`Couldn't read the programs${errorText(err) ? `: ${errorText(err)}` : ""}`);
      }
    })();
    this.loading = run;
    return run;
  }

  /** Resolves once the programs have been read (for tests). */
  get loaded(): Promise<void> {
    return this.loading ?? Promise.resolve();
  }

  hostUpdated(): void {
    this.removeFinished();
    const dialog = this.host.renderRoot.querySelector<HTMLDialogElement>("dialog.sheet");
    if (dialog && !dialog.open) dialog.showModal();
  }

  // ------------------------------------------------------------------ actions

  private setSheet(sheet: ProgramSheet | null): void {
    this.sheet = sheet;
    this.host.requestUpdate();
  }

  private rowsOf(entityId: string): { config: ScheduleConfig; rows: ProgramRow[] } | null {
    const hass = this.host.hass;
    if (!hass || !this.configs) return null;
    const config = configFor(hass, entityId, this.configs);
    return config ? { config, rows: blocksToRows(config) } : null;
  }

  /** Runs a write after the ones before it; reads are held off (see `load`) until all are done. */
  private async serial<T>(job: () => Promise<T>): Promise<T> {
    this.writing++;
    this.writeGen++;
    const run = this.chain.then(job);
    this.chain = run.catch(() => undefined);
    try {
      return await run;
    } finally {
      this.writing--;
    }
  }

  private write(config: ScheduleConfig, name: string, rows: ProgramRow[]): Promise<void> {
    return this.serial(() => this.send(config, name, rows));
  }

  private async send(config: ScheduleConfig, name: string, rows: ProgramRow[]): Promise<void> {
    await this.host.hass!.callWS({
      type: "schedule/update",
      schedule_id: config.id,
      name,
      icon: config.icon ?? this.options.kind.icon,
      ...rowsToBlocks(rows),
    });
  }

  /**
   * Switches one run on or off. The change shows at once; the write goes after any still under
   * way and sends the program as the card shows it then, so quick taps on several runs all stay.
   */
  private async toggleRow(entityId: string, index: number): Promise<void> {
    const found = this.rowsOf(entityId);
    if (!found) return;
    const before = found.config;
    const shown = { ...before, ...rowsToBlocks(setRowEnabled(found.rows, index, !found.rows[index]!.enabled)) };
    this.configs = this.configs!.map((c) => (c === before ? shown : c));
    this.host.requestUpdate();
    try {
      await this.serial(async () => {
        const latest = this.configs?.find((c) => c.id === before.id);
        if (latest) await this.send(latest, latest.name, blocksToRows(latest));
      });
    } catch (err) {
      this.host.toast(`Couldn't change the program${errorText(err) ? `: ${errorText(err)}` : ""}`);
      // Undo it on screen, unless the program has changed again since (the read below settles that).
      if (this.configs?.includes(shown)) this.configs = this.configs.map((c) => (c === shown ? before : c));
      this.host.requestUpdate();
    }
    await this.load();
  }

  open(entityId: string | null, row: number | null): void {
    let draft: Draft;
    const found = entityId ? this.rowsOf(entityId) : null;
    const existing = found && row !== null ? found.rows[row] : undefined;
    const now = this.now();
    if (found && existing) {
      // A one-time run that finished while it was being opened: offer the next possible date.
      const over = onceIsOver(existing, now);
      const date = existing.date && !over ? existing.date : nextOccurrence(existing.start, now);
      draft = {
        name: displayName(found.config.name, this.prefix), once: !!existing.date, days: [...existing.days], date, start: existing.start,
        minutes: existing.minutes, enabled: over ? true : existing.enabled, settings: existing.settings,
      };
    } else {
      // A new program starts from now: the next minute, on that minute's day.
      const { start, date } = startFromNow(now);
      draft = {
        name: found ? displayName(found.config.name, this.prefix) : "", once: false, days: [weekdayOf(date)], date,
        start, minutes: this.options.kind.defaultMinutes, enabled: true, settings: this.options.fields?.initial(),
      };
    }
    this.setSheet({ entityId, row: existing ? row : null, draft, errors: [], confirmDelete: false, busy: false });
  }

  /** Weekly ↔ once. A fresh switch to "once" picks the next time the start comes round. */
  private setOnce(once: boolean): void {
    const draft = this.sheet!.draft;
    if (draft.once === once) return;
    this.edit(once ? { once, date: nextOccurrence(draft.start, this.now()) } : { once });
  }

  close = () => {
    this.setSheet(null);
  };

  private edit(patch: Partial<Draft>): void {
    if (!this.sheet) return;
    this.setSheet({ ...this.sheet, draft: { ...this.sheet.draft, ...patch }, errors: [], confirmDelete: false });
  }

  private toggleDay(day: Weekday): void {
    const days = this.sheet!.draft.days;
    this.edit({ days: days.includes(day) ? days.filter((d) => d !== day) : [...days, day] });
  }

  private async save(): Promise<void> {
    const sheet = this.sheet;
    const hass = this.host.hass;
    if (!sheet || !hass || sheet.busy) return;
    const { draft } = sheet;
    const { kind } = this.options;
    const once = draft.once && isDate(draft.date);
    const settings = draft.settings ? { settings: draft.settings } : {};
    const row: ProgramRow = once
      ? { days: [weekdayOf(draft.date)], date: draft.date, start: draft.start, minutes: Number(draft.minutes), enabled: draft.enabled, ...settings }
      : { days: draft.days, start: draft.start, minutes: Number(draft.minutes), enabled: draft.enabled, ...settings };
    const found = sheet.entityId ? this.rowsOf(sheet.entityId) : null;
    if (sheet.entityId && !found) {
      this.setSheet({ ...sheet, errors: ["This program can't be edited here (it isn't stored in the Home Assistant interface)."] });
      return;
    }
    const rows = found ? [...found.rows] : [];
    if (sheet.row !== null) rows[sheet.row] = row;
    else rows.push(row);
    const errors = new Set(validateRows(rows, kind.maxMinutes).map((e) => validationText(e.code, kind.maxMinutes)));
    if (draft.once && !once) errors.add(validationText("bad-date"));
    else if (once && !errors.has(validationText("bad-time")) && onceStartPassed(row, this.now())) {
      errors.add("That time has already passed. Pick a later time or another day.");
    }
    for (const e of this.options.fields?.validate?.(draft.settings) ?? []) errors.add(e);
    // Left empty: a new program gets the next free default name, an existing one keeps its own.
    const others = this.names(sheet.entityId);
    const typed = draft.name.trim();
    const name = typed || (found ? displayName(found.config.name, this.prefix) : defaultProgramName(draft.once, others));
    if (typed && nameTaken(typed, others)) errors.add(`There's already a program called “${typed}”.`);
    if (errors.size > 0) {
      this.setSheet({ ...sheet, errors: [...errors] });
      return;
    }
    this.setSheet({ ...sheet, busy: true, errors: [] });
    try {
      if (found) {
        const full = found.config.name.startsWith(this.prefix) || !found.config.name ? this.prefix + name : name;
        await this.write(found.config, full, rows);
      } else {
        await this.serial(() => this.create(this.prefix + name, rows));
      }
      this.setSheet(null);
      await this.load();
    } catch (err) {
      this.setSheet({ ...sheet, busy: false, errors: [`Couldn't save${errorText(err) ? `: ${errorText(err)}` : ""}`] });
    }
  }

  /** A new program: a schedule helper, then the program label (never hidden: hidden ones don't run). */
  private async create(name: string, rows: ProgramRow[]): Promise<void> {
    const hass = this.host.hass!;
    const { label } = this;
    const { kind } = this.options;
    const labels = await hass.callWS<{ label_id: string }[]>({ type: "config/label_registry/list" });
    if (!labels.some((l) => l.label_id === label)) {
      await hass.callWS({ type: "config/label_registry/create", name: label === kind.label ? kind.labelName : label, icon: kind.icon });
    }
    const created = await hass.callWS<{ id: string }>({ type: "schedule/create", name, icon: kind.icon, ...rowsToBlocks(rows) });
    const entityId = await this.waitForSchedule(created.id, name);
    const current = this.host.hass!.entities[entityId]?.labels ?? [];
    await hass.callWS({ type: "config/entity_registry/update", entity_id: entityId, labels: [...new Set([...current, label])] });
  }

  private async waitForSchedule(id: string, name: string): Promise<string> {
    for (let i = 0; i < 50; i++) {
      const hass = this.host.hass!;
      if (hass.entities[`schedule.${id}`]) return `schedule.${id}`;
      const byName = Object.keys(hass.entities).find((e) => e.startsWith("schedule.") && scheduleName(hass, e) === name && !hass.entities[e]!.labels.includes(this.label));
      if (byName) return byName;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("the new program didn't appear in Home Assistant");
  }

  /** The names of the programs, as the card shows them, leaving out `except` (the one being edited). */
  private names(except: string | null): string[] {
    const hass = this.host.hass!;
    return this.ids.filter((id) => id !== except).map((id) => displayName(scheduleName(hass, id), this.prefix));
  }

  /**
   * One-time runs that have finished are removed: the run from its program, or the whole program
   * (the schedule helper) when nothing else is left in it. Admins only (the schedule API needs
   * admin rights), and never the program open in the sheet. Another dashboard may get there
   * first; reading the programs again shows that.
   */
  private removeFinished(): void {
    const hass = this.host.hass;
    if (!hass || !this.admin || !this.configs) return;
    const now = this.now();
    for (const id of this.ids) {
      if (this.sheet?.entityId === id) continue;
      const found = this.rowsOf(id);
      if (!found || this.removing.has(found.config.id)) continue;
      const { keep, finished } = splitFinished(found.rows, now);
      if (finished.length === 0) continue;
      this.removing.add(found.config.id);
      const scheduleId = found.config.id;
      void (async () => {
        let error: unknown = null;
        try {
          if (keep.length === 0) await this.serial(() => hass.callWS({ type: "schedule/delete", schedule_id: scheduleId }));
          else await this.write(found.config, found.config.name, keep);
        } catch (err) {
          error = err;
        }
        // Read the programs again before letting go, so a render in between doesn't try twice.
        await this.load();
        const after = this.configs?.find((c) => c.id === scheduleId);
        // Already gone (another dashboard removed it) is fine; still there after an error is worth saying.
        if (error && after && splitFinished(blocksToRows(after), this.now()).finished.length > 0) {
          this.host.toast(`Couldn't remove the finished program ${displayName(found.config.name, this.prefix)}${errorText(error) ? `: ${errorText(error)}` : ""}`);
          return; // stays in `removing`: not tried again until the card is opened again
        }
        this.removing.delete(scheduleId);
      })();
    }
  }

  private async deleteRun(): Promise<void> {
    const sheet = this.sheet;
    if (!sheet || !sheet.entityId || sheet.row === null || sheet.busy) return;
    if (!sheet.confirmDelete) {
      this.setSheet({ ...sheet, confirmDelete: true });
      return;
    }
    const found = this.rowsOf(sheet.entityId);
    if (!found) return;
    this.setSheet({ ...sheet, busy: true });
    try {
      if (found.rows.length <= 1) {
        await this.serial(() => this.host.hass!.callWS({ type: "schedule/delete", schedule_id: found.config.id }));
      } else {
        await this.write(found.config, found.config.name, found.rows.filter((_, i) => i !== sheet.row));
      }
      this.setSheet(null);
      await this.load();
    } catch (err) {
      this.setSheet({ ...sheet, busy: false, confirmDelete: false, errors: [`Couldn't delete${errorText(err) ? `: ${errorText(err)}` : ""}`] });
    }
  }

  private moreInfo(entityId: string): void {
    this.host.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  // ------------------------------------------------------------------ rendering

  /** The Programs section: the runs by start time, then programs shown read-only. */
  renderList(): TemplateResult {
    const hass = this.host.hass!;
    const { ids, admin } = this;
    const { automation } = this.options;
    const auto = hass.states[automation];
    let banner: TemplateResult | typeof nothing = nothing;
    if (ids.length > 0 && auto?.state !== "on") {
      banner = html`<div class="banner" role="note">
        <span>${!auto
          ? "Programs won't run: the automation that starts them is missing."
          : "Programs are paused: the automation that runs them is off."}</span>
        ${auto ? html`<button @click=${() => this.moreInfo(automation)}>Open</button>` : nothing}
      </div>`;
    }
    // A one-time run that has finished isn't shown: it's being removed (and a program with
    // nothing else in it goes with it).
    const now = this.now();
    const sorted: { key: string; item: TemplateResult }[] = [];
    for (const id of ids) {
      const found = admin ? this.rowsOf(id) : null;
      if (found && found.rows.length > 0) {
        found.rows.forEach((row, i) => {
          if (row.date && onceIsOver(row, now)) return;
          sorted.push({ key: `0|${row.start}`, item: this.renderRow(id, found.config, row, i) });
        });
      } else sorted.push({ key: "1", item: this.renderReadOnly(id) });
    }
    // Array sort is stable: equal keys keep the program-name order.
    const items = sorted.sort((a, b) => a.key.localeCompare(b.key)).map((s) => s.item);
    return html`<section class="section" aria-labelledby="programs-title">
      <div class="section-head">
        <h3 class="section-title" id="programs-title">Programs</h3>
        ${admin ? html`<button class="pill" @click=${() => this.open(null, null)}>Add</button>` : nothing}
      </div>
      ${banner}
      ${items.length > 0 ? html`<ul class="programs">${items}</ul>` : html`<div class="empty">No programs yet.</div>`}
    </section>`;
  }

  private hiddenWarning(id: string) {
    return this.host.hass!.entities[id]?.hidden ? html`<span class="warn">Hidden in Home Assistant, so it won't run</span>` : nothing;
  }

  private renderRow(id: string, config: ScheduleConfig, row: ProgramRow, index: number): TemplateResult {
    const name = displayName(config.name, this.prefix);
    const on = row.enabled;
    const days = row.date ? `Once · ${dateLabel(row.date, this.now())}` : daysLabel(row.days);
    const meta = `${this.options.fields?.meta?.(row) ?? `${row.minutes} min`} · ${name}`;
    return html`<li class="program ${on ? "" : "disabled"}" data-program=${id}>
      <button class="program-open" @click=${() => this.open(id, index)}>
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

  private renderReadOnly(id: string): TemplateResult {
    const hass = this.host.hass!;
    const s = hass.states[id];
    const name = displayName(scheduleName(hass, id), this.prefix);
    const next = typeof s?.attributes["next_event"] === "string" ? Date.parse(s.attributes["next_event"]) : NaN;
    let meta = "No upcoming runs";
    if (s?.state === "on") meta = "Running now";
    else if (!isAvailable(s)) meta = "Not responding";
    else if (!Number.isNaN(next)) {
      const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: hass.config?.time_zone }).format(next);
      meta = `Next run ${day} ${clockTime(next, hass.config?.time_zone)}`;
    }
    return html`<li class="program" data-program=${id}>
      <div class="program-open">
        <span class="what"><span class="days">${name}</span><span class="meta">${meta}</span>${this.hiddenWarning(id)}</span>
      </div>
    </li>`;
  }

  /** The sheet, when one is open. */
  renderSheet(): TemplateResult | typeof nothing {
    const sheet = this.sheet;
    if (!sheet) return nothing;
    const { draft } = sheet;
    const { kind, fields } = this.options;
    const isNew = sheet.entityId === null;
    const editingRun = sheet.row !== null;
    // A new program left unnamed gets the next free default name; the field shows it greyed out.
    const fallback = isNew ? defaultProgramName(draft.once, this.names(null)) : "";
    const onBackdrop = (e: MouseEvent) => {
      const d = e.currentTarget as HTMLDialogElement;
      const r = d.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (e.target === d && !inside) d.close();
    };
    return html`<dialog class="sheet" aria-labelledby="sheet-title" @close=${this.close} @click=${onBackdrop}>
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
          @input=${(e: Event) => this.edit({ name: (e.target as HTMLInputElement).value })}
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
              @input=${(e: Event) => this.edit({ date: (e.target as HTMLInputElement).value })}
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
          @input=${(e: Event) => this.edit({ start: (e.target as HTMLInputElement).value })}
        />
      </label>
      <label class="field">
        <span>${this.options.lengthLabel ?? "Length"}</span>
        <select name="length" @change=${(e: Event) => this.edit({ minutes: Number((e.target as HTMLSelectElement).value) })}>
          ${lengthChoices(draft.minutes, kind).map((m) => html`<option value=${m} ?selected=${m === draft.minutes}>${m} min</option>`)}
        </select>
      </label>
      ${fields ? fields.render(draft.settings, (settings) => this.edit({ settings })) : nothing}
      <div class="row-toggle">
        <span id="sheet-enabled">On</span>
        <button
          class="switch"
          type="button"
          role="switch"
          aria-labelledby="sheet-enabled"
          aria-checked=${draft.enabled ? "true" : "false"}
          @click=${() => this.edit({ enabled: !draft.enabled })}
        ></button>
      </div>
      ${sheet.errors.length > 0 ? html`<div role="alert"><ul class="errors">${sheet.errors.map((e) => html`<li>${e}</li>`)}</ul></div>` : nothing}
      <div class="actions">
        ${editingRun
          ? html`<button class="btn danger grow ${sheet.confirmDelete ? "confirm" : ""}" type="button" ?disabled=${sheet.busy} @click=${() => void this.deleteRun()}>
              ${sheet.confirmDelete ? "Tap again to delete" : "Delete"}
            </button>`
          : nothing}
        <button class="btn" type="button" @click=${() => this.close()}>Cancel</button>
        <button class="btn primary" type="button" ?disabled=${sheet.busy} @click=${() => void this.save()}>${sheet.busy ? "Saving…" : "Save"}</button>
      </div>
    </dialog>`;
  }
}

/** The list's and the sheet's look. List after sharedStyles, before the card's own rules. */
export const programStyles = css`
  :host {
    /* Error red mixed toward the text colour: readable on both light and dark cards. */
    --lp-error: color-mix(in srgb, var(--error-color, #db4437) 70%, var(--lc-text));
  }
  .section {
    margin-top: 16px;
    padding-top: 10px;
    border-top: 1px solid var(--lc-divider);
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 0 2px 8px;
  }
  .section-title {
    font-size: 16px;
    font-weight: 600;
    margin: 0;
  }
  .banner {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 12px;
    background: color-mix(in srgb, #ffa000 18%, var(--lc-surface));
    font-size: 14px;
    margin-bottom: 8px;
  }
  .banner span {
    flex: 1;
  }
  .banner button {
    font-weight: 600;
    text-decoration: underline;
    min-height: 44px;
  }
  .programs {
    display: flex;
    flex-direction: column;
    gap: 6px;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .program {
    display: flex;
    align-items: center;
    gap: 8px;
    border-radius: 12px;
    background: var(--lc-tile);
    padding: 4px 10px 4px 4px;
  }
  .program-open {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 4px 6px;
    text-align: left;
    border-radius: 10px;
  }
  .program-open:disabled {
    opacity: 1;
  }
  .program .time {
    font-size: 20px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    min-width: 58px;
  }
  .program .what {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .program .days {
    font-size: 14px;
    font-weight: 500;
  }
  .program .meta {
    font-size: 13px;
    color: var(--lc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .program .warn {
    font-size: 13px;
    color: var(--lp-error);
  }
  .program.disabled .time,
  .program.disabled .days {
    color: var(--lc-muted);
  }

  /* ------------------------------------------------------------- program sheet */
  dialog.sheet {
    box-sizing: border-box;
    width: min(100vw, 520px);
    max-width: 100vw;
    max-height: 92vh;
    margin: auto auto 0;
    padding: 16px 16px max(16px, env(safe-area-inset-bottom));
    border: none;
    border-radius: 20px 20px 0 0;
    background: var(--lc-surface);
    color: var(--lc-text);
    overflow-y: auto;
  }
  dialog.sheet::backdrop {
    background: rgba(0, 0, 0, 0.45);
  }
  .sheet h3 {
    margin: 0 0 12px;
    font-size: 18px;
    /* Focused when the sheet opens (so the phone keyboard doesn't pop up), not a control. */
    outline: none;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 14px;
  }
  .field > span,
  .field legend {
    font-size: 13px;
    color: var(--lc-muted);
    padding: 0;
  }
  /* Under a field, about it (the name a new program gets if left empty). */
  .hint {
    margin: -8px 0 14px;
    font-size: 13px;
    color: var(--lc-muted);
  }
  fieldset.field {
    border: none;
    padding: 0;
    margin: 0 0 14px;
  }
  .field input,
  .field select {
    min-height: 44px;
    box-sizing: border-box;
    border-radius: 10px;
    border: 1px solid var(--lc-divider);
    background: var(--lc-tile);
    padding: 0 10px;
    font-size: 16px; /* 16px keeps iOS from zooming in on focus */
  }
  .days-pick {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 6px;
  }
  .repeat-pick {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  /* iOS draws date inputs centred and shrink-wrapped; keep them like the other fields. */
  .field input[type="date"] {
    width: 100%;
    text-align: left;
    -webkit-appearance: none;
    appearance: none;
  }
  .day,
  .seg {
    min-height: 44px;
    border-radius: 10px;
    border: 1px solid var(--lc-divider);
    font-size: 14px;
    font-weight: 500;
  }
  .day[aria-pressed="true"],
  .seg[aria-pressed="true"] {
    background: var(--lc-text);
    border-color: var(--lc-text);
    color: var(--lc-surface);
  }
  .row-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 14px;
    font-size: 15px;
  }
  .errors {
    color: var(--lp-error);
    font-size: 14px;
    margin: 0 0 12px;
    padding-left: 18px;
  }
  .actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    flex-wrap: wrap;
  }
  .actions .grow {
    margin-right: auto;
  }
  .btn {
    min-height: 44px;
    padding: 0 18px;
    border-radius: 22px;
    font-weight: 600;
    background: var(--lc-tile);
  }
  .btn.primary {
    background: var(--lc-text);
    color: var(--lc-surface);
  }
  .btn.danger {
    color: var(--lp-error);
  }
  .btn.danger.confirm {
    background: var(--lp-error);
    color: var(--lc-surface);
  }
`;
