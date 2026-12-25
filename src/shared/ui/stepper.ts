import { css, html, svg, type TemplateResult } from "lit";

/**
 * The one way to enter a number on every card (#25): − and + buttons around the value. Quick
 * picks stay chips; this is for the value in between. `values` lists every value allowed, in
 * order; − and + move to the one before or after the current value.
 */
export interface StepperOptions {
  /** What the number is, for the group and both buttons ("Length", "Minutes"). */
  label: string;
  value: number;
  values: readonly number[];
  /** How the value reads ("45 min"). */
  format: (v: number) => string;
  onChange: (v: number) => void;
  disabled?: boolean;
}

const MINUS = svg`<path d="M5 12h14"></path>`;
const PLUS = svg`<path d="M5 12h14M12 5v14"></path>`;

/** The value next to `value` in `values`: the first one past it in the direction moved, or null at the end. */
export function stepValue(values: readonly number[], value: number, dir: 1 | -1): number | null {
  const next = dir > 0 ? values.find((v) => v > value) : values.findLast((v) => v < value);
  return next ?? null;
}

export function renderStepper(o: StepperOptions): TemplateResult {
  const down = stepValue(o.values, o.value, -1);
  const up = stepValue(o.values, o.value, 1);
  const btn = (dir: "less" | "more", to: number | null, body: ReturnType<typeof svg>) =>
    html`<button class="num-step" type="button" data-dir=${dir} aria-label="${o.label}: ${dir}" ?disabled=${o.disabled || to === null}
      @click=${() => to !== null && o.onChange(to)}><svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg></button>`;
  return html`<div class="num" role="group" aria-label=${o.label}>
    ${btn("less", down, MINUS)}<output class="num-value" aria-live="polite">${o.format(o.value)}</output>${btn("more", up, PLUS)}
  </div>`;
}

export const stepperStyles = css`
  .num {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .num-step {
    width: 44px;
    height: 44px;
    flex: none;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--lc-tile);
  }
  /* On a grey panel the buttons are white, like the AC's Climate React numbers. */
  .panel .num-step {
    background: var(--lc-surface);
  }
  .num-step svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }
  .num-step:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .num-value {
    min-width: 4.5em;
    text-align: center;
    font-size: 18px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
`;
