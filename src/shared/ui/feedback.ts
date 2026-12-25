import { html, type ReactiveController, type ReactiveControllerHost, type TemplateResult } from "lit";

/** Home Assistant's message from a failed call, or `fallback` when it gave none. */
export function errorText(err: unknown, fallback = ""): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object" && err && "message" in err) {
    const m = String((err as { message: unknown }).message ?? "");
    if (m) return m;
  }
  return fallback;
}

/** "Couldn't reach the boiler: <Home Assistant's message>", or just the first part. */
export const failed = (what: string, err: unknown): string => {
  const why = errorText(err);
  return why ? `${what}: ${why}` : what;
};

/** Home Assistant's own event for vibration in its phone apps; browsers ignore it. */
export function haptic(kind: "selection" | "light" | "heavy" | "success" | "failure"): void {
  window.dispatchEvent(new CustomEvent("haptic", { detail: kind }));
}

export const TOAST_MS = 4000;

/**
 * The short message at the bottom of the screen. One per card; it sits above any open menu and
 * the phone's home bar. The live region is always there, so screen readers hear each message.
 */
export class ToastController implements ReactiveController {
  text: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private host: ReactiveControllerHost,
    private ms = TOAST_MS,
  ) {
    host.addController(this);
  }

  hostDisconnected(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.text = null;
  }

  show(text: string): void {
    this.text = text;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.text = null;
      this.timer = null;
      this.host.requestUpdate();
    }, this.ms);
    this.host.requestUpdate();
  }

  render(): TemplateResult {
    return html`<div class=${this.text ? "toast" : "toast-idle"} role="status">${this.text ?? ""}</div>`;
  }
}
