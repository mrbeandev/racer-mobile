// Full vs-AI / solo races in the page: drawn jumps, contacts, pause, reset, refresh, finish, race again.
// node racetest.mjs [baseUrl]
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:8788";
const b = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", args: ["--no-sandbox"] });
let bad = 0;
async function run(track, mode, level) {
  const tag = `${track}/${mode}/${level}`; const ok = (n, c, x = "") => { console.log(c ? "PASS" : "FAIL", tag, n, x); if (!c) bad++; };
  const p = await (await b.newContext({ viewport: { width: 420, height: 236 } })).newPage(); p.on("pageerror", (e) => ok("no page error", false, e.message));
  await p.addInitScript(([t, m, l]) => {
    localStorage.setItem("racer-name", "ME"); localStorage.setItem("racer-mode", m); localStorage.setItem("racer-track", t); localStorage.setItem("racer-level", l); localStorage.setItem("racer-bots", "5"); localStorage.setItem("racer-controller", "keyboard");
    window.__jump = []; window.__inside = 0; window.__touch = 0; let last = null, lt = 0;
    const me = () => { const v = window.__view; return v?.cars.get("me")?.group; };
    window.__inputOverride = () => {
      const o = { steer: 0, throttle: 1, brake: 0, handbrake: false, nitro: false, reset: false }; if (window.__park) return { ...o, throttle: 0, handbrake: true };
      const g = me(), W = window.__view?.scene.getObjectByName("world"); if (!g || !W) return o;
      const now = window.__game()?.raceMs ?? 0, x = g.position.x, z = g.position.z;
      if (last) { const d = Math.hypot(x - last[0], z - last[1]), dt = Math.min(0.1, (now - lt) / 1000); if (d > 50 * (dt + 1 / 60) + 0.5) window.__jump.push([+d.toFixed(2), Math.round(dt * 1000)]); window.__speed = d / Math.max(0.005, dt); }
      last = [x, z]; lt = now;
      const h = g.rotation.y; for (const [id, c] of window.__view.cars) if (id !== "me") { const dx = c.group.position.x - x, dz = c.group.position.z - z, f = Math.abs(dx * Math.sin(h) + dz * Math.cos(h)), r = Math.abs(dx * Math.cos(h) - dz * Math.sin(h)); if (f < 4.6 && r < 2) window.__touch++; if (f < 3.8 && r < 1.4) window.__inside++; /* clearly overlapping: corner grazes reach ~0.4 m */ }
      const pts = W.userData.points; let bi = 0, bd = 1e9; pts.forEach(([a, c], i) => { const d = (a - x) ** 2 + (c - z) ** 2; if (d < bd) { bd = d; bi = i; } }); window.__off = Math.sqrt(bd);
      const t = pts[(bi + 7) % pts.length]; let a = Math.atan2(t[0] - x, t[1] - z) - h; a = Math.atan2(Math.sin(a), Math.cos(a));
      o.steer = Math.max(-1, Math.min(1, -a * 2.5)); if (Math.abs(a) > 0.45 && window.__speed > 18) { o.throttle = 0; o.brake = 0.6; } return o;
    };
  }, [track, mode, String(level)]);
  await p.goto(base + "/?quality=low"); await p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 90000 });
  await p.click("#mnNext"); await p.click("#mnStart"); const pos = () => p.evaluate(() => { const g = window.__view.cars.get("me").group.position; return [g.x, g.z]; }); const moved = (a, c) => Math.hypot(a[0] - c[0], a[1] - c[1]);
  await p.waitForTimeout(12000); let a, q;
  await p.keyboard.press("Escape"); await p.waitForTimeout(200); a = await pos(); await p.waitForTimeout(700); q = await pos(); ok("Esc pauses", moved(a, q) < 0.01 && (await p.innerText("body")).includes("Paused"));
  await p.reload(); await p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 90000 }); q = await pos(); ok("refresh keeps the place", moved(a, q) < 3, moved(a, q).toFixed(1));
  await p.click("#hudStay"); await p.waitForTimeout(1500); ok("drives on", moved(q, await pos()) > 3);
  // off the road, then reset with the R key
  await p.evaluate(() => { const o = window.__inputOverride; window.__o = o; window.__inputOverride = () => ({ ...o(), steer: 1 }); }); await p.waitForTimeout(2500);
  await p.evaluate(() => { window.__inputOverride = () => ({ ...window.__o(), reset: true, throttle: 0 }); }); await p.waitForTimeout(400); const off = await p.evaluate(() => window.__off); await p.evaluate(() => { window.__inputOverride = window.__o; window.__jump = []; });
  ok("reset puts the car on the road", off < 3, off.toFixed(1)); await p.waitForTimeout(1500); await p.evaluate(() => { window.__jump = []; });
  await p.waitForSelector("#resAgain", { timeout: 200000 });
  const r = await p.evaluate(() => ({ jumps: window.__jump, touch: window.__touch, inside: window.__inside, text: document.body.innerText.replace(/\s+/g, " ").match(/RACE FINISHED .{0,60}/)?.[0] }));
  ok("no jumps", r.jumps.length === 0, r.jumps.slice(0, 5).join()); ok("cars never inside mine", r.inside === 0, `contact frames ${r.touch}, inside ${r.inside}`); ok("finished", !!r.text, r.text);
  await p.click("#resAgain"); await p.waitForTimeout(6000); ok("race again", (await p.evaluate(() => window.__speed)) > 3);
  await p.context().close();
}
await Promise.all([run("sunset-ridge", "vsai", 2), run("proc-1042", "vsai", 1), run("proc-3311", "vsai", 0), run("proc-2077", "solo", 1)]);
await b.close(); console.log(bad ? `${bad} FAILED` : "ALL PASS"); process.exit(bad ? 1 : 0);
