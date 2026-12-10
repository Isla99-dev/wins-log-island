# -*- coding: utf-8 -*-
"""家具模型转换器 v2：解析 → 逐三角形取色 → 映射 art-spec 室内色板 → 缩放 → 原点到底部中心 → 单网格 GLB"""
import os, sys, json, base64, struct, re
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gltflib import load_gltf, buffers_of, read_accessor

ROOT = '/workspace/repo/ref-room/x'
OUTJS = sys.argv[1] if len(sys.argv) > 1 else '/workspace/repo/js/scene'
NL = chr(10)

PAL = {
 'grassBright':0xA8C860,'grass':0x7EAB50,'grassShade':0x6E9E62,'grassDry':0xBDB866,
 'path':0xD9C29A,'path2':0xCDB48A,'path3':0xE3D3B0,'path4':0xC9B08E,'pathSeam':0x8E7A5E,
 'soilTop':0xA4704C,'soil':0x8B5A3C,'soilFurrow':0x6B4330,
 'wheat':0xE8C15A,'wheat2':0xD4A43A,'cotton':0xFFFFFF,
 'woodLight':0xC98E5A,'woodDark':0x8A5A3A,'fence':0xFFF8EC,
 'roofBrick':0xC0573E,'roofClay':0xD27A4A,'roofSlate':0x5E7A9A,'roofMoss':0x6F8F5A,'roofChoco':0x7A4E3A,
 'wallCream':0xF3E6C8,'wallButter':0xF2D98A,'wallBlue':0xBFD7E6,'wallMint':0xCDE6C8,'wallPink':0xF2C7BE,'wallWhite':0xFAF6EE,
 'doorRed':0xC8463A,'doorTeal':0x3E8C8A,'doorMustard':0xE0A93A,'doorBlue':0x4A6FA5,
 'glassDay':0x9CC3D6,'glassNight':0xFFD98A,
 'leafTop':0xB5D35C,'leafMid':0x7FB04C,'leafBot':0x4E8A5A,'bark':0x8A5A3A,
 'fruitRed':0xE04A3A,'fruitOrange':0xF29A2E,
 'flowerWhite':0xFFFFFF,'flowerYellow':0xFFD84A,'flowerCoral':0xFF7A7A,'flowerBlue':0x7AA7FF,'flowerPink':0xE89BD0,
 'waterNear':0x7FD6D0,'waterFar':0x2F7FB8,'foam':0xFFFFFF,'sandDry':0xEED9B0,'sandWet':0xD4BC90,
}
PAL_RGB = {k: ((v >> 16) & 255, (v >> 8) & 255, v & 255) for k, v in PAL.items()}
PAL_KEYS = list(PAL_RGB.keys())
PAL_ARR = np.array([PAL_RGB[k] for k in PAL_KEYS], dtype=np.float64)

def nearest_pal(rgb):
    r, g, b = float(rgb[0]), float(rgb[1]), float(rgb[2])
    d = 2 * (PAL_ARR[:, 0] - r) ** 2 + 4 * (PAL_ARR[:, 1] - g) ** 2 + 3 * (PAL_ARR[:, 2] - b) ** 2
    j = int(np.argmin(d))
    return PAL_KEYS[j], PAL_ARR[j]

def node_matrix(node):
    if 'matrix' in node:
        return np.array(node['matrix'], dtype=float).reshape(4, 4).T
    t = node.get('translation', [0, 0, 0]); r = node.get('rotation', [0, 0, 0, 1]); s = node.get('scale', [1, 1, 1])
    x, y, z, w = r
    R = np.array([[1 - 2*(y*y+z*z), 2*(x*y - z*w), 2*(x*z + y*w)],
                  [2*(x*y + z*w), 1 - 2*(x*x+z*z), 2*(y*z - x*w)],
                  [2*(x*z - y*w), 2*(y*z + x*w), 1 - 2*(x*x+y*y)]], dtype=float)
    M = np.eye(4); M[:3, :3] = R @ np.diag(s); M[:3, 3] = t
    return M

