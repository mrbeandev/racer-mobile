declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_BUILD__: string;
declare const __PUBLIC_V__: string;

/** Build version from package.json (set in vite.config.ts at build time). */
export const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
/** Full git commit SHA the client bundle was built from (or "dev"). */
export const APP_COMMIT = typeof __APP_COMMIT__ === "string" ? __APP_COMMIT__ : "dev";
export const APP_COMMIT_SHORT = APP_COMMIT === "dev" ? "dev" : APP_COMMIT.slice(0, 7);

/** Unique per build; the service worker carries the same one. */
export const APP_BUILD = typeof __APP_BUILD__ === "string" ? __APP_BUILD__ : "dev";
/** URL of a file in client/public that changes when those files do. */
export const publicUrl = (p: string): string => (typeof __PUBLIC_V__ === "string" ? `${p}?v=${__PUBLIC_V__}` : p);
