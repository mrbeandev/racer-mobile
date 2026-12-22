# Exports race cars from the LowPoly_Cars pack to client/public/models/cars/cars.glb.
#   /snap/blender/current/blender -b "downloads/car-pack-1/011.+LowPoly_Cars_01_blend.blend" --python tools/blender/export_pack.py
# Each car: <name>_body + <name>_w0..w3 (FL FR RL RR, one shared wheel mesh with its rim on +X).
# Material names are "paint", "stripe" or a fixed colour "c_rrggbb"; no UVs/normals (client shades flat).
import bpy, bmesh, os
from mathutils import Vector

ROOT = os.path.abspath(".")
OUT = os.path.join(ROOT, "client/public/models/cars/cars.glb")
LENGTH = 4.4  # metres; matches the collision capsule
# name: (object, paint colour, stripe colours, width scale, height scale)  small morph: lower and wider
CARS = {
    "coupe": ("Object564", (205, 106, 67), [(56, 56, 56)], 1.06, .92),
    "racer": ("Object570", (34, 134, 96), [(196, 196, 196)], 1.08, .88),
    "muscle": ("Object568", (35, 131, 129), [(205, 205, 205), (210, 210, 210)], 1.02, .95),
    "gt": ("Object566", (27, 59, 74), [(159, 159, 159)], 1.10, .90),
    "truck": ("Object547", (44, 171, 82), [], 1.0, .94),
}
img = bpy.data.images.load(os.path.join(ROOT, "assets/car-pack-1/textures/color_1024x1024.jpg"))
W, H = img.size
px = list(img.pixels)


def swatch(u, v):
    x, y = min(W - 1, int((u % 1) * W)), min(H - 1, int((v % 1) * H))
    i = (y * W + x) * 4
    return tuple(int(c * 255 + .5) for c in px[i:i + 3])


def near(a, b, d=20):
    return sum((x - y) ** 2 for x, y in zip(a, b)) < d * d


def islands(bm):
    seen, out = set(), []
    for v in bm.verts:
        if v in seen:
            continue
        stack, g = [v], []
        seen.add(v)
        while stack:
            a = stack.pop()
            g.append(a)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b not in seen:
                    seen.add(b)
                    stack.append(b)
        out.append(g)
    return out


def bounds(vs):
    lo = Vector([min(v.co[i] for v in vs) for i in range(3)])
    hi = Vector([max(v.co[i] for v in vs) for i in range(3)])
    return lo, hi


mats = {}


def to_mesh(name, faces, uv, paint, stripes, xf):
    me = bpy.data.meshes.new(name)
    vid, verts, polys, names = {}, [], [], []
    for f in faces:
        c = sum((l[uv].uv for l in f.loops), Vector((0, 0))) / len(f.loops)
        rgb = swatch(*c)
        n = "paint" if near(rgb, paint) else "stripe" if any(near(rgb, s, 8) for s in stripes) else \
            "c_%02x%02x%02x" % tuple(min(255, round(v / 6) * 6) for v in rgb)
        idx = []
        for v in f.verts:
            if v not in vid:
                vid[v] = len(verts)
                verts.append(xf(v.co))
            idx.append(vid[v])
        polys.append(idx)
        names.append(n)
    me.from_pydata(verts, [], polys)
    used = sorted(set(names))
    for n in used:
        mats.setdefault(n, bpy.data.materials.new(n))
        mats[n].name = n
        me.materials.append(mats[n])
    for p, n in zip(me.polygons, names):
        p.material_index = used.index(n)
    me.update()
    return me


made = []
for name, (src, paint, stripes, sx, sz) in CARS.items():
    o = bpy.data.objects[src]
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.transform(o.matrix_world)
    if o.matrix_world.determinant() < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    uv = bm.loops.layers.uv[0]
    lo, hi = bounds(bm.verts)
    k = LENGTH / (hi.y - lo.y)
    mid = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    bmesh.ops.translate(bm, verts=bm.verts, vec=-mid)
    bmesh.ops.scale(bm, verts=bm.verts, vec=(k, k, k))
    isl = [(g, *bounds(g)) for g in islands(bm)]
    # tyres: the biggest square-ish islands standing on the ground at the four corners
    tyres = [(g, a, b) for g, a, b in isl if a.z < .03 and abs((b.z - a.z) - (b.y - a.y)) < .04 and b.z - a.z > .5]
    assert len(tyres) == 4, (name, len(tyres))
    centres = [(a + b) / 2 for _, a, b in tyres]
    r = (tyres[0][2].z - tyres[0][1].z) / 2
    wheel_verts, src_wheel = set(), set()
    for g, a, b in isl:
        c = (a + b) / 2
        for w in centres:
            if abs(c.x - w.x) < .22 and abs(a.y - w.y) < r + .03 and abs(b.y - w.y) < r + .03 \
                    and abs(a.z - w.z) < r + .03 and abs(b.z - w.z) < r + .03:
                wheel_verts.update(g)
                if w.x > 0 and w.y < 0:
                    src_wheel.update(g)
    fr = next(w for w in centres if w.x > 0 and w.y < 0)
    # squash the body toward the axle line so the wheels stay round and on the ground
    body = to_mesh(name + "_body", [f for f in bm.faces if f.verts[0] not in wheel_verts], uv, paint, stripes,
                   lambda p: (p.x * sx, p.y, r + (p.z - r) * (sz if p.z > r else 1)))
    wheel = to_mesh(name + "_wheel", [f for f in bm.faces if f.verts[0] in src_wheel], uv, paint, stripes,
                    lambda p: tuple(p - fr))
    b = bpy.data.objects.new(name + "_body", body)
    bpy.context.scene.collection.objects.link(b)
    made.append(b)
    for i, (x, y) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        c = next(w for w in centres if w.x * x > 0 and w.y * y > 0)
        w = bpy.data.objects.new("%s_w%d" % (name, i), wheel)
        w.location = (c.x * sx, c.y, c.z)
        bpy.context.scene.collection.objects.link(w)
        made.append(w)
    print("CAR|", name, "r %.3f" % r, "body tris", sum(len(p.vertices) - 2 for p in body.polygons),
          "wheel tris", sum(len(p.vertices) - 2 for p in wheel.polygons), "materials", len(body.materials))

bpy.ops.object.select_all(action="DESELECT")
for o in made:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_yup=True,
                          export_normals=False, export_texcoords=False, export_animations=False)
print("CAR| bytes", os.path.getsize(OUT))
