import { test } from "node:test";
import assert from "node:assert/strict";
import { CAR_RADIUS, PROCEDURAL_TRACKS, TRACKS, THEMES, TrackRuntime, getTrack } from "@racer/shared";

for (const { id, name } of [...TRACKS, ...PROCEDURAL_TRACKS])
  test(`${name}: drivable layout, nothing on the road, dry road`, () => {
    const t = new TrackRuntime(getTrack(id));
    const P = t.samples, n = P.length, hw = t.def.halfWidth;
    let len = 0, tight = Infinity, close = Infinity, steep = 0;
    const cum = P.map((p, i) => (i ? (len += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1])) : 0));
    len += Math.hypot(P[0][0] - P[n - 1][0], P[0][1] - P[n - 1][1]);
    for (let i = 0; i < n; i++) {
      const a = P[(i - 3 + n) % n], b = P[i], c = P[(i + 3) % n];
      const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ac = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
      tight = Math.min(tight, (ab * bc * ac) / (4 * area + 1e-9));
      steep = Math.max(steep, Math.abs(t.scenery.ys[(i + 1) % n] - t.scenery.ys[i]) / Math.hypot(P[(i + 1) % n][0] - b[0], P[(i + 1) % n][1] - b[1]));
      for (let j = i + 1; j < n; j++) {
        const along = Math.min(cum[j] - cum[i], len - cum[j] + cum[i]);
        if (along > 70) close = Math.min(close, Math.hypot(P[j][0] - b[0], P[j][1] - b[1]));
      }
    }
    // a car in the middle of the road or on either lane never touches anything
    for (let i = 0; i < n; i++) for (const lane of [-1, 0, 1]) {
      const [x, z] = P[i], [nx, nz] = P[(i + 1) % n], l = Math.hypot(nx - x, nz - z) || 1;
      const cx = x - ((nz - z) / l) * lane * (hw - 1.5), cz = z + ((nx - x) / l) * lane * (hw - 1.5);
      const cell = t.collision.cell;
      for (const o of t.collision.grid.get(`${Math.floor(cx / cell)},${Math.floor(cz / cell)}`) ?? []) {
        let d: number;
        if (o.kind === "circle") d = Math.hypot(o.x - cx, o.z - cz);
        else {
          const ex = o.bx - o.ax, ez = o.bz - o.az, k = Math.max(0, Math.min(1, ((cx - o.ax) * ex + (cz - o.az) * ez) / (ex * ex + ez * ez || 1)));
          d = Math.hypot(cx - o.ax - ex * k, cz - o.az - ez * k);
        }
        assert.ok(d > o.r + CAR_RADIUS, `obstacle on the road at sample ${i}: ${JSON.stringify(o)}`);
      }
    }
    const water = t.def.theme && THEMES[t.def.theme].water;
    if (water !== undefined) assert.ok(t.scenery.trees.every((q) => t.scenery.heightAt(q.x, q.z) > water), "tree in the water");
    if (water !== undefined) assert.ok(Math.min(...t.scenery.ys) > water + 0.5, `road ${Math.min(...t.scenery.ys).toFixed(1)} under water ${water}`);
    const S = t.scenery;
    console.log(name.padEnd(20), `${len.toFixed(0)} m, tightest ${tight.toFixed(0)} m, sections ${close.toFixed(0)} m apart, grade ${(steep * 100).toFixed(0)}%, trees ${S.trees.length} rocks ${S.rocks.length} ramps ${S.ramps.map((r) => r.at.toFixed(0) + "m").join("+")} houses ${S.houses.length} stands ${S.stands.length} boards ${S.boards.length} landmarks ${S.landmarks.length}`);
    assert.ok(tight > hw + 4 && close > hw * 2 + 14 && steep < 0.22, `tight ${tight} close ${close} steep ${steep}`);
  });
