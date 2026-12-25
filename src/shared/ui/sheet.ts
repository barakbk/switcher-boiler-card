/**
 * Keeps Tab inside an open menu (a modal dialog): from the last control Tab goes to the first,
 * and Shift+Tab from the first goes to the last. Call from the window's keydown while a sheet is
 * open; `root` is the card's shadow root.
 */
export function trapTab(ev: KeyboardEvent, root: ShadowRoot | Document): void {
  if (ev.key !== "Tab") return;
  const sheet = root.querySelector<HTMLElement>(".sheet");
  if (!sheet) return;
  const items = [...sheet.querySelectorAll<HTMLElement>("button, input, select, textarea, [tabindex]")].filter(
    (el) => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.getClientRects().length > 0,
  );
  if (items.length === 0) return;
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = root.activeElement as HTMLElement | null;
  const inside = !!active && sheet.contains(active);
  if (ev.shiftKey && (active === first || active === sheet || !inside)) {
    ev.preventDefault();
    last.focus();
  } else if (!ev.shiftKey && (active === last || !inside)) {
    ev.preventDefault();
    first.focus();
  }
}

/** Let go this far down (or a third of a short sheet), or while moving this fast (px per ms): it closes. */
const CLOSE_PX = 110;
const FLICK = 0.5;
/** Movement before a touch counts as a drag, and which way it goes. */
const SLOP_PX = 6;
const SLIDE_MS = 200;

const closers = new WeakMap<Element, () => void>();

/**
 * Drag a sheet down to close it, as phone sheets do. Call it once the sheet is on the page; calling again is fine.
 * It starts anywhere on the sheet when its content is at the top, or on the grabber and title at any
 * time. What moves by itself (dials, sliders, the map) keeps its own drags. A drag never scrolls the
 * page behind. A mouse drags by the grabber and title.
 *
 * Touch listeners that may cancel, not pointer events: once the browser starts scrolling the page
 * it can't be stopped, so the first move decides.
 */
export function dragToClose(sheet: HTMLElement, close: () => void): void {
  const fresh = !closers.has(sheet);
  closers.set(sheet, close);
  if (fresh) listen(sheet);
}

/** A menu that just opened: focus it without moving the page behind, and let it be dragged closed. */
export function startSheet(root: ParentNode, close: () => void): void {
  const sheet = root.querySelector<HTMLElement>(".sheet");
  if (!sheet) return;
  // It may take the place of a menu that was scrolled down.
  sheet.scrollTop = 0;
  sheet.focus({ preventScroll: true });
  dragToClose(sheet, close);
}

/** What's under the finger inside the sheet, up to the sheet itself. */
const within = (ev: Event, sheet: HTMLElement): HTMLElement[] => {
  const path = ev.composedPath();
  return path.slice(0, path.indexOf(sheet)).filter((n): n is HTMLElement => n instanceof Element) as HTMLElement[];
};

function listen(sheet: HTMLElement): void {
  let from: { x: number; y: number } | null = null;
  /** Null until the first real move says whether this is ours. */
  let ours: boolean | null = null;
  let byTop = false;
  let dy = 0;
  let last = { y: 0, t: 0 };
  let speed = 0;

  const begin = (x: number, y: number, t: number, path: HTMLElement[]) => {
    byTop = path.some((n) => n.matches(".grabber, .sheet-head, .vsheet-head"));
    // A dial or the map reads the finger itself (sideways sliders leave up and down to us), and a list scrolled part-way scrolls first.
    const busy = !byTop && path.some((n) => /none|pan-x/.test(getComputedStyle(n).touchAction) || n.scrollTop > 0 || n.matches("input, select, textarea"));
    from = busy ? null : { x, y };
    ours = null;
    dy = speed = 0;
    last = { y, t };
  };

  /** True when the move is the sheet's: the browser must leave it alone. */
  const move = (x: number, y: number, t: number): boolean => {
    if (!from) return false;
    const down = y - from.y;
    const across = Math.abs(x - from.x);
    if (ours === null) {
      const canScroll = sheet.scrollHeight > sheet.clientHeight + 1;
      if (Math.hypot(down, across) < SLOP_PX) return !canScroll || byTop || (down > 0 ? sheet.scrollTop <= 0 : sheet.scrollTop + sheet.clientHeight >= sheet.scrollHeight - 1);
      ours = down > across && (byTop || sheet.scrollTop <= 0);
      if (!ours) {
        // Nothing left to scroll that way: swallow it, or the page behind would move instead.
        const atEnd = sheet.scrollTop + sheet.clientHeight >= sheet.scrollHeight - 1;
        const swallow = !canScroll || byTop || (down < 0 && atEnd);
        if (!swallow) from = null;
        return swallow;
      }
      sheet.style.transition = "none";
      sheet.style.animation = "none";
    }
    if (!ours) return true;
    if (t > last.t) speed = (y - last.y) / (t - last.t);
    last = { y, t };
    dy = Math.max(0, down);
    sheet.style.translate = `0 ${dy}px`;
    return true;
  };

  const end = (t: number, cancelled = false) => {
    const mine = ours === true;
    from = null;
    ours = null;
    if (!mine) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const flick = speed > FLICK && t - last.t < 80;
    const closing = !cancelled && dy > 0 && (flick || dy > Math.min(CLOSE_PX, sheet.offsetHeight / 3));
    sheet.style.transition = still ? "none" : `translate ${SLIDE_MS}ms ease-out`;
    sheet.style.translate = closing ? "0 100%" : "";
    if (!closing) return;
    setTimeout(() => {
      closers.get(sheet)?.();
      // The same element may be used for the next sheet.
      sheet.style.translate = sheet.style.transition = sheet.style.animation = "";
    }, still ? 0 : SLIDE_MS);
  };

  sheet.addEventListener("touchstart", (ev) => {
    if (ev.touches.length > 1) return end(ev.timeStamp, true);
    const f = ev.touches[0]!;
    begin(f.clientX, f.clientY, ev.timeStamp, within(ev, sheet));
  }, { passive: true });
  sheet.addEventListener("touchmove", (ev) => {
    const f = ev.touches[0]!;
    if (ev.touches.length === 1 && move(f.clientX, f.clientY, ev.timeStamp) && ev.cancelable) ev.preventDefault();
  }, { passive: false });
  sheet.addEventListener("touchend", (ev) => end(ev.timeStamp));
  sheet.addEventListener("touchcancel", (ev) => end(ev.timeStamp, true));

  sheet.addEventListener("pointerdown", (ev) => {
    if (ev.pointerType !== "mouse" || ev.button !== 0) return;
    const path = within(ev, sheet);
    if (path.some((n) => n.matches("button"))) return;
    begin(ev.clientX, ev.clientY, ev.timeStamp, path);
    if (!byTop) {
      from = null;
      return;
    }
    const onMove = (e: PointerEvent) => void move(e.clientX, e.clientY, e.timeStamp);
    const onUp = (e: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      end(e.timeStamp, e.type === "pointercancel");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  });
}
