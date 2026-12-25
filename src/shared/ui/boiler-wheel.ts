import { css, html, LitElement, nothing, svg } from "lit";
import { angleOf, arcPoint, DEFAULT_ANCHORS, dragPosition, keyValue, startPosition, TIMER_MAX, valueAt, WHEEL_MAX } from "../core/wheel";
import { defineOnce } from "./define";

/** Drawing units (the SVG viewBox): a 280-unit square, ring of radius 104 and width 24. */
export const RING = { size: 280, centre: 140, radius: 104, width: 24 } as const;
/** A touch counts as "on the ring" this far inside and outside its edges (drawing units). */
const BAND_INSIDE = 20;
const BAND_OUTSIDE = 24;
/** Keyboard changes are sent once the keys have been still for this long. */
export const KEY_COMMIT_MS = 800;

export interface WheelValueEvent {
  minutes: number;
}

/**
 * The boiler wheel: a ring of 60 minutes, clockwise from 12 o'clock. Going on past 12 o'clock adds
 * another round on top (drawn darker), up to 150 minutes.
 * - Drag on the ring: `wheel-changing` while moving, `wheel-changed` on release, `wheel-cancel` if
 *   the browser takes the gesture (nothing is sent then: a stray gesture must not start the boiler).
 * - Snaps to the anchors on every round; winding past 150 stays at 150, and back past 0 stays at 0.
 * - A handle with an arrow (the direction that adds time) marks the value, also when the boiler is off.
 * - The centre is a slot for the card's own button, which sits above the ring.
 * - role=slider with arrow keys (±1), Page Up/Down (±5), Home/End.
 */
export class LocalBoilerWheel extends LitElement {
  static override properties = {
    minutes: { type: Number },
    fraction: { type: Number },
    valueText: { type: String, attribute: "value-text" },
    label: { type: String },
    disabled: { type: Boolean, reflect: true },
    anchors: { attribute: false },
    _drag: { state: true },
  };

  declare minutes: number;
  /** Rounds filled, 0–2.5; 1 is a full round of 60 minutes (the remaining time can be between whole minutes). */
  declare fraction: number;
  declare valueText: string;
  declare label: string;
  declare disabled: boolean;
  declare anchors: readonly number[];
  declare _drag: number | undefined;

