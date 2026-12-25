/**
 * The boiler wheel: one round is 60 minutes, measured clockwise from 12 o'clock.
 * Going on past 12 o'clock starts another round on top of the first, up to the Switcher's
 * longest timer (150 minutes, two and a half rounds).
 */
export const WHEEL_MAX = 60;
/** The longest timer the Switcher accepts (`turn_on_with_timer`), and the wheel's end. */
export const TIMER_MAX = 150;
export const DEFAULT_ANCHORS: readonly number[] = [0, 15, 30, 45, 60];
export const SNAP_DISTANCE = 2.5;
/** How far (minutes) the finger may wind on past either end before the wheel lets go of it. */
export const DRAG_SLACK = 30;

/** Angle in degrees, clockwise from 12 o'clock, 0 ≤ θ < 360, of a point relative to the centre. */
export function angleOf(cx: number, cy: number, x: number, y: number): number {
  const deg = (Math.atan2(x - cx, cy - y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

function minutesAt(angle: number): number {
  return (((angle % 360) + 360) % 360) / 6;
}

/** Snap to the anchors of whichever round the value is in (15, 30… and 75, 90…), within 0–150. */
export function snap(minutes: number, anchors: readonly number[] = DEFAULT_ANCHORS): number {
  const v = Math.min(TIMER_MAX, Math.max(0, minutes));
  const round = Math.floor(v / WHEEL_MAX) * WHEEL_MAX;
  for (const base of [round - WHEEL_MAX, round, round + WHEEL_MAX]) {
    for (const a of anchors) {
      const t = base + a;
      if (t >= 0 && t <= TIMER_MAX && Math.abs(v - t) <= SNAP_DISTANCE) return t;
    }
  }
  return Math.round(v);
}

/**
 * The finger's position in minutes counted round and round (not yet snapped or limited to 0–150),
 * for a new pointer angle: the point at that angle nearest the previous position. Winding on past
 * either end is followed for up to DRAG_SLACK minutes, so turning back finds the end again.
 */
export function dragPosition(previous: number, angle: number): number {
  const raw = minutesAt(angle);
  const pos = raw + Math.round((previous - raw) / WHEEL_MAX) * WHEEL_MAX;
  return Math.min(TIMER_MAX + DRAG_SLACK, Math.max(-DRAG_SLACK, pos));
}

/**
 * Where a touch on the ring starts: that point of the round drawn on top (the one the current value
 * is in), so a touch at 10 while running 60 minutes means 10, and while running 90 means 70.
 * At 12 o'clock it is the start or the end of that round, whichever is nearer the current value
 * (so 0 while off, not a full round). Past 150, the round underneath shows there: a round less.
 */
export function startPosition(current: number, angle: number): number {
  const raw = minutesAt(angle);
  const base = Math.max(0, Math.ceil(Math.min(current, TIMER_MAX) / WHEEL_MAX) - 1) * WHEEL_MAX;
  if (raw <= SNAP_DISTANCE || raw >= WHEEL_MAX - SNAP_DISTANCE) {
    const ends = [base, base + WHEEL_MAX].filter((v) => v <= TIMER_MAX);
    return ends.reduce((a, b) => (Math.abs(b - current) < Math.abs(a - current) ? b : a));
  }
  const pos = base + raw;
  if (pos <= TIMER_MAX) return pos;
  return pos <= TIMER_MAX + SNAP_DISTANCE ? TIMER_MAX : pos - WHEEL_MAX;
}

/** The value for a finger position: snapped, within 0–150. */
export function valueAt(position: number, anchors: readonly number[] = DEFAULT_ANCHORS): number {
  return snap(position, anchors);
}

/** Keyboard steps: arrows ±1, Page Up/Down ±5, Home/End to 0/150. */
export function keyValue(current: number, key: string): number | null {
  const clampV = (v: number) => Math.min(TIMER_MAX, Math.max(0, v));
  switch (key) {
    case "ArrowUp":
    case "ArrowRight":
      return clampV(current + 1);
    case "ArrowDown":
    case "ArrowLeft":
      return clampV(current - 1);
    case "PageUp":
      return clampV(current + 5);
    case "PageDown":
      return clampV(current - 5);
    case "Home":
      return 0;
    case "End":
      return TIMER_MAX;
    default:
      return null;
  }
}

export type WheelCommit = { action: "off" } | { action: "timer"; minutes: number };

/** What letting go of the wheel does: 0 turns the boiler off; 1–150 starts a timer. */
export function commitFor(minutes: number): WheelCommit {
  const m = Math.round(minutes);
  return m <= 0 ? { action: "off" } : { action: "timer", minutes: Math.min(TIMER_MAX, m) };
}

/** Rounds of the ring to fill for the remaining time: 0.5 is half a round, 1.5 a round and a half; at most 2.5. */
export function ringFill(remainingSeconds: number | null): number {
  if (remainingSeconds === null || remainingSeconds <= 0) return 0;
  return Math.min(remainingSeconds, TIMER_MAX * 60) / (WHEEL_MAX * 60);
}

/** End point of the ring's arc for SVG drawing, on a circle of radius r centred at (cx, cy). */
export function arcPoint(cx: number, cy: number, r: number, fraction: number): { x: number; y: number } {
  const a = (Math.min(1, Math.max(0, fraction)) * 2 * Math.PI);
  return { x: cx + r * Math.sin(a), y: cy - r * Math.cos(a) };
}

/** Whether a turn from one value to another reached or passed a mark (every `step`), either way. */
export function passedMark(from: number, to: number, step: number): boolean {
  return to > from ? Math.floor(to / step) > Math.floor(from / step) : Math.ceil(to / step) < Math.ceil(from / step);
}
