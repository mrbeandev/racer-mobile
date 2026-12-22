/** What the game is running on. Read once at load: going full screen later also matches display-mode. */
const nav = navigator as Navigator & { standalone?: boolean };
const ua = nav.userAgent;

/** Opened from the home screen, not in a browser tab. */
export const isInstalledApp =
  nav.standalone === true || ["fullscreen", "standalone", "minimal-ui"].some((m) => matchMedia(`(display-mode: ${m})`).matches);

export const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1); // iPads say Macintosh

/** Phones and tablets. Chrome on Android tablets claims to be desktop Linux, only the touch screen gives it away. */
export const isMobile =
  isIos || /Android/.test(ua) || (/Linux/.test(ua) && !/CrOS/.test(ua) && matchMedia("(pointer: coarse)").matches);

/** Phones and tablets play in the installed app only. Plain http (LAN testing) can't install, so it is let through. */
export const mustInstall = isMobile && !isInstalledApp && window.isSecureContext;

/* An invite opened in the browser waits here for the installed app (Android shares storage between the two). */
const INVITE = "racer-invite";
export function keepInvite(code: string): void {
  try { localStorage.setItem(INVITE, JSON.stringify({ code, at: Date.now() })); } catch { /* private mode */ }
}
export function takeInvite(): string {
  try {
    const v = JSON.parse(localStorage.getItem(INVITE) ?? "null") as { code?: string; at?: number } | null;
    localStorage.removeItem(INVITE);
    return v?.code && Date.now() - (v.at ?? 0) < 30 * 60_000 ? v.code : "";
  } catch {
    return "";
  }
}
