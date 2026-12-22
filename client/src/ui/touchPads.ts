/**
 * Multi-touch buttons that can't drop or stick a press. Every touch event
 * carries the full list of fingers on the screen, so the pressed set is
 * rebuilt from it each time instead of being tracked per button. A finger can
 * slide from one button to the next (left to right, gas to brake), and keeps
 * its button while it strays into a gap. With a `surface`, a touch anywhere on
 * it presses the nearest button: thumbs miss when eyes are on the game screen.
 */
export class TouchPads<K extends string> {
  private fingers = new Map<number, K>();
  private down = new Set<K>();

  constructor(private readonly pads: Record<K, HTMLElement>, private readonly onChange: (down: ReadonlySet<K>) => void, private readonly surface?: HTMLElement) {
    if (surface) this.listen(surface);
    for (const key of Object.keys(pads) as K[]) {
      const el = pads[key];
      if (!surface?.contains(el)) this.listen(el, key);
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.fingers.set(-1, key);
        this.flush();
      });
      el.addEventListener("contextmenu", (e) => e.preventDefault());
    }
    window.addEventListener("mouseup", () => { if (this.fingers.delete(-1)) this.flush(); });
    window.addEventListener("blur", () => this.release());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.release(); });
  }

  private listen(el: HTMLElement, started?: K): void {
    el.style.touchAction = "none";
    // touch events keep going to the element the finger started on
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"] as const)
      el.addEventListener(type, (e) => {
        if (e.cancelable) e.preventDefault(); // no long-press menu, scroll, zoom or fake mouse events
        this.update(e, started);
      }, { passive: false });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  release(): void {
    this.fingers.clear();
    this.flush();
  }

  private update(e: TouchEvent, started?: K): void {
    const live = new Set<number>();
    for (const t of Array.from(e.touches)) live.add(t.identifier);
    for (const id of this.fingers.keys()) if (id >= 0 && !live.has(id)) this.fingers.delete(id);
    if (e.type === "touchstart" || e.type === "touchmove")
      for (const t of Array.from(e.changedTouches)) {
        const key = this.hit(t.clientX, t.clientY) ?? this.fingers.get(t.identifier) ?? started;
        if (key) this.fingers.set(t.identifier, key);
      }
    this.flush();
  }

  /** The button under a point; with a surface, the closest one within reach. */
  private hit(x: number, y: number): K | null {
    let best: K | null = null;
    let bestD = this.surface ? 70 : 6;
    for (const key of Object.keys(this.pads) as K[]) {
      const r = this.pads[key].getBoundingClientRect();
      const d = Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2) - Math.max(r.width, r.height) / 2;
      if (d < bestD) {
        bestD = d;
        best = key;
      }
    }
    return best;
  }

  private flush(): void {
    const now = new Set(this.fingers.values());
    if (now.size === this.down.size && [...now].every((k) => this.down.has(k))) return;
    this.down = now;
    for (const key of Object.keys(this.pads) as K[]) this.pads[key].classList.toggle("held", now.has(key));
    this.onChange(now);
  }
}
