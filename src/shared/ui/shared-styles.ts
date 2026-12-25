import { css } from "lit";

/**
 * The look every card shares. A card lists these first and its own styles after them:
 * `static styles = [sharedStyles, myStyles]`, so a card can override any rule here.
 *
 * Colours come from the theme (text and card colours), so the cards follow light and dark themes
 * and keep WCAG AA contrast on the tiles.
 */
export const sharedStyles = css`
  /* Inner tabs (Control, History, …), the same on every card. */
  .tabs {
    display: grid;
    grid-template-columns: repeat(var(--tabs, 2), minmax(0, 1fr));
    gap: 2px;
    padding: 3px;
    margin: 0 0 12px;
    border-radius: 12px;
    background: var(--lc-tile);
  }
  .tab {
    min-height: 44px;
    border-radius: 9px;
    font-size: 14px;
    font-weight: 500;
    color: var(--lc-muted);
  }
  .tab[aria-selected="true"] {
    background: var(--lc-surface);
    color: var(--lc-text);
    font-weight: 600;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  }

  :host {
    display: block;
    --lc-text: var(--primary-text-color, #212121);
    --lc-surface: var(--card-background-color, var(--ha-card-background, #fff));
    /* The theme's secondary-text grey is too faint on a grey tile, so muted text is mixed from text and card. */
    --lc-muted: color-mix(in srgb, var(--lc-text) 72%, var(--lc-surface));
    --lc-tile: color-mix(in srgb, var(--lc-text) 5%, var(--lc-surface));
    --lc-accent: var(--primary-color, #03a9f4);
    /* The focus ring: the accent pulled toward the text colour, so it keeps 3:1 against the card
       in light and dark themes (the default light-blue accent alone is 2.4:1 on white). */
    --lc-focus: color-mix(in srgb, var(--lc-accent) 60%, var(--lc-text));
    --lc-divider: var(--divider-color, rgba(0, 0, 0, 0.12));
    --lc-radius: var(--ha-card-border-radius, 16px);
    /* State colours from the theme, so every card's green, amber and red are the same ones. */
    --lc-ok: var(--success-color, #2e9d5b);
    --lc-warn: var(--warning-color, #e08a00);
    --lc-bad: var(--error-color, #d64545);
    /* The same two as words: mixed with the text colour, so they read on light and dark cards. */
    --lc-warn-text: color-mix(in srgb, var(--lc-warn) 50%, var(--lc-text));
    --lc-bad-text: color-mix(in srgb, var(--lc-bad) 70%, var(--lc-text));
    /* Hot water and heating: one orange for the boiler and the AC's heat mode, readable as text. */
    --lc-heat: #c2410c;
    /* The smallest tap target. */
    --lc-target: 44px;
  }
  ha-card {
    display: block;
    padding: 12px;
    background: var(--lc-surface);
    color: var(--lc-text);
    border-radius: var(--lc-radius);
  }
  button,
  select,
  input {
    font: inherit;
    color: inherit;
  }
  button {
    background: none;
    border: none;
    padding: 0;
    margin: 0;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--lc-focus);
    outline-offset: 2px;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 0 2px 8px;
  }
  .title {
    font-size: 20px;
    font-weight: 600;
    margin: 0;
  }
  .pill {
    min-height: var(--lc-target);
    padding: 0 16px;
    border-radius: 22px;
    background: var(--lc-tile);
    font-size: 14px;
    font-weight: 500;
    white-space: nowrap;
  }
  /* A message in words, the same on every card: amber needs you or doesn't respond, red stopped or
     failed. The class is doubled to win over the colour of the line it's on. */
  .problem.problem {
    color: var(--lc-warn-text);
    font-weight: 500;
  }
  .problem.bad {
    color: var(--lc-bad-text);
  }
  /* A message with a button. */
  .banner {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
    padding: 8px 8px 8px 14px;
    border-radius: 12px;
    background: color-mix(in srgb, var(--lc-warn) 16%, var(--lc-surface));
    font-size: 14px;
    line-height: 1.4;
  }
  .banner span {
    flex: 1;
  }
  .banner .pill {
    background: var(--lc-surface);
    font-weight: 600;
  }
  /* A picked option is filled, on every card. */
  .chip[aria-pressed="true"] {
    background: var(--lc-text);
    border-color: var(--lc-text);
    color: var(--lc-surface);
    font-weight: 600;
  }
  .switch {
    position: relative;
    width: 52px;
    height: 32px;
    flex: none;
    border-radius: 16px;
    /* Home Assistant's own switch colours where the theme sets them; visible on dark cards too. */
    background: var(--switch-unchecked-track-color, color-mix(in srgb, var(--lc-text) 32%, var(--lc-surface)));
    transition: background-color 0.2s;
  }
  .switch::after {
    content: "";
    position: absolute;
    top: 4px;
    left: 4px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--switch-unchecked-button-color, var(--lc-surface));
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
    transition: transform 0.2s;
  }
  /* The accent by default; the lights card uses the room's light colour instead. */
  .switch[aria-checked="true"] {
    background: var(--switch-checked-track-color, var(--lc-accent));
  }
  .switch[aria-checked="true"]::after {
    transform: translateX(20px);
    background: var(--switch-checked-button-color, var(--lc-surface));
  }
  .switch:disabled,
  .chip:disabled,
  .pill:disabled {
    opacity: 0.45;
    cursor: default;
  }
  /* A snackbar above the phone's home bar and over any open menu, so it's seen wherever the tap was. */
  .toast {
    position: fixed;
    left: 50%;
    bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    z-index: 10;
    transform: translateX(-50%);
    box-sizing: border-box;
    width: max-content;
    max-width: min(440px, calc(100vw - 32px));
    padding: 12px 16px;
    border-radius: 12px;
    background: var(--lc-text);
    color: var(--lc-surface);
    font-size: 14px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
  }
  .toast-idle {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .empty {
    color: var(--lc-muted);
    padding: 8px 2px;
    font-size: 14px;
  }
  /* Read by screen readers only. */
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      transition: none !important;
      animation: none !important;
    }
  }
`;

