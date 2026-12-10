"""批量：FBX ->（Blender 4.2）逐三角面的位置/法线/颜色 + 材质名，存成 npz。
   为什么不用 glTF 导出器：它会把「没接到材质节点上的顶点色」丢掉
   （Quaternius 的动物颜色全在顶点色里，导出来是全白）。"""
import bpy, sys, os, json
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:]
items = json.load(open(argv[0]))
outdir = argv[1]
os.makedirs(outdir, exist_ok=True)
report = []

def lin2srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 1e-8), 1/2.4) - 0.055)

for it in items:
    src, mid = it['src'], it['id']
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=src, use_anim=False,
                             automatic_bone_orientation=False,
                             use_custom_props=False, ignore_leaf_bones=False)
    for o in list(bpy.data.objects):
        if o.type != 'MESH':
            bpy.data.objects.remove(o, do_unlink=True)
    objs = [o for o in bpy.data.objects if o.type == 'MESH']
    bpy.ops.object.select_all(action='SELECT')
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    o = bpy.context.view_layer.objects.active
    me = o.data
    me.calc_loop_triangles()
    # 顶点色：Blender 4.x 里 active_color 才准，名字常见的��'Col' / 'color'
    attr = None
    for a in me.color_attributes:
        if a.name.lower() in ('col', 'color', 'colors'):
            attr = a; break
    if attr is None and len(me.color_attributes):
        attr = me.color_attributes[0]
    has_col = attr is not None and len(getattr(attr, 'data', []) or []) > 0
    tri_idx = np.zeros((len(me.loop_triangles), 3), dtype=np.int64)
    face_idx = np.zeros(len(me.loop_triangles), dtype=np.int64)
    for i, t in enumerate(me.loop_triangles):
        tri_idx[i] = list(t.vertices)
        face_idx[i] = t.polygon_index
    verts = np.array([v.co[:] for v in me.vertices], dtype=np.float64)
    norms = np.array([v.normal[:] for v in me.vertices], dtype=np.float64)
    P = verts[tri_idx].reshape(-1, 3)
    N = norms[tri_idx].reshape(-1, 3)
    mats = []
    if attr is not None:
        cols = np.array([d.color[:] for d in attr.data], dtype=np.float64)
        # loop_triangles.loops 给的是循环索引；这里按面取角点平均
        C = np.zeros((len(me.loop_triangles), 3), dtype=np.float64)
        names = []
        for i, t in enumerate(me.loop_triangles):
            c = cols[list(t.loops)].mean(axis=0)[:3]
            C[i] = c
            names.append('')
    else:
        C = np.zeros((len(me.loop_triangles), 3), dtype=np.float64)
        names = []
        pal = {}
        for m in me.materials:
            pal[m.name] = m.diffuse_color[:3]
        for i, t in enumerate(me.loop_triangles):
            poly = me.polygons[face_idx[i]]
            mn = me.materials[poly.material_index].name if poly.material_index < len(me.materials) else ''
            C[i] = pal.get(mn, (0.8, 0.8, 0.8))
            names.append(mn)
    # Blender 是 Z-up，转成 glTF 的 Y-up： (x, y, z) -> (x, z, -y)
    def yup(a):
        return np.stack([a[:, 0], a[:, 2], -a[:, 1]], axis=1)
    P = yup(P); N = yup(N)
    C = lin2srgb(C)          # 顶点色/材质色都是线性 → 转回 sRGB 才能和色板十六进制比
    np.savez_compressed(os.path.join(outdir, mid + '.npz'),
                        P=P.astype(np.float32), N=N.astype(np.float32),
                        C=C.astype(np.float32),
                        names=np.array(names, dtype=object))
    size = P.reshape(-1, 3).max(axis=0) - P.reshape(-1, 3).min(axis=0)
    report.append({'id': mid, 'size': [round(float(v), 4) for v in size],
                    'tris': len(me.loop_triangles), 'objs': len(objs),
                    'vertexColored': bool(attr is not None),
                    'mats': sorted(set(names))})
    print('%-12s size=%-26s tris=%-6d objs=%d 顶点色=%s 材质=%s'
          % (mid, report[-1]['size'], len(me.loop_triangles), len(objs),
             bool(attr is not None), report[-1]['mats']), flush=True)
json.dump(report, open(os.path.join(outdir, 'blender-report.json'), 'w'), ensure_ascii=False, indent=1)
print('ALLDONE', flush=True)
