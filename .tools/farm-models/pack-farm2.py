# -*- coding: utf-8 -*-
"""农场模型打包（和屋里家具同一套流程）：
   Blender 导出 npz（逐三角面位置/法线/颜色/材质名）
   -> 颜色映射到 js/scene/art-spec.js 的色板
   -> 缩放 -> 原点到底部中心 -> 合并重复顶点 -> 坐标/法线 int16 量化
   -> 单网格 GLB -> base64 -> js/scene/farm-models.js
"""
import sys, os, json, base64
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import conv2 as CV

NL = chr(10)
NPZDIR, OUTJS, OUTSIZES = sys.argv[1], sys.argv[2], sys.argv[3]
SCALES = json.load(open(sys.argv[4], encoding='utf-8')) if len(sys.argv) > 4 else {}

# Quaternius 的材质名 -> 色板键（比「找最近的颜色」准得多，也好读）
MAT2PAL = {
    'Green': 'leafMid', 'Yellow': 'wheat',
    'DarkRed': 'roofBrick', 'LightRed': 'roofClay', 'RoofBlack': 'base',
    'White': 'wallWhite', 'Brown': 'woodDark',
    'Grey': 'stone', 'DarkGrey': 'metal',
}
def read_palette():
    """色板直接从源码里解析（不手抄）：
       js/scene/art-spec.js 的 PAL + js/scene/island3d.js 的 PAL 和 SEASONS.toon"""
    import re
    out = {}
    def grab(text, name):
        m = re.search(r'(?:var|const)\s+' + name + r'\s*=\s*\{', text)
        if not m: return {}
        i = m.end() - 1
        depth = 0
        for j in range(i, len(text)):
            if text[j] == '{': depth += 1
            elif text[j] == '}':
                depth -= 1
                if depth == 0:
                    body = text[i:j+1]
                    break
        else:
            return {}
        d = {}
        for k, v in re.findall(r'([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(0[xX][0-9a-fA-F]+)', body):
            d[k] = int(v, 16)
        return d
    a = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'js', 'scene', 'art-spec.js'), encoding='utf-8').read()
    b = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'js', 'scene', 'island3d.js'), encoding='utf-8').read()
    out.update(grab(a, 'PAL'))
    out.update(grab(b, 'PAL'))
    # SEASONS.toon 是嵌套的，单独抓
    m = re.search(r'(?:var|const)\s+SEASONS\s*=\s*\{\s*toon\s*:\s*\{', b)
    if m:
        i = b.index('{', m.end() - 1)
        depth = 0
        for j in range(i, len(b)):
            if b[j] == '{': depth += 1
            elif b[j] == '}':
                depth -= 1
                if depth == 0:
                    body = b[i:j+1]; break
        for k, v in re.findall(r'([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(0[xX][0-9a-fA-F]+)', body):
            out[k] = int(v, 16)
    return out
PAL_HEX = read_palette()
PAL_RGB = {k: ((v >> 16) & 255, (v >> 8) & 255, v & 255) for k, v in PAL_HEX.items()}
PAL_KEYS = list(PAL_RGB.keys())
PAL_ARR = np.array([PAL_RGB[k] for k in PAL_KEYS], dtype=np.float64)

def nearest_pal(rgb):
    r, g, b = float(rgb[0]), float(rgb[1]), float(rgb[2])
    d = 2 * (PAL_ARR[:, 0] - r) ** 2 + 4 * (PAL_ARR[:, 1] - g) ** 2 + 3 * (PAL_ARR[:, 2] - b) ** 2
    j = int(np.argmin(d))
    return PAL_KEYS[j], PAL_ARR[j]

items = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'farm-items.json'), encoding='utf-8'))
out, report, sizes = {}, [], {}
for it in items:
    mid = it['id']
    f = os.path.join(NPZDIR, mid + '.npz')
    if not os.path.exists(f):
        print('MISSING', f); continue
    z = np.load(f, allow_pickle=True)
    # conv2 的 drop_degenerate / write_glb 期望的形状：每个三角形的 3 个顶点一组
    P = z['P'].astype(np.float64).reshape(-1, 3, 3)
    N = z['N'].astype(np.float64).reshape(-1, 3, 3)
    C = z['C'].astype(np.float64)          # 已经是 sRGB
    names = z['names']
    ntri = len(C)
    RGB = np.zeros((ntri, 3), dtype=np.float64)
    keys = []
    for i in range(ntri):
        nm = str(names[i])
        if nm and nm in MAT2PAL:
            k = MAT2PAL[nm]
            keys.append(k)
            RGB[i] = np.array(PAL_RGB[k], dtype=np.float64) / 255.0
        else:
            k, rgb = nearest_pal(C[i] * 255.0)   # 色板是 0~255，颜色是 0~1
            keys.append(k)
            RGB[i] = rgb / 255.0
    keys = np.array(keys, dtype=object)
    used = sorted(set(str(k) for k in keys))

    P = P * float(SCALES.get(mid, {}).get('scale', 1.0))
    lo = P.reshape(-1, 3).min(axis=0); hi = P.reshape(-1, 3).max(axis=0)
    ctr = np.array([(lo[0] + hi[0]) / 2.0, lo[1], (lo[2] + hi[2]) / 2.0])
    P = P - ctr
    size = hi - lo
    P, N, RGB, keys, ndrop = CV.drop_degenerate(P, N, RGB, keys)
    glb = CV.write_glb(mid, P, N, RGB)
    out.setdefault(it.get('group', 'farm'), {})[mid] = base64.b64encode(glb).decode('ascii')
    sizes[mid] = {'size': [round(float(v), 3) for v in size], 'tris': int(len(P)),
                  'bytes': len(glb), 'colors': used, 'dropped': ndrop,
                  'scale': float(SCALES.get(mid, {}).get('scale', 1.0))}
    report.append(sizes[mid])
    print('%-12s %6.3f x %6.3f x %6.3f  tris=%-6d glb=%7dB  %s'
          % (mid, size[0], size[1], size[2], len(P), len(glb), ','.join(used)))

head = ['/* 农场模型（Quaternius CC0）· base64 GLB，原点在底部中心',
        ' * 来源与许可见 models/CREDITS、models/LICENSE-quaternius.txt',
        ' * 由开发期脚本生成（FBX -> 逐三角面取色 -> 映射 art-spec 色板 -> 缩放',
        ' *   -> 原点到底部中心 -> 合并重复顶点 -> 坐标/法线 int16 量化 -> 单网格 GLB -> base64），不要手改。 */',
        'var FARM_MODELS = {']
GROUPS = {'farm': ('FARM_MODELS', 'farm-models.js', '农场模型（Quaternius CC0）'),
           'animals': ('FARM_ANIMALS', 'farm-animals.js', '农场动物（Quaternius FarmAnimals v1.1）')}
for grp, (key, fname, title) in GROUPS.items():
    items2 = list(out.get(grp, {}).items())
    if not items2: continue
    lines = ['/* ' + title + ' · base64 GLB，原点在底部中心',
           ' * 来源与许可见 models/CREDITS、models/LICENSE-quaternius.txt',
           ' * 由开发期脚本生成（FBX -> 逐三角面取色 -> 映射 art-spec 色板 -> 缩放',
           ' *   -> 原点到底部中心 -> 合并重复顶点 -> 坐标/法线 int16 量化 -> 单网格 GLB -> base64），不要手改。 */',
            'var ' + key + ' = {']
    for i, (k, v) in enumerate(items2):
        lines.append('  "%s": "%s"%s' % (k, v, ',' if i < len(items2) - 1 else ''))
    lines.append('};')
    path = OUTJS if grp == 'farm' else OUTJS.replace('farm-models.js', fname)
    open(path, 'w', encoding='utf-8').write(NL.join(lines) + NL)
    print('wrote %s (%.1f KB)' % (path, os.path.getsize(path) / 1024.0))
open(OUTSIZES, 'w', encoding='utf-8').write(
    '/* 农场模型尺寸表（转换脚本生成）：名字 -> 缩放后 宽x高x深(米) / 三角面 / 用到的色板色 */\n'
    'var FARM_SIZES = ' + json.dumps(sizes, ensure_ascii=False, indent=1) + ';' + NL)
print('wrote %s (%.1f KB) 和尺寸表' % (OUTJS, os.path.getsize(OUTJS) / 1024.0))
