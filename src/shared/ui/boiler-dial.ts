import { css, html, nothing, type ReactiveController, type ReactiveControllerHost, type TemplateResult } from "lit";
import {
  boilerCall, boilerStatus, formatDuration, pendingDone, readAutoOff, runningPreset, runSoFar,
  type BoilerEntities, type BoilerPending, type BoilerStatus,
} from "../core/boiler";
import { runCalls } from "../core/commands";
import { clockTime, formatRemaining } from "../core/time";
import type { HassLike } from "../core/types";
import { commitFor, DEFAULT_ANCHORS, passedMark, ringFill, TIMER_MAX, WHEEL_MAX, type WheelCommit } from "../core/wheel";
import type { WheelValueEvent } from "./boiler-wheel";
import "./boiler-wheel";
import { failed, haptic } from "./feedback";

/** Turning the wheel ticks at every quarter of an hour, like a kitchen timer. */
const TICK_MINUTES = 15;
/** How long to wait for the boiler to report a command before saying it didn't respond. */
export const PENDING_TIMEOUT_MS = 10_000;

export interface BoilerDialHost extends ReactiveControllerHost {
  readonly hass: HassLike | undefined;
  clock(): number;
  toast(text: string): void;
}

export interface BoilerDialOptions {
  ents: () => BoilerEntities | null;
  /** What the centre button starts, in minutes. Default 60. */
  centre?: () => number | undefined;
  anchors?: () => readonly number[] | undefined;
  /** When the run going now started, for the "so far" line; left out, the line isn't shown. */
  runStart?: () => number | null;
}

/**
 * The boiler's wheel with its power button, shared by the Boiler card and the Home card's quick menu.
 * A command shows at once and is checked: if the boiler doesn't report it in time, the host says so.
 */