def read_model(path, tex=None):
    g, binc = load_gltf(path)
    bufs = buffers_of(g, binc, path)
    nodes = g.get('nodes', [])
    scene = g.get('scene', 0)
    roots = g['scenes'][scene].get('nodes', []) if g.get('scenes') else []
    tri_pos, tri_nrm, tri_col = [], [], []
    mats = g.get('materials', [])
    px = None; W = H = 0
    if tex is not None:
        px = np.asarray(tex.convert('RGB'), dtype=np.float64) / 255.0
        W, H = tex.size
    stack = [(i, np.eye(4)) for i in roots]
    while stack:
        ni, parent = stack.pop()
        node = nodes[ni]
        world = parent @ node_matrix(node)
        if 'mesh' in node:
            mesh = g['meshes'][node['mesh']]
            for prim in mesh['primitives']:
                pos = read_accessor(g, bufs, prim['attributes']['POSITION']).astype(np.float64)
                nrm = read_accessor(g, bufs, prim['attributes']['NORMAL']).astype(np.float64) if 'NORMAL' in prim['attributes'] else None
                if 'indices' in prim:
                    idx = read_accessor(g, bufs, prim['indices']).astype(np.int64).reshape(-1)
                else:
                    idx = np.arange(len(pos))
                tri = idx.reshape(-1, 3)
                if len(tri) == 0:
                    continue
                if px is not None and 'TEXCOORD_0' in prim['attributes']:
                    uv = read_accessor(g, bufs, prim['attributes']['TEXCOORD_0']).astype(np.float64)
                    cen = uv[tri].mean(axis=1)
                    xi = np.clip((cen[:, 0] % 1.0) * (W - 1), 0, W - 1).astype(int)
                    yi = np.clip((cen[:, 1] % 1.0) * (H - 1), 0, H - 1).astype(int)   # glTF: v=0 是顶行
                    cols = px[yi, xi]
                elif 'COLOR_0' in prim['attributes']:
                    # 顶点色（Quaternius / Blender 导出的模型都是顶点着色的）
                    acc = g['accessors'][prim['attributes']['COLOR_0']]
                    vc = read_accessor(g, bufs, prim['attributes']['COLOR_0']).astype(np.float64)
                    # read_accessor 不做归一化，这里自己来
                    if acc.get('normalized'):
                        comp = acc.get('componentType', 5126)
                        vc = vc / (255.0 if comp == 5121 else (32767.0 if comp == 5123 else 65535.0))
                    if vc.shape[1] == 3:
                        vc = np.concatenate([vc, np.ones((len(vc), 1))], axis=1)
                    # glTF 的顶点色是**线性**的，色板是 sRGB 的十六进制 → 先转回 sRGB 再比色
                    lin = np.clip(vc[tri].mean(axis=1)[:, :3], 0.0, 1.0)
                    cols = np.where(lin <= 0.0031308, lin * 12.92,
                                   1.055 * np.power(np.maximum(lin, 1e-8), 1 / 2.4) - 0.055)
                else:
                    mi = prim.get('material', 0)
                    f = (mats[mi].get('pbrMetallicRoughness', {}).get('baseColorFactor', [1, 1, 1, 1])
                         if mi < len(mats) else [1, 1, 1, 1])
                    cols = np.tile(np.array([[f[0], f[1], f[2]]], dtype=np.float64), (len(tri), 1))
                p3 = pos[tri] @ world[:3, :3].T + world[:3, 3]
                tri_pos.append(p3)
                if nrm is not None:
                    tri_nrm.append(nrm[tri] @ world[:3, :3].T)
                else:
                    tri_nrm.append(None)
                tri_col.append(cols)
        for c in node.get('children', []):
            stack.append((c, world))
    if not tri_pos:
        return None
    P = np.concatenate(tri_pos, axis=0)
    C = np.concatenate(tri_col, axis=0)
    if all(n is not None for n in tri_nrm):
        N = np.concatenate(tri_nrm, axis=0)
    else:
        N = flat_normals(P)
    return P, N, C

def flat_normals(P):
    a = P[:, 1] - P[:, 0]; b = P[:, 2] - P[:, 0]
    n = np.cross(a, b)
    ln = np.linalg.norm(n, axis=1, keepdims=True); ln[ln == 0] = 1
    return n / ln

def map_colors(C):
    out = np.zeros((len(C), 3), dtype=np.float64)
    keys = []
    for i in range(len(C)):
        k, rgb = nearest_pal(C[i] * 255.0)
        out[i] = rgb / 255.0
        keys.append(k)
    return out, np.array(keys, dtype=object)


def drop_degenerate(P, N, RGB, keys):
    """去掉零面积三角形。
       three.js 的 EdgesGeometry 要按「相邻两个面的法线夹角」挑棱，
       面法线是 cross(边1,边2) 再 normalize —— 退化三角形叉积为零，
       normalize 直接出 NaN，轮廓线顶点就跟着带 NaN，模型在屏幕上缺一块。
       所以在转换期就把这类三角形剔掉（它们本来就看不见）。"""
    a, b, c = P[:, 0], P[:, 1], P[:, 2]
    cr = np.cross(b - a, c - a)
    m = np.linalg.norm(cr, axis=1)
    if len(m) == 0:
        return P, N, RGB, keys, 0
    thr = max(float(m.max()) * 1e-6, 1e-14)
    keep = m > thr
    if bool(keep.all()):
        return P, N, RGB, keys, 0
    n = int((~keep).sum())
    return P[keep], N[keep], RGB[keep], keys[keep], n

