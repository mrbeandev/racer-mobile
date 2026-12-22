// Keyboard option: hidden on phones, shown on computers and once a real key is pressed. node kbtest.mjs [baseUrl]
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:8788"; let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", n, x); if (!c) bad++; };
const b = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", args: ["--no-sandbox"] });
for (const [dev, touch, w, h] of [["phone", true, 844, 390], ["computer", false, 1280, 720]]) for (const mode of ["multi", "solo"]) {
  const p = await (await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch })).newPage(); const t = `${dev} ${mode}`; p.on("pageerror", (e) => ok(t + " no page error", false, e.message));
  // "keyboard" saved from the old version must not leave a phone without controls
  await p.addInitScript((m) => { localStorage.setItem("racer-name", "K"); localStorage.setItem("racer-mode", m); localStorage.setItem("racer-quality", "low"); localStorage.setItem("racer-controller", "keyboard"); }, mode);
  await p.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true })); await p.goto(base + "/"); await p.waitForSelector("#mnNext"); await p.focus("#mnName"); await p.keyboard.press("KeyA"); await p.click("#mnNext"); await p.waitForSelector("#mnCtl");
  const st = () => p.evaluate(() => [[...document.querySelectorAll("#mnCtl [data-c]")].filter((e) => e.offsetParent).map((e) => e.dataset.c).join(), document.querySelector("#mnCtl .on")?.dataset.c].join(" | "));
  const now = await st(); ok(t, now === (touch ? "onscreen,phone | onscreen" : "keyboard,onscreen,phone | keyboard"), now); await p.screenshot({ path: `cap/kb-${dev}-${mode}.png` });
  if (touch && mode === "solo") { await p.click("#mnStart"); ok(t + " race shows touch buttons", await p.waitForFunction(() => document.querySelector('[data-key="gas"]').getBoundingClientRect().width > 0, null, { timeout: 40000 }).then(() => true, () => false)); }
  if (touch && mode === "multi") { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.press("ArrowUp"); const k = await st(); ok(t + " real key press brings it back", k.startsWith("keyboard,"), k); }
  await p.context().close();
}
await b.close(); process.exit(bad ? 1 : 0);
