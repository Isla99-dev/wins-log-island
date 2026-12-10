# -*- coding: utf-8 -*-
"""从三个包的原贴图/材质里取样主色，为 PAL 重映射做准备。
输出：每个包 → 每个模型的 (主色 hex, 权重, 材质来源)
"""
import os, sys, json, struct, base64
import numpy as np
from PIL import Image

COMP = {5120: "i1", 5121: "u1", 5122: "i2", 5123: "u2", 5125: "u4", 5126: "f4"}
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}

def load_gltf(path):
    if path.endswith(".glb"):
        data = open(path, "rb").read()
        magic, ver, length = struct.unpack("<III", data[:12])
        off, j, binc = 12, None, None
        while off < length:
            clen, ctype = struct.unpack("<II", data[off:off+8])
            chunk = data[off+8:off+8+clen]
            if ctype == 0x4E4F534A:
                j = json.loads(chunk.decode("utf-8"))
            elif ctype == 0x004E4942:
                binc = chunk
            off += 8 + clen + ((4 - clen % 4) % 4 if clen % 4 else 0)
        return j, binc
    return json.load(open(path, encoding="utf-8")), None

def buffers_of(g, binc, path):
    out = []
    for b in g.get("buffers", []):
        uri = b.get("uri")
        if uri is None:
            out.append(binc)
        elif uri.startswith("data:"):
            out.append(base64.b64decode(uri.split(",", 1)[1]))
        else:
            p = uri.replace("%20", " ")
            fp = os.path.join(os.path.dirname(path), p)
            if not os.path.exists(fp):
                fp = os.path.join(os.path.dirname(path), os.path.basename(p))
            out.append(open(fp, "rb").read())
    return out

def read_accessor(g, bufs, idx):
    acc = g["accessors"][idx]
    n = NCOMP[acc["type"]]
    dtype = COMP[acc["componentType"]]
    if "bufferView" not in acc:
        return np.zeros((acc["count"], n), dtype=dtype)
    bv = g["bufferViews"][acc["bufferView"]]
    buf = bufs[bv["buffer"]]
    base = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = bv.get("byteStride") or (np.dtype(dtype).itemsize * n)
    itemsize = np.dtype(dtype).itemsize
    out = np.zeros((acc["count"], n), dtype=dtype)
    for i in range(acc["count"]):
        o = base + i * stride
        out[i] = np.frombuffer(buf, dtype=dtype, count=n, offset=o)
    return out

def sample_model(path, teximg, texpath):
    g, binc = load_gltf(path)
    bufs = buffers_of(g, binc, path)
    W, H = teximg.size
    px = np.asarray(teximg.convert("RGB"), dtype=float) / 255.0
    acc = {}
    for mi, mesh in enumerate(g.get("meshes", [])):
        for prim in mesh["primitives"]:
            if "TEXCOORD_0" not in prim["attributes"]:
                continue
            uv = read_accessor(g, bufs, prim["attributes"]["TEXCOORD_0"]).astype(float)
            if "indices" in prim:
                idx = read_accessor(g, bufs, prim["indices"]).astype(int).reshape(-1)
            else:
                idx = np.arange(len(uv))
            tri = idx.reshape(-1, 3)
            if len(tri) == 0:
                continue
            uvs = uv[tri]                       # (T,3,2)
            u = uvs[:, :, 0]; v = uvs[:, :, 1]
            area = np.abs((u[:, 1] - u[:, 0]) * (v[:, 2] - v[:, 0]) - (u[:, 2] - u[:, 0]) * (v[:, 1] - v[:, 0])) * 0.5
            cen = uvs.mean(axis=1)              # (T,2)
            px_ = np.clip((cen[:, 0] % 1.0) * (W - 1), 0, W - 1).astype(int)
            py_ = np.clip((1.0 - (cen[:, 1] % 1.0)) * (H - 1), 0, H - 1).astype(int)
            cols = px[py_, px_]
            acc.setdefault(mi, []).append((cols, area))
    out = []
    for mi, lst in acc.items():
        cols = np.concatenate([c for c, a in lst], axis=0)
        areas = np.concatenate([a for c, a in lst], axis=0)
        tot = areas.sum() or 1.0
        q = np.round(cols * 12).astype(int)          # 量化到 12 级
        keys = {}
        for c, a in zip(map(tuple, q), areas):
            keys[c] = keys.get(c, 0.0) + a
        items = sorted(keys.items(), key=lambda kv: -kv[1])[:6]
        out.append({
            "mesh": mi,
            "top": [{"rgb": [round(k[0]/12, 3), round(k[1]/12, 3), round(k[2]/12, 3)],
                     "hex": "#%02X%02X%02X" % tuple(int(round(v*255/12*12)) for v in k),
                     "w": round(vv/tot, 3)} for k, vv in items],
        })
    return out