def write_glb(name, P, N, RGB):
    """写单网格 GLB（int16 量化版）。

       先把完全相同的顶点（位置 + 法线 + 颜色 都一样）合并 —— 视觉一点不变，但顶点数少很多；
       再用 KHR_mesh_quantization 把坐标和法线量化成 int16：
         · POSITION = SHORT（不归一化，规范允许），值域 ±32767；真实的缩放和偏移放在节点 TRS 上
           （节点 translation = 中心，scale = 半径/32767 → 世界坐标 = 中心 + 半径 × 量化值）
         · NORMAL   = SHORT(normalized)，[-1,1]
         · COLOR_0  = UNSIGNED_BYTE(normalized)，不变
         · 索引     = UNSIGNED_SHORT（顶点数 ≤ 65535 时）

       精度：坐标 = 半径 × 2/65534（毫米级，看不出来），法线 = 2/32767。
    """
    V = P.reshape(-1, 3)
    Nn = N.reshape(-1, 3)
    C = np.repeat(np.clip(RGB.reshape(-1, 3), 0, 1), 3, axis=0)   # 颜色是每三角形一个，先摊到每个顶点

    # ---- 合并完全相同的顶点 ----
    key = np.concatenate([np.round(V, 6), np.round(Nn, 5), np.round(C, 5)], axis=1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = np.asarray(inv).reshape(-1)
    order = np.argsort(first)
    remap = np.empty(len(first), dtype=np.int64)
    remap[order] = np.arange(len(first))
    tri = remap[inv].reshape(-1, 3)
    VW = V[first[order]]
    NW = Nn[first[order]]
    CW = C[first[order]]

    # ---- 量化：坐标归一到 [-1,1]，中心/半径交给节点的 TRS ----
    center = (VW.min(axis=0) + VW.max(axis=0)) / 2.0
    radius = float(np.abs(VW - center).max())
    if not (radius > 1e-9):
        radius = 1.0
    qi = np.round(np.clip((VW - center) / radius, -1.0, 1.0) * 32767.0).astype(np.int16)
    ni = np.round(np.clip(NW, -1.0, 1.0) * 32767.0).astype(np.int16)
    cols = (np.clip(CW, 0, 1) * 255.0).astype(np.uint8)
    nvert = len(VW)

    if nvert <= 65535:
        ib = tri.astype(np.uint16).tobytes()
        icomp = 5123
    else:
        ib = tri.astype(np.uint32).tobytes()
        icomp = 5125

    pb = qi.tobytes()
    nb = ni.tobytes()
    cb = np.concatenate([cols, np.full((len(cols), 1), 255, dtype=np.uint8)], axis=1).tobytes()

    def pad4(b):
        return b + bytes([0]) * ((4 - len(b) % 4) % 4)

    views = []
    bin_ = b''
    off = 0
    for b in (pb, nb, cb, ib):
        views.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(b)})
        bb = pad4(b)
        bin_ += bb
        off += len(bb)

    js = {
      'asset': {'version': '2.0', 'generator': 'wins-log-furniture-converter'},
      'extensionsUsed': ['KHR_mesh_quantization'],
      'scene': 0, 'scenes': [{'nodes': [0]}],
      'nodes': [{'mesh': 0, 'name': name,
                'translation': [float(v) for v in center],
                'scale': [radius / 32767.0, radius / 32767.0, radius / 32767.0]}],
      'meshes': [{'name': name, 'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'COLOR_0': 2},
          'indices': 3, 'material': 0, 'mode': 4}]}],
      'materials': [{'name': 'furn', 'doubleSided': True,
          'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0.0, 'roughnessFactor': 0.9}}],
      'buffers': [{'byteLength': len(bin_)}],
      'bufferViews': views,
      'accessors': [
        {'bufferView': 0, 'componentType': 5122, 'count': nvert, 'type': 'VEC3',   # 不归一化：值就是局部坐标（× 1/32767 由节点 scale 还原）
         'min': [int(v) for v in qi.min(axis=0)], 'max': [int(v) for v in qi.max(axis=0)]},
        {'bufferView': 1, 'componentType': 5122, 'normalized': True, 'count': nvert, 'type': 'VEC3'},
        {'bufferView': 2, 'componentType': 5121, 'count': len(cols), 'type': 'VEC4', 'normalized': True},
        {'bufferView': 3, 'componentType': icomp, 'count': int(tri.size), 'type': 'SCALAR'},
      ],
    }
    jsb = json.dumps(js, ensure_ascii=False).encode('utf-8')
    jsb = jsb + b' ' * ((4 - len(jsb) % 4) % 4)
    binp = pad4(bin_)
    total = 12 + 8 + len(jsb) + 8 + len(binp)
    return (b'glTF' + struct.pack('<II', 2, total) + struct.pack('<I', len(jsb)) + b'JSON' + jsb
            + struct.pack('<I', len(binp)) + b'BIN' + bytes([0]) + binp)
