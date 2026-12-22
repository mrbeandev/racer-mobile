// Height of the DRAWN car over a lap: it may only leave the road at ramps. node bouncetest.mjs [baseUrl]
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:8788"; let bad = 0;
const b = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", args: ["--no-sandbox"] });
async function run(track) {
  const p = await b.newPage({ viewport: { width: 420, height: 236 } }); p.on("pageerror", (e) => { bad++; console.log("FAIL", track, e.message); });
  await p.addInitScript((t) => { for (const [k, v] of Object.entries({ "racer-name": "B", "racer-mode": "solo", "racer-track": t, "racer-quality": "low", "racer-controller": "keyboard" })) localStorage.setItem(k, v); }, track);
  await p.goto(base + "/"); await p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 60000 });
  await p.evaluate(() => { const R = (window.__R = { off: 0, up: [], far: 0, lift: 0 }); let was = 0; window.__inputOverride = () => { const o = { steer: 0, throttle: 1, brake: 0, handbrake: false, nitro: false }, v = window.__view, c = v?.cars.get("me"), g = c?.group; if (!g || !(window.__game()?.raceMs < 1e6)) return o; const x = g.position.x, z = g.position.z, W = v.scene.getObjectByName("world").userData, pts = W.points;
    const G = window.__game(), sim = G.cur?.find((q) => q.id === "me"), before = G.prev.get("me"), air = sim?.air ?? 0;
    // (up to 5 m back: one slow frame at full speed)
    // take-off is judged where the physics was one step earlier, height where nothing is mid-flight (the picture is drawn between two steps)
    const onRamp = !!before && [0, 1, 2, 3, 4, 5, 6, 7].some((k) => W.scenery.rampAt(before.x - Math.sin(before.heading) * k * 0.7, before.z - Math.cos(before.heading) * k * 0.7) > 0); R.off++;
    if (air === 0 && before?.air === 0 && was === 0) R.lift = Math.max(R.lift, Math.abs(g.position.y - v.terrainHeight(x, z))); if (air > 0 && was === 0) R.up.push([Math.round(before?.x ?? x), Math.round(before?.z ?? z), onRamp, W.scenery.ramps.map((q) => +(Math.hypot(before.x - q.x - q.dx * q.len, before.z - q.z - q.dz * q.len)).toFixed(1)).join('/') + ' m from ramp lips']); was = air;
    let i0 = 0, bd = 1e9; pts.forEach(([a, c], i) => { const d = (a - x) ** 2 + (c - z) ** 2; if (d < bd) { bd = d; i0 = i; } }); const t = pts[(i0 + 7) % pts.length]; let a = Math.atan2(t[0] - x, t[1] - z) - g.rotation.y; a = Math.atan2(Math.sin(a), Math.cos(a)); o.steer = Math.max(-1, Math.min(1, -a * 2.5)); if (Math.abs(a) > 0.45) { o.throttle = 0; o.brake = 0.6; } return o; }; });
  await p.click("#mnNext"); await p.click("#mnStart"); await p.waitForFunction(() => window.__game()?.cur?.find((c) => c.id === "me")?.lap >= 1, null, { timeout: 100000 });
  const r = await p.evaluate(() => ({ ...window.__R, ramps: window.__view.scene.getObjectByName("world").userData.scenery.ramps.length })); const stray = r.up.filter((u) => !u[2]); const ok = !stray.length && r.up.length <= r.ramps && r.lift < 0.1; if (!ok) bad++;
  console.log(ok ? "PASS" : "FAIL", track, `take-offs ${r.up.length} (ramps ${r.ramps}), away from ramps ${stray.length}, car above/below road ${r.lift.toFixed(3)} m`, JSON.stringify(stray.slice(0, 4))); await p.close();
}
const all = ["frostbite", "palm-coast", "red-mesa", "proc-1042", "ember-crater", "sunset-ridge", "neon-nights", "blossom-valley", "proc-2077", "proc-3311"];
for (let i = 0; i < all.length; i += 4) await Promise.all(all.slice(i, i + 4).map(run));
await b.close(); console.log(bad ? `${bad} FAILED` : "ALL PASS"); process.exit(bad ? 1 : 0);
