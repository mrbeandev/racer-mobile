// Pictures of every map. node mapshots.mjs thumbs|look [id,id] [quality]
// thumbs: aerial view of the best part -> client/public/maps/<id>.webp. look: driver's views -> cap/v-<id>-<n>.png
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
const [what = "look", only = "", quality = "high"] = process.argv.slice(2);
const ids = only ? only.split(",") : ["sunset-ridge", "palm-coast", "red-mesa", "frostbite", "neon-nights", "ember-crater", "blossom-valley", "proc-1042", "proc-2077", "proc-3311"];
const b = await chromium.launch({ executablePath: "/opt/google/chrome/chrome", args: ["--no-sandbox"] });
mkdirSync("../client/public/maps", { recursive: true });
for (const id of ids) {
  const p = await (await b.newContext({ viewport: what === "thumbs" ? { width: 640, height: 400 } : { width: 960, height: 540 } })).newPage();
  p.on("pageerror", (e) => console.log(id, "pageerror", e.message)); p.on("console", (m) => /terrain:|built in|rror/.test(m.text()) && console.log(id, m.text()));
  await p.addInitScript((id) => { localStorage.setItem("racer-track", id); localStorage.setItem("racer-name", "SHOT"); }, id);
  await p.goto("http://localhost:8788/?quality=" + quality); await p.waitForFunction(() => window.__view?.cars.size > 0, null, { timeout: 90000 });
  const n = await p.evaluate((thumbs) => {
    document.querySelector(".mn").style.display = "none"; const v = window.__view; v.adaptive.paused = true;
    const W = v.scene.getObjectByName("world").userData, S = W.scenery, P = W.points, N = P.length, h = S.heightAt; v.camera.clearViewOffset();
    const spots = [], dir = (i) => { const a = P[((i % N) + N) % N], c = P[(((i + 2) % N) + N) % N], l = Math.hypot(c[0] - a[0], c[1] - a[1]); return [a[0], a[1], (c[0] - a[0]) / l, (c[1] - a[1]) / l]; };
    const near = (x, z) => P.reduce((b, p, i) => ((p[0] - x) ** 2 + (p[1] - z) ** 2 < (P[b][0] - x) ** 2 + (P[b][1] - z) ** 2 ? i : b), 0);
    if (thumbs) {
      const br = S.bridges[0], f = S.landmarks.find((l) => l.kind === "ferris" || l.kind === "pagoda" || l.kind === "windmill"), r = S.ramps[0];
      const i = br ? Math.round((br.from + br.to) / 2) : f ? near(f.x, f.z) : near(r.x, r.z);
      const [x, z, dx, dz] = dir(i); const s = window.__side ?? 1;
      if (S.buildings?.length) { const [cx, cz, ux, uz] = dir(near(r.x, r.z)); spots.push({ at: [cx - ux * 78, h(cx, cz) + 46, cz - uz * 78], to: [cx + ux * 25, h(cx, cz), cz + uz * 25], fov: 52 }); } // above the street: towers block a side view
      else spots.push({ at: [x + dz * 80 * s - dx * 62, h(x, z) + 58, z - dx * 80 * s - dz * 62], to: [x + dx * 14, h(x, z), z + dz * 14], fov: 46 });
    } else {
      const drive = (i, back = 7) => { const [x, z, dx, dz] = dir(i); return { at: [x - dx * back, S.groundAt(x, z) + 2.6, z - dz * back], to: [x + dx * 12, S.groundAt(x, z) + 1.2, z + dz * 12], fov: 58, car: [x, z, Math.atan2(dx, dz)] }; };
      spots.push(drive(N - 10)); const br = S.bridges[0]; if (br) spots.push(drive(br.from - 4)); const r = S.ramps[0]; if (r) spots.push(drive(near(r.x, r.z) - 6)); if (S.houses[2]) spots.push(drive(near(S.houses[2].x, S.houses[2].z) - 14));
      const [x, z, dx, dz] = dir(br ? Math.round((br.from + br.to) / 2) : near(r.x, r.z)); spots.push({ at: [x + dz * 80 - dx * 62, h(x, z) + 58, z - dx * 80 - dz * 62], to: [x + dx * 14, h(x, z), z + dz * 14], fov: 46 });
    }
    window.__n = 0; v.showroom = () => { const s = spots[window.__n]; v.camera.fov = s.fov; v.camera.position.set(...s.at); v.camera.lookAt(...s.to); v.camera.updateProjectionMatrix(); v.cameraOverride = true; const c = s.car ?? [s.to[0], s.to[2], 0]; v.update([{ id: "shot", x: c[0], z: c[1], heading: c[2], speed: 0, lateral: 0, air: 0, lap: 0, pos: 1 }], "shot", 0.016); };
    return spots.length;
  }, what === "thumbs");
  for (let k = 0; k < n; k++) {
    await p.evaluate((k) => { window.__n = k; }, k); await p.waitForTimeout(1500);
    if (what !== "thumbs") { await p.screenshot({ path: `cap/v-${id}-${k}.png` }); continue; }
    const png = (await p.screenshot()).toString("base64");
    const webp = await p.evaluate(async (d) => { const i = new Image(); i.src = "data:image/png;base64," + d; await i.decode(); const c = document.createElement("canvas"); c.width = 640; c.height = 400; c.getContext("2d").drawImage(i, 0, 0); return c.toDataURL("image/webp", 0.82).split(",")[1]; }, png);
    writeFileSync(`../client/public/maps/${id}.webp`, Buffer.from(webp, "base64"));
  }
  console.log(id, n, "views,", await p.evaluate(() => { const i = window.__view.renderer.info.render; return `${i.calls} calls ${Math.round(i.triangles / 1000)}k tris`; })); await p.context().close();
}
await b.close();
