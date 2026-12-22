// "Rotate to landscape" guard for touch devices (game page and phone controller).
// Shows a full-screen prompt while the device is in portrait. Its button
// requests fullscreen and locks the orientation to landscape where the browser
// allows it (Android Chrome: yes, inside fullscreen; iOS Safari: no, the
// prompt then simply waits for the user to rotate).

import { isInstalledApp } from "../platform.js";

const CSS = `
#rotGuard{position:fixed;inset:0;z-index:1000;display:none;flex-direction:column;align-items:center;justify-content:center;gap:18px;
  background:#12161c;color:#fff;font-family:'Roboto Condensed','Arial Narrow',system-ui,sans-serif;text-align:center;padding:28px;
  -webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:manipulation}
#rotGuard.on{display:flex}
#rotGuard .ph{width:64px;height:108px;border:5px solid #fff;border-radius:12px;position:relative;animation:rotPh 2.4s ease-in-out infinite}
#rotGuard .ph::after{content:"";position:absolute;bottom:7px;left:50%;width:14px;height:4px;margin-left:-7px;border-radius:2px;background:#fff}
@keyframes rotPh{0%,20%{transform:rotate(0)}50%,80%{transform:rotate(-90deg)}100%{transform:rotate(0)}}
#rotGuard h2{margin:6px 0 0;font-size:26px;text-transform:uppercase;letter-spacing:1px}
#rotGuard p{margin:0;font-size:16px;color:rgba(255,255,255,.72);max-width:320px;line-height:1.4}
#rotGuard button{margin-top:6px;padding:14px 26px;border:0;border-radius:10px;background:#e8862e;color:#fff;
  font:700 18px 'Roboto Condensed','Arial Narrow',system-ui,sans-serif;text-transform:uppercase;letter-spacing:1px}
`;

/** True on phones/tablets (coarse pointer), regardless of window size. */
export function isTouchDevice(): boolean {
  return matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 1;
}

/** Fullscreen + landscape lock; must be called from a user gesture. Never throws. */
export async function goFullscreenLandscape(): Promise<void> {
  try {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
    // the installed app already fills the screen
    if (!document.fullscreenElement && !isInstalledApp) {
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: "hide" });
      else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
    }
  } catch { /* not allowed (iOS) */ }
  try {
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await o.lock?.("landscape");
  } catch { /* lock unsupported outside fullscreen or on this browser */ }
}

/**
 * Install the guard. `active()` decides whether the prompt may show at all
 * (e.g. only on touch devices); it is re-evaluated on every orientation change.
 */
export function installRotateGuard(opts: { title?: string; text?: string; active?: () => boolean } = {}): void {
  if (document.getElementById("rotGuard")) return;
  const st = document.createElement("style");
  st.textContent = CSS;
  document.head.appendChild(st);
  const el = document.createElement("div");
  el.id = "rotGuard";
  el.innerHTML = `<div class="ph"></div><h2>${opts.title ?? "Rotate your device"}</h2>
    <p>${opts.text ?? "This game is played in landscape. Turn your device sideways."}</p>
    ${document.fullscreenEnabled ? `<button type="button">${isInstalledApp ? "Turn the screen" : "Go fullscreen"}</button>` : ""}`;
  el.querySelector("button")?.addEventListener("click", () => void goFullscreenLandscape());
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  document.body.appendChild(el);
  const portrait = matchMedia("(orientation: portrait)");
  const update = () => el.classList.toggle("on", portrait.matches && (opts.active?.() ?? true));
  portrait.addEventListener("change", update);
  window.addEventListener("resize", update);
  update();
}