export class BoilerDial implements ReactiveController {
  /** Minutes under the finger while dragging. */
  drag: number | undefined;
  /** Sent and not yet reported back. */
  pending: BoilerPending | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private host: BoilerDialHost,
    private opts: BoilerDialOptions,
  ) {
    host.addController(this);
  }

  hostDisconnected(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // Nothing can clear these while the card is away; the next state shows what really happened.
    this.pending = null;
    this.drag = undefined;
  }

  /** Call from the host's hass setter: the boiler reported what was sent. */
  hassChanged(): void {
    const ents = this.opts.ents();
    if (this.pending && ents && this.host.hass && pendingDone(this.host.hass, ents, this.pending)) {
      haptic("success");
      this.setPending(null);
    }
  }

  status(): BoilerStatus | null {
    const ents = this.opts.ents();
    return this.host.hass && ents ? boilerStatus(this.host.hass, ents, this.host.clock()) : null;
  }

  isOn(status: BoilerStatus): boolean {
    return this.pending ? this.pending.action === "timer" : status.kind === "running";
  }

  /** The quick timer going now, if any. */
  preset(presets: readonly number[]): number | null {
    if (this.pending) return this.pending.action === "timer" ? this.pending.minutes : null;
    return runningPreset(this.host.hass!, this.opts.ents()!, presets);
  }

  private setPending(pending: BoilerPending | null): void {
    this.pending = pending;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (pending) {
      this.timer = setTimeout(() => {
        if (this.pending !== pending) return;
        this.pending = null;
        haptic("failure");
        this.host.toast("The boiler didn't respond. Check it and try again.");
        this.host.requestUpdate();
      }, PENDING_TIMEOUT_MS);
    }
    this.host.requestUpdate();
  }

  async act(commit: WheelCommit): Promise<void> {
    const hass = this.host.hass;
    const ents = this.opts.ents();
    const status = this.status();
    if (!hass || !ents || !status) return;
    if (status.kind === "offline") {
      haptic("failure");
      this.host.toast("The boiler isn't responding");
      return;
    }
    // Already off, and nothing on its way: nothing to send.
    if (commit.action === "off" && status.kind === "off" && this.pending?.action !== "timer") {
      this.host.requestUpdate();
      return;
    }
    const pending: BoilerPending =
      commit.action === "off" ? { action: "off" } : { action: "timer", minutes: commit.minutes, endMs: this.host.clock() + commit.minutes * 60_000 };
    haptic("light");
    this.setPending(pending);
    try {
      await runCalls(hass, [boilerCall(ents.switch, commit)]);
    } catch (err) {
      if (this.pending === pending) this.setPending(null);
      haptic("failure");
      this.host.toast(failed("Couldn't reach the boiler", err));
    }
  }

  /** Forgets a drag that can't finish (its menu closed). */
  cancelDrag(): void {
    this.drag = undefined;
  }

  private onChanging = (e: CustomEvent<WheelValueEvent>): void => {
    const { minutes } = e.detail;
    // Taking hold of the wheel, then the marks it's turned past.
    if (this.drag === undefined) haptic("light");
    else if (minutes !== this.drag) {
      if (minutes === 0) haptic("light");
      else if (passedMark(this.drag, minutes, TICK_MINUTES)) haptic("selection");
    }
    this.drag = minutes;
    this.host.requestUpdate();
  };

  private onChanged = (e: CustomEvent<WheelValueEvent>): void => {
    this.drag = undefined;
    this.host.requestUpdate();
    void this.act(commitFor(e.detail.minutes));
  };

  private onCancel = (): void => {
    this.drag = undefined;
    this.host.requestUpdate();
  };

  render(status: BoilerStatus): TemplateResult {
    const hass = this.host.hass!;
    const ents = this.opts.ents()!;
    const time = (ms: number) => clockTime(ms, hass.config?.time_zone);
    const centre = this.opts.centre?.() ?? WHEEL_MAX;
    const offline = status.kind === "offline";
    const { drag, pending } = this;
    let minutes = 0;
    let fraction = 0;
    let big = "Off";
    let unit = "";
    let stop = false;
    let sub = `Tap for ${formatDuration(centre)}`;
    let valueText = "Off";
    let soFarLine = "";
    if (offline) {
      big = "Not responding";
      sub = status.lastSeen ? `Last seen ${time(Date.parse(status.lastSeen))}` : "Not found";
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
      const start = this.opts.runStart?.() ?? null;
      const soFar = start === null ? null : runSoFar(this.host.clock() - start, rem);
      // With an end time, the third line is this run's time so far and in all; without, how long it has been on.
      soFarLine = soFar?.text ?? "";
      if (rem !== null) {
        fraction = ringFill(rem);
        minutes = Math.min(TIMER_MAX, Math.ceil(rem / 60));
        big = formatRemaining(rem);
        sub = `Off at ${time(this.host.clock() + rem * 1000)}`;
        stop = true;
        valueText = status.overMax ? `${Math.ceil(rem / 60)} minutes left, more than the wheel shows` : `${minutes} minutes left`;
      } else {
        fraction = 1;
        minutes = WHEEL_MAX;
        big = "On";
        const auto = readAutoOff(hass, ents);
        sub = auto !== null ? `Turns off after ${formatDuration(auto)}` : "No end time";
        valueText = "On, no end time";
      }
      if (soFar) valueText += `, ${soFar.spoken}`;
    }
    const on = this.isOn(status);
    return html`<switcher-heater-wheel
      label="Boiler timer"
      .minutes=${minutes}
      .fraction=${fraction}
      .anchors=${this.opts.anchors?.() ?? DEFAULT_ANCHORS}
      value-text=${valueText}
      ?disabled=${offline}
      @wheel-changing=${this.onChanging}
      @wheel-changed=${this.onChanged}
      @wheel-cancel=${this.onCancel}
    >
      <button class="power ${on ? "on" : ""}" ?disabled=${offline} @click=${() => void this.act(on ? { action: "off" } : { action: "timer", minutes: centre })}>
        ${soFarLine ? html`<span class="so-far">${soFarLine}</span>` : nothing}
        <span class="big ${offline ? "words" : big.length > 5 ? "long" : ""}">${big}${unit ? html`<span class="unit"> ${unit}</span>` : nothing}</span>
        <span class="sub">${sub}${stop ? html`<br /><span class="stop" aria-hidden="true">Tap to stop</span>` : nothing}</span>
        <span class="sr">${on ? ". Turns the boiler off" : `. Starts the boiler for ${formatDuration(centre)}`}</span>
      </button>
    </switcher-heater-wheel>`;
  }
}

export const boilerDialStyles = css`
  /* Three rows: the big line sits in the exact centre whatever is above or below it, and the two
     small lines are the same distance from it. */
  .power {
    border-radius: 50%;
    display: grid;
    grid-template-rows: 1fr auto 1fr;
    justify-items: center;
    row-gap: 6px;
    background: var(--lc-tile);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
    touch-action: manipulation;
    transition: background-color 0.25s;
  }
  .power.on {
    background: color-mix(in srgb, var(--switcher-heater-accent, var(--lc-heat)) 16%, var(--lc-surface));
  }
  .power .big {
    grid-row: 2;
    font-size: 34px;
    font-weight: 600;
    line-height: 1.05;
    font-variant-numeric: tabular-nums;
  }
  /* A countdown with hours ("1:30:00") would nearly touch the ring. */
  .power .big.long {
    font-size: 30px;
  }
  /* "Not responding": words, not a number; one line inside the circle. */
  .power .big.words {
    font-size: 22px;
  }
  .power .unit {
    font-size: 15px;
    font-weight: 500;
    margin-left: 2px;
  }
  .power .sub,
  .power .so-far {
    font-size: 13px;
    color: var(--lc-muted);
    text-align: center;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
  }
  .power .sub {
    grid-row: 3;
    align-self: start;
    max-width: 80%;
  }
  /* This run's time so far, above the big line. */
  .power .so-far {
    grid-row: 1;
    align-self: end;
    white-space: nowrap;
  }
`;
