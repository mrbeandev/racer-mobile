// Map picker (desktop + phone) and a jump seen from the chase camera. node mappick.mjs
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:8788"; let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", n, x); if (!c) bad++; };
const b = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", args: ["--no-sandbox"] });
for (const [name, w, h, touch] of [["pc", 1280, 720, false], ["phone", 844, 390, true]]) {
  const p = await (await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch })).newPage(); p.on("pageerror", (e) => ok(name + " no page error", false, e.message));
  await p.addInitScript(() => { localStorage.setItem("racer-name", "MAP"); localStorage.setItem("racer-mode", "solo"); localStorage.setItem("racer-quality", "medium"); });
  await p.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true })); await p.goto(base + "/"); await p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 60000 }); await p.waitForTimeout(500); await p.screenshot({ path: `cap/mp-${name}-lobby.png` });
  ok(name + " no lighting option", !/lighting/i.test(await p.innerText("body")));
  await p.click("#mnTrack"); await p.waitForTimeout(1200); await p.screenshot({ path: `cap/mp-${name}.png` });
  const r = await p.evaluate(() => { const e = document.querySelector(".mnmaps").getBoundingClientRect(); return { full: e.width === innerWidth && e.height === innerHeight, maps: document.querySelectorAll(".map").length, pics: [...document.querySelectorAll(".map img")].filter((i) => i.complete && !i.naturalWidth).length }; });
  ok(name + " picker is full screen with 10 maps", r.full && r.maps === 10 && !r.pics, JSON.stringify(r));
  await p.click('.map[data-id="blossom-valley"]'); await p.waitForFunction(() => window.__view?.trackId === "blossom-valley" && window.__view.cars.size > 0, null, { timeout: 30000 }).then(() => ok(name + " choosing a map loads it", true), () => ok(name + " choosing a map loads it", false));
  await p.keyboard.press("Escape"); await p.close();
}
const p = await b.newPage({ viewport: { width: 800, height: 450 } }); p.on("pageerror", (e) => ok("no page error", false, e.message));
await p.addInitScript(() => { localStorage.setItem("racer-name", "JUMP"); localStorage.setItem("racer-mode", "solo"); localStorage.setItem("racer-track", "palm-coast"); localStorage.setItem("racer-quality", "medium"); localStorage.setItem("racer-controller", "keyboard"); });
await p.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true })); await p.goto(base + "/"); await p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 60000 });
await p.evaluate(() => { window.__air = 0; window.__inputOverride = () => { const o = { steer: 0, throttle: 1, brake: 0, handbrake: false, nitro: false }; const v = window.__view, g = v?.cars.get("me")?.group; if (!g) return o; window.__air = Math.max(window.__air, window.__now = window.__game().cur?.find((c) => c.id === "me")?.air ?? 0); const pts = v.scene.getObjectByName("world").userData.points; let b = 0, bd = 1e9; pts.forEach(([x, z], i) => { const d = (x - g.position.x) ** 2 + (z - g.position.z) ** 2; if (d < bd) { bd = d; b = i; } }); const t = pts[(b + 7) % pts.length]; let a = Math.atan2(t[0] - g.position.x, t[1] - g.position.z) - g.rotation.y; a = Math.atan2(Math.sin(a), Math.cos(a)); o.steer = Math.max(-1, Math.min(1, -a * 2.5)); if (Math.abs(a) > 0.45) { o.throttle = 0; o.brake = 0.6; } return o; }; });
await p.click("#mnNext"); await p.click("#mnStart"); await p.waitForTimeout(6500); await p.screenshot({ path: "cap/mp-ground.png" });
ok("car takes off from a ramp", await p.waitForFunction(() => window.__now > 0.8, null, { timeout: 70000, polling: "raf" }).then(() => true, () => false)); await p.screenshot({ path: "cap/mp-jump.png" });
await p.waitForTimeout(2500); ok("and lands again", (await p.evaluate(() => window.__now)) < 0.05, `highest ${(await p.evaluate(() => window.__air)).toFixed(1)} m`);
await b.close(); console.log(bad ? `${bad} FAILED` : "ALL PASS");
