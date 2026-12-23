import { css } from "lit";

/** The boiler card's own rules; the shared look comes from sharedStyles and programStyles, listed before these. */
export const boilerStyles = css`
  :host {
    --lb-hot: var(--switcher-boiler-accent, var(--lc-heat));
  }
  button:disabled {
    cursor: default;
    opacity: 0.45;
  }
  .state {
    font-size: 14px;
    color: var(--lc-muted);
  }
  .state.on {
    color: var(--lc-text);
    font-weight: 600;
  }
  switcher-boiler-wheel {
    margin: 4px auto 12px;
  }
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
    background: color-mix(in srgb, var(--lb-hot) 16%, var(--lc-surface));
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
  .presets {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(64px, 1fr));
    gap: 8px;
    margin-bottom: 12px;
  }
  .preset {
    min-height: 44px;
    border-radius: 22px;
    background: var(--lc-surface);
    border: 1px solid var(--lc-divider);
    font-size: 15px;
    font-weight: 500;
  }
  .preset[aria-pressed="true"] {
    border-color: var(--lb-hot);
    box-shadow: inset 0 0 0 1px var(--lb-hot);
    font-weight: 600;
  }
  .readings {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(90px, 1fr));
    gap: 8px;
  }
  .reading {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 10px;
    border-radius: 12px;
    background: var(--lc-tile);
    min-height: 44px;
    justify-content: center;
  }
  .reading .label {
    font-size: 12px;
    color: var(--lc-muted);
  }
  .reading .value {
    font-size: 16px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .reading select {
    appearance: none;
    -webkit-appearance: none;
    background: none;
    border: none;
    padding: 0;
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    text-decoration: underline;
    text-decoration-color: var(--lc-divider);
    text-underline-offset: 3px;
    cursor: pointer;
    width: 100%;
  }
  /* ------------------------------------------------------------- history */
  .history {
    --k-scheduled: var(--switcher-boiler-scheduled-color, #1d9e75);
    --k-manual: var(--switcher-boiler-manual-color, #7f77dd);
    --k-outside: var(--switcher-boiler-outside-color, #878787);
  }
  .k-scheduled {
    --k: var(--k-scheduled);
  }
  .k-manual {
    --k: var(--k-manual);
  }
  .k-outside {
    --k: var(--k-outside);
  }
  .week-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    margin: 0 2px;
  }
  .week-total {
    font-size: 20px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .week-sub {
    font-size: 13px;
    color: var(--lc-muted);
  }
  .week {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 6px;
    margin: 10px 2px 0;
  }
  .week .col {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
  }
  .week .bar {
    height: 72px;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    border-radius: 4px;
    overflow: hidden;
    background: var(--lc-tile);
  }
  .week .bar i {
    display: block;
    background: var(--k);
  }
  .week .day-label {
    font-size: 12px;
    text-align: center;
    color: var(--lc-muted);
  }
  .week .today .day-label {
    color: var(--lc-text);
    font-weight: 600;
  }
  .legend {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    margin: 8px 2px 0;
    font-size: 12px;
    color: var(--lc-muted);
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .swatch {
    width: 9px;
    height: 9px;
    border-radius: 2px;
    background: var(--k);
  }
  .filters {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin: 14px 0 4px;
  }
  .chip {
    min-height: 44px;
    padding: 0 11px;
    border-radius: 18px;
    border: 1px solid var(--lc-divider);
    font-size: 13px;
    font-weight: 500;
  }
  .day-group {
    margin-top: 14px;
  }
  .day-head {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
    color: var(--lc-muted);
    margin: 0 2px 6px;
  }
  .strip {
    position: relative;
    height: 10px;
    border-radius: 5px;
    overflow: hidden;
    background: var(--lc-tile);
  }
  .strip i {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 2px;
    background: var(--k);
  }
  .ticks {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--lc-muted);
    margin: 2px 0 2px;
  }
  .runs {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .run {
    display: grid;
    grid-template-columns: 32px minmax(0, 1fr) auto;
    gap: 10px;
    align-items: center;
    padding: 10px 2px;
    border-top: 1px solid var(--lc-divider);
  }
  .kind-icon {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--k) 18%, var(--lc-surface));
    color: color-mix(in srgb, var(--k) 65%, var(--lc-text));
  }
  .kind-icon svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .run-main {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .run-time {
    font-size: 15px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .badge {
    display: inline-block;
    margin-left: 2px;
    padding: 1px 8px;
    border-radius: 10px;
    font-size: 12px;
    font-weight: 500;
    vertical-align: 1px;
    background: color-mix(in srgb, var(--k) 18%, var(--lc-surface));
    color: color-mix(in srgb, var(--k) 55%, var(--lc-text));
  }
  .run-detail {
    font-size: 13px;
    color: var(--lc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .run-bar {
    display: block;
    height: 6px;
    margin-top: 6px;
    border-radius: 3px;
    background: var(--lc-tile);
    overflow: hidden;
  }
  .run-bar i {
    display: block;
    height: 100%;
    border-radius: 3px;
    background: var(--k);
  }
  .run-length {
    font-size: 15px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  .live {
    display: block;
    font-size: 12px;
    font-weight: 600;
    color: var(--lb-hot);
  }
  .energy {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    margin: 10px 0 0;
  }
  .energy div {
    padding: 8px 10px;
    border-radius: 12px;
    background: var(--lc-tile);
  }
  .energy dt {
    font-size: 12px;
    color: var(--lc-muted);
  }
  .energy dd {
    margin: 2px 0 0;
    font-size: 16px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .energy dd.sub {
    margin: 0;
    font-size: 13px;
    font-weight: 400;
    color: var(--lc-muted);
  }
  .more {
    display: block;
    width: 100%;
    min-height: 44px;
    margin-top: 10px;
    border-radius: 14px;
    background: var(--lc-tile);
    font-size: 14px;
    font-weight: 600;
  }
  .foot {
    text-align: center;
    font-size: 13px;
    color: var(--lc-muted);
    margin-top: 12px;
  }
`;
