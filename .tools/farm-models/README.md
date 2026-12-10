# 农场模型转换脚本（开发期用，跑一次就产出仓库里的三个文件）

> **产物不要手改**：
> `js/scene/farm-models.js`（建筑 + 围栏 + 麦子）、
> `js/scene/farm-animals.js`（动物，单独一份，开关关着时不下载）、
> `js/scene/farm-sizes.js`（尺寸表）。
> 三个文件的头一行都写着「脚本生成，不要手改」。

## 为什么不用 glTF 导出器

Quaternius 的动物颜色**全在顶点色里**（没接到材质节点上），
Blender 的 glTF 导出器会把这些顶点色丢掉，导出来是一片白。
所以这里用 Blender 的 Python API 自己导：**逐三角面的位置 / 法线 / 颜色 / 材质名**。

## 三个文件

| 文件 | 干什么 |
|---|---|
| `fbx2npz.py` | FBX → npz（Blender 4.2，`use_anim=False`，动画不导） |
| `conv2.py` | 转换器本体：剔零面积三角形、合并重复顶点、坐标/法线 int16 量化、写单网格 GLB |
| `gltflib.py` | 读 glTF/GLB 的小工具（conv2 用） |
| `pack-farm2.py` | npz → 逐三角面取色 → 映射 art-spec 色板 → 缩放 → 原点到底部中心 → base64 → 写 `js/scene/farm-*.js` |
| `farm-items.json` | 哪件模型、对应哪个 FBX（`group: farm` / `group: animals` 决定写到哪个文件） |
| `farm-scales.json` | 每件的缩放系数（谷仓那批一律 0.62，围栏和动物 1.0） |

## 怎么重跑

前提：`models-incoming/` 里有原料（`quaternius-farm-buildings/FBX/`、`animals/`、`quaternius-crops/`），
机器上有 **Blender 4.2** 和 Python3 + numpy。

```bash
cd .tools/farm-models

# 1) FBX -> npz（Blender 跑，产物放 /tmp/farm-npz）
blender --background --python fbx2npz.py -- farm-items.json /tmp/farm-npz

# 2) npz -> js/scene/farm-models.js + farm-animals.js + farm-sizes.js
python3 pack-farm2.py /tmp/farm-npz \
    ../../js/scene/farm-models.js ../../js/scene/farm-sizes.js farm-scales.json
```

**注意**：`farm-items.json` 里的 `src` 是**绝对路径**（指到 `models-incoming/`），
换机器要改；`group` 字段决定那件写进 `farm-models.js` 还是 `farm-animals.js`。

## 这一版踩到的坑（照 5.23 的老规矩）

1. **base64 条目之间漏逗号** → 整个文件语法错误，页面报一堆 `Unexpected string`。
2. **索引 accessor 的 count 用 `idx.size`**（不是 `len(idx)`，那是行数 = 三角形数）——
   用错的话 three.js 只画 1/3 的三角形，而且 `EdgesGeometry` 会读出 **NaN 顶点**。
3. **颜色要 repeat 到 3 个顶点**（每个三角形一个颜色，不摊开的话模型变成彩虹色）。
4. **转换期就剔掉零面积三角形**（`drop_degenerate`）：退化三角形求面法线会直接出 NaN。
5. **缩放后再移原点**：先乘 scale，再按缩放后的包围盒把原点移到**底部中心**。