  private start: { id: number } | null = null;
  /** The finger's position in minutes counted round and round, while dragging. */
  private position = 0;
  private keyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super();
    this.minutes = 0;
    this.fraction = 0;
    this.valueText = "";
    this.label = "Boiler timer";
    this.disabled = false;
    this.anchors = DEFAULT_ANCHORS;
    this._drag = undefined;
  }

  static override styles = css`
    :host {
      display: block;
      --wheel-accent: var(--switcher-heater-accent, var(--lc-heat, #c2410c));
      --wheel-track: color-mix(in srgb, var(--primary-text-color, #212121) 12%, transparent);
    }
    .wheel {
      position: relative;
      width: min(100%, var(--dial-size, 280px));
      aspect-ratio: 1;
      margin: 0 auto;
    }
    .dial {
      position: absolute;
      inset: 0;
      border-radius: 50%;
      /* A circular drag moves in every direction, so the page can't scroll from the ring itself. */
      touch-action: none;
      cursor: pointer;
      outline: none;
      user-select: none;
      -webkit-user-select: none;
      -webkit-tap-highlight-color: transparent;
    }
    .dial:focus-visible {
      box-shadow: 0 0 0 3px var(--lc-focus, var(--primary-color, #03a9f4));
    }
    :host([disabled]) .dial {
      cursor: default;
      opacity: 0.45;
    }
    svg {
      display: block;
      width: 100%;
      height: 100%;
      overflow: visible;
    }
    .track {
      fill: none;
      stroke: var(--wheel-track);
    }
    .arc {
      fill: none;
      stroke: var(--wheel-accent);
      /* Flat at 12 o'clock; the handle covers the moving end. */
      stroke-linecap: butt;
    }
    .tick {
      fill: var(--primary-text-color, #212121);
      opacity: 0.35;
    }
    .tick-label {
      font: 500 13px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      fill: color-mix(in srgb, var(--primary-text-color, #212121) 72%, var(--card-background-color, #fff));
      text-anchor: middle;
      dominant-baseline: central;
    }
    .arc.round-2 {
      stroke: color-mix(in srgb, var(--wheel-accent) 72%, #000);
    }
    .arc.round-3 {
      stroke: color-mix(in srgb, var(--wheel-accent) 50%, #000);
    }
    /* A later round lies on top of the earlier one: a soft edge shows the overlap. */
    .overlap {
      filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.45));
    }
    .handle {
      fill: #fff;
      stroke: var(--wheel-accent);
      stroke-width: 3;
      filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35));
    }
    .arrow {
      fill: none;
      stroke: var(--wheel-accent);
      stroke-width: 2.75;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .centre {
      position: absolute;
      left: 24%;
      top: 24%;
      width: 52%;
      height: 52%;
      display: grid;
    }
  `;

  /** The value shown: the drag in progress, else the property. */
  get shownMinutes(): number {
    return this._drag ?? this.minutes;
  }

  private geometry(e: PointerEvent) {
    const r = (this.renderRoot.querySelector(".dial") as HTMLElement).getBoundingClientRect();
    const scale = RING.size / r.width;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const distance = Math.hypot(e.clientX - cx, e.clientY - cy) * scale;
    return { angle: angleOf(cx, cy, e.clientX, e.clientY), distance };
  }

  private emit(type: "wheel-changing" | "wheel-changed" | "wheel-cancel", minutes: number) {
    this.dispatchEvent(new CustomEvent<WheelValueEvent>(type, { detail: { minutes } }));
  }

  private set(v: number) {
    if (v === this._drag) return;
    this._drag = v;
    this.emit("wheel-changing", v);
  }

  private onDown = (e: PointerEvent) => {
    if (this.disabled || (e.pointerType === "mouse" && e.button !== 0)) return;
    const { angle, distance } = this.geometry(e);
    if (distance < RING.radius - RING.width / 2 - BAND_INSIDE || distance > RING.radius + RING.width / 2 + BAND_OUTSIDE) return;
    this.start = { id: e.pointerId };
    try {
      (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
    } catch {
      // Synthetic pointers can't be captured; the drag still works.
    }
    // The same place on the ring is 15, 75 and 135: take the one nearest the wheel's value now.
    this.position = startPosition(this.shownMinutes, angle);
    this.set(valueAt(this.position, this.anchors));
  };

  private onMove = (e: PointerEvent) => {
    if (!this.start || e.pointerId !== this.start.id || this._drag === undefined) return;
    this.position = dragPosition(this.position, this.geometry(e).angle);
    this.set(valueAt(this.position, this.anchors));
  };

  private onUp = (e: PointerEvent) => {
    if (!this.start || e.pointerId !== this.start.id) return;
    const v = this._drag;
    this.start = null;
    this._drag = undefined;
    if (v !== undefined) this.emit("wheel-changed", v);
  };

  /** Only the dial losing our own pointer ends a drag (capture moving between elements bubbles). */
  private onLostCapture = (e: PointerEvent) => {
    if (e.target !== e.currentTarget || !this.start || e.pointerId !== this.start.id) return;
    this.onUp(e);
  };

  private onCancel = (e: PointerEvent) => {
    if (!this.start || e.pointerId !== this.start.id) return;
    const v = this._drag ?? this.minutes;
    this.start = null;
    this._drag = undefined;
    this.emit("wheel-cancel", v);
  };

  private onKey = (e: KeyboardEvent) => {
    if (this.disabled) return;
    const v = keyValue(this.shownMinutes, e.key);
    if (v === null) return;
    e.preventDefault();
    this.set(v);
    if (this.keyTimer) clearTimeout(this.keyTimer);
    this.keyTimer = setTimeout(() => {
      this.keyTimer = null;
      const final = this._drag;
      this._drag = undefined;
      if (final !== undefined) this.emit("wheel-changed", final);
    }, KEY_COMMIT_MS);
  };

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.keyTimer) clearTimeout(this.keyTimer);
    this.keyTimer = null;
    this.start = null;
    this._drag = undefined;
  }

  private arc(fraction: number, round: number, overlap: boolean) {
    const { centre: c, radius: r, width } = RING;
    const cls = `arc round-${round}${overlap ? " overlap" : ""}`;
    if (fraction <= 0) return nothing;
    if (fraction >= 0.9995) return svg`<circle class=${cls} cx=${c} cy=${c} r=${r} stroke-width=${width}></circle>`;
    const end = arcPoint(c, c, r, fraction);
    const large = fraction > 0.5 ? 1 : 0;
    return svg`<path class=${cls} stroke-width=${width} d="M ${c} ${c - r} A ${r} ${r} 0 ${large} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}"></path>`;
  }

  /** The filled rounds: the last whole round underneath, the round in progress on top. */
  private rounds(rounds: number) {
    if (rounds <= 0) return nothing;
    const whole = Math.floor(rounds + 0.0005);
    const part = rounds - whole;
    if (part < 0.0005) return this.arc(1, whole, false);
    return svg`${whole > 0 ? this.arc(1, whole, false) : nothing}${this.arc(part, whole + 1, whole > 0)}`;
  }

  /** The handle, with an arrow along the ring pointing the way that adds time (right, at 12 o'clock). */
  private handle(rounds: number) {
    const { centre: c, radius: r } = RING;
    const part = rounds - Math.floor(rounds + 0.0005);
    const at = rounds > 0 && part < 0.0005 ? 1 : part;
    const p = arcPoint(c, c, r, at);
    return svg`<g class="knob" transform="translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})">
      <circle class="handle" r="14"></circle>
      <path class="arrow" transform="rotate(${(at * 360).toFixed(1)})" d="M -2.5 -5.5 L 3.5 0 L -2.5 5.5"></path>
    </g>`;
  }

  override render() {
    const { size, centre: c, radius: r, width } = RING;
    const shown = this.shownMinutes;
    const rounds = this._drag !== undefined ? this._drag / WHEEL_MAX : Math.min(TIMER_MAX / WHEEL_MAX, Math.max(0, this.fraction));
    const labelR = r + width / 2 + 13;
    const ticks = this.anchors.filter((a) => a > 0 && a < WHEEL_MAX);
    return html`<div class="wheel">
      <div
        class="dial"
        role="slider"
        tabindex=${this.disabled ? -1 : 0}
        aria-label=${this.label}
        aria-valuemin="0"
        aria-valuemax=${TIMER_MAX}
        aria-valuenow=${shown}
        aria-valuetext=${this._drag !== undefined ? (shown === 0 ? "Off" : `${shown} minutes`) : this.valueText}
        aria-disabled=${this.disabled ? "true" : "false"}
        @pointerdown=${this.onDown}
        @pointermove=${this.onMove}
        @pointerup=${this.onUp}
        @pointercancel=${this.onCancel}
        @lostpointercapture=${this.onLostCapture}
        @keydown=${this.onKey}
      >
        <svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
          <circle class="track" cx=${c} cy=${c} r=${r} stroke-width=${width}></circle>
          ${ticks.map((a) => {
            const p = arcPoint(c, c, r, a / WHEEL_MAX);
            return svg`<circle class="tick" cx=${p.x} cy=${p.y} r="2.5"></circle>`;
          })}
          ${[...ticks, WHEEL_MAX].map((a) => {
            const p = arcPoint(c, c, labelR, a / WHEEL_MAX);
            return svg`<text class="tick-label" x=${p.x} y=${p.y}>${a}</text>`;
          })}
          ${this.rounds(rounds)}
          ${this.disabled ? nothing : this.handle(rounds)}
        </svg>
      </div>
      <div class="centre"><slot></slot></div>
    </div>`;
  }
}

defineOnce("switcher-heater-wheel", LocalBoilerWheel);

declare global {
  interface HTMLElementTagNameMap {
    "switcher-heater-wheel": LocalBoilerWheel;
  }
}
