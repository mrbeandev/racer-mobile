import { APP_BUILD } from "./appVersion.js";

const CHECK_MS = 5 * 60_000;
let reg: ServiceWorkerRegistration | null = null;
let isIdle: () => boolean = () => false;
let applying = false;
/** The new version is active but the player got busy first: reload at the next quiet moment. */
let due = false;

/**
 * Keeps the game current. sw.js changes with every deploy; the browser then
 * downloads the new files in the background, and once they are complete the
 * page switches over, but only while nobody is racing or waiting in a room.
 */
export function startUpdates(idle: () => boolean): void {
  isIdle = idle;
  if (!("serviceWorker" in navigator)) return;
  const sw = navigator.serviceWorker;
  sw.addEventListener("message", (e: MessageEvent<{ build?: string }>) => {
    // the page itself is often newer than its worker (pages come from the network)
    if (!applying || !e.data?.build) return;
    applying = false;
    due = e.data.build !== APP_BUILD;
    applyUpdate();
  });
  sw.register("/sw.js", { updateViaCache: "none" }).then((r) => {
    reg = r;
    r.addEventListener("updatefound", () => {
      const w = r.installing;
      w?.addEventListener("statechange", () => { if (w.state === "installed") applyUpdate(); });
    });
    applyUpdate();
  }, () => { /* unsupported or blocked: the normal page still works */ });
  setInterval(checkForUpdate, CHECK_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkForUpdate(); });
}

export function checkForUpdate(): void {
  applyUpdate();
  reg?.update().catch(() => { /* offline */ });
}

function applyUpdate(): void {
  if (due && isIdle()) return reload();
  // without a controller this is the first install, there is nothing to replace
  if (applying || !reg?.waiting || !navigator.serviceWorker.controller || !isIdle()) return;
  applying = true;
  reg.waiting.postMessage("activate");
}

function reload(): void {
  const el = document.createElement("div");
  el.textContent = "Updating to the latest version...";
  el.style.cssText =
    "position:fixed;inset:0;z-index:2000;display:flex;align-items:center;justify-content:center;background:#12161c;color:#fff;font:700 22px 'Roboto Condensed',system-ui,sans-serif";
  document.body.appendChild(el);
  location.reload();
}