/** A sheet's top: the grabber, then the title with × beside it. Every sheet has it, the program sheet too. */
export const sheetHeadStyles = css`
  .grabber {
    width: 40px;
    height: 4px;
    margin: 0 auto 10px;
    border-radius: 2px;
    background: var(--lc-divider);
  }
  .sheet-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }
  .sheet-head h2,
  .sheet-head h3 {
    font-size: 20px;
    font-weight: 600;
    margin: 0;
  }
  .close {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--lc-tile);
    font-size: 22px;
    line-height: 1;
  }
`;

/** Bottom sheets (quick menus and settings), for the cards that open them. */
export const sheetStyles = [
  sheetHeadStyles,
  css`
  /* A bottom sheet over the dashboard: quick menus and settings. */
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 8;
    background: rgba(0, 0, 0, 0.45);
    touch-action: none;
  }
  .sheet {
    position: fixed;
    left: 50%;
    bottom: 0;
    z-index: 9;
    width: min(100%, 480px);
    max-height: 88vh;
    overflow-y: auto;
    transform: translateX(-50%);
    box-sizing: border-box;
    padding: 8px 16px calc(16px + env(safe-area-inset-bottom, 0px));
    border-radius: 24px 24px 0 0;
    background: var(--lc-surface);
    color: var(--lc-text);
    box-shadow: 0 -8px 32px rgba(0, 0, 0, 0.25);
    animation: sheet-in 0.22s ease-out;
  }
  .sheet:focus {
    outline: none;
  }
  .link {
    display: block;
    width: 100%;
    min-height: 48px;
    margin-top: 12px;
    border-radius: 14px;
    background: var(--lc-tile);
    font-size: 15px;
    font-weight: 600;
  }
  @keyframes sheet-in {
    from {
      transform: translate(-50%, 40px);
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .sheet {
      animation: none;
    }
  }
`,
];
