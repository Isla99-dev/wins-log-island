/*
 * 农田牧场区 · 经营玩法（第 1 期）· 新岛版
 * =================================================
 * 旧岛（js/scene/island3d.js）里农田在小镇院子里：格子编号 0~624，
 * 小人走过去挖地 / 播种 / 收割。新岛把田放到了农田牧场区（小镇东边 96m），
 * 所以这里重做三件事，别的都不动：
 *   1) 自己的格子表 —— 编号从 100000 起（和旧岛的 0~624 彻底隔开，
 *      两个世界的田不会互相串；逻辑层 farm.js 只认编号，不认坐标）
 *   2) 自己的画法 —— 照旧岛的样子（土床 + 三条垄 + 几丛麦子），
 *      但按新岛的办法省 draw call：所有田的土合成 2 个网格，
 *      麦子用 InstancedMesh（三个阶段各一个）
 *   3) 自己的一套 farmApi —— 面板 farm-ui.js 一个字没改，靠这份接口对接
 *
 * 数值（田价、种子价、最多几块）全在 js/game/farm-config.js，这里不写死。
 */
(function () {
  var T = window.THREE, A = window.ArtSpec;
  var FCFG = window.FarmConfig || {};
  var FFIELD = FCFG.FIELD || {};
  var MAXF = FFIELD.MAX || 6;

  /* ==================== 格子表 ====================
     田片区：农田牧场区里靠南的一块空地（不压路、不压树）。

     两层分开：
       PLOT  = 田片区本身（18.2 × 13m）—— 区域内容模块用它来不长草、铺泥地。
               这一块**和改之前一模一样**，所以农区的地面没被动过。
       格子表 = 能在哪儿挖田（7 列 × 5 行），摆在 PLOT 正中间。
               田块边长 = FarmConfig.FIELD.SIZE（1.15m，和旧岛一致），
               一格 1.75m（田块 + 田埂）—— 两块田之间留一道田埂。

     编号从 100000 起：旧岛的田是 0~624，两边各算各的。 */
  var BASE = 100000;
  var COLS = 7, ROWS = 5;
  var FIELD_SIZE = FFIELD.SIZE || 1.15;   // 田块边长：数值在 farm-config.js，这里不写死
  var CELL = FIELD_SIZE + .6;             // 一格 1.75m：田块 + 田埂（农具摆得下）
  var PLOT = { x0: 86, z0: 6, x1: 86 + 7 * 2.6, z1: 6 + 5 * 2.6 };
  // 格子表摆在 PLOT 正中间
  var X0 = PLOT.x0 + (PLOT.x1 - PLOT.x0 - COLS * CELL) / 2;
  var Z0 = PLOT.z0 + (PLOT.z1 - PLOT.z0 - ROWS * CELL) / 2;
  // 每块田 9 丛麦子（3×3），一丛 3 根秆 → 一块田 27 根
  var CLUMPS = [[-.38, -.38], [0, -.38], [.38, -.38],
                [-.38, 0], [0, 0], [.38, 0],
                [-.38, .38], [0, .38], [.38, .38]];
  // 小人在农田区里能走的地方：田片区 + 四周一圈（别让他跑到区的另一头去）
  var ZONE = { x0: X0 - 5, z0: Z0 - 5, x1: X0 + COLS * CELL + 5, z1: Z0 + ROWS * CELL + 5 };
  var PLOT_CX = X0 + COLS * CELL / 2, PLOT_CZ = Z0 + ROWS * CELL / 2;

  function now() { return performance.now(); }
  function T_() { return (window.I18n && I18n.t) ? I18n.t.apply(null, arguments) : ""; }

  /* ==================== 格子 ↔ 位置 ==================== */
  function cellIndex(x, z) {
    if (x == null || z == null || !isFinite(x) || !isFinite(z)) return -1;
    var c = Math.floor((x - X0) / CELL), r = Math.floor((z - Z0) / CELL);
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return -1;
    return BASE + r * COLS + c;
  }
  function cellPos(i) {
    if (i == null || !isFinite(i)) return null;
    var k = Math.round(i) - BASE;
    if (k < 0 || k >= COLS * ROWS) return null;
    var c = k % COLS, r = Math.floor(k / COLS);
    return { x: X0 + (c + .5) * CELL, z: Z0 + (r + .5) * CELL };
  }
  // 这个编号是不是本岛的田（别的世界存的田不算）
  function mine(i) { return cellPos(i) !== null; }

  /* ==================== 挡路的：树 / 路 ====================
     田片区是挑过的，本来不压树也不压路；这里还是查一遍，
     万一以后往田片区里加东西，别把田开在树干上。 */
  function farmData() {
    return (window.WorldContent && WorldContent.farm && WorldContent.farm.data) || {};
  }
  function distSeg(x, z, x1, z1, x2, z2) {
    var dx = x2 - x1, dz = z2 - z1;
    var l2 = dx * dx + dz * dz;
    var t = l2 ? ((x - x1) * dx + (z - z1) * dz) / l2 : 0;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    return Math.hypot(x - (x1 + dx * t), z - (z1 + dz * t));
  }
  function blocked(x, z) {
    var d = farmData();
    var tr = d.TREES || [];
    for (var i = 0; i < tr.length; i++) {
      if (Math.hypot(x - tr[i].x, z - tr[i].z) < 2.4) return true;
    }
    var ps = d.PATHS_FARM || [];
    for (var j = 0; j < ps.length; j++) {
      var P = ps[j];
      if (distSeg(x, z, P.x1, P.z1, P.x2, P.z2) < (P.w || 2.6) / 2 + .8) return true;
    }
    // 农具占住的地方：不能开田、也不能再放别的东西
    for (var t = 0; t < toolObjs.length; t++) {
      var tp = toolPos(toolObjs[t].cell); if (!tp) continue;
      if (Math.hypot(x - tp.x, z - tp.z) < .55) return true;
    }
    return false;
  }
  // 这一格有没有农具（占了就不能开田）
  function hasTool(cell) {
    for (var t = 0; t < toolObjs.length; t++) {
      if (toolObjs[t].cell === cell) return true;
    }
    return false;
  }
  function fieldAt(cell) {
    if (!window.Farm) return null;
    return Farm.fieldAt(cell) || null;
  }
  /* 这一格有没有被道具模型压住（谷仓、筒仓、围栏…）
     —— 压住了就不能开田，开田高亮和点地开田都会跳过它。
     PROP_OCC 是道具摆好以后算出来的（见 stepProps）。 */
  var PROP_OCC = {};
  function hasProp(cell) { return !!PROP_OCC[cell]; }
  function isTillable(i) {
    var p = cellPos(i);
    if (!p) return false;
    if (fieldAt(i)) return false;
    if (hasTool(i)) return false;          // 农具占了这一格
    if (hasProp(i)) return false;          // 道具模型占了这一格
    if (blocked(p.x, p.z)) return false;
    return true;
  }
  function tillableCells() {
    var out = [];
    for (var k = 0; k < COLS * ROWS; k++) {
      var i = BASE + k;
      if (isTillable(i)) out.push(i);
    }
    return out;
  }
  function myFields() {
    if (!window.Farm) return [];
    return Farm.fields().filter(function (f) { return mine(f.cell); });
  }

  /* ==================== 场景对象 ==================== */
  var scene = null, cam = null, renderer = null, started = false;
  var fieldGroup = null;          // 田（合并后的土 + 麦子 + 闪光）
  var aoSkipGrp = null;           // 不进 SSAO 的那组（田的土 + 农具）
  var toolShadow = null;          // 农具脚下的接触阴影（合成一个网格）
  var soilBed = null, soilRidge = null;
  var wheat = [null, null, null];  // 三个阶段各一个 InstancedMesh
  var wheatBorn = [[], [], []], wheatBase = [[], [], []], wheatLast = [[], [], []];
  var hl = null;                  // 开田模式的高亮方块（不能开的地方）
  var hlPlot = null;               // 开田模式：能开的地方显示浅色的空地块
  var picking = false;
  var flashes = [];
  var matBed = null, matRidge = null, matWheat = null;
  /* 田块和农具的材质：跟屋里家具、人物同一套 —— MeshToonMaterial + 3 档渐变
     （暗 100 / 中 180 / 亮 238），描边线 #1b2133 / 0.7。 */
  var GRAD3 = null, fieldMat = null, toolMat = null, edgeMat = null;
  /* 农具脚下的接触阴影：一张径向渐变贴图（软边）+ 偏暖紫的颜色
     —— 和岛上别的影子（树、房子、围栏）一个路子，只是颜色更暖一点。
     贴图直接借 art-spec 的 contactShadow 用的那张（径向渐变、边缘虚化）。 */
  var toolShadowMat = null;
  function toolShadowMaterial() {
    if (toolShadowMat) return toolShadowMat;
    var proto = A.contactShadow(1, .5);        // 借它的贴图（软边径向渐变）
    var tex = proto.material.map;
    proto.geometry.dispose();
    // 颜色是反推出来的：按岛上真投影的明暗比（草地 0.59/0.62/0.91）反解出这个色值，
    // 草地和泥地两种地面上压出来的深浅就都差不多。
    // **必须走 srgb() 转线性**：three.js 里材质颜色直接当线性值用，
    // 不转的话这个深紫会渲染成一片浅紫的雾（比地面还亮），看着根本不像影子。
    toolShadowMat = new T.MeshBasicMaterial({
      map: tex, color: A.srgb(0x2E1C35),
      transparent: true, opacity: .86, depthWrite: false
    });
    return toolShadowMat;
  }
  function grad3() {
    if (GRAD3) return GRAD3;
    GRAD3 = new T.DataTexture(new Uint8Array([100,100,100,180,180,180,238,238,238]), 3, 1, T.RGBFormat);
    GRAD3.minFilter = GRAD3.magFilter = T.NearestFilter; GRAD3.generateMipmaps = false; GRAD3.needsUpdate = true;
    return GRAD3;
  }
  function edgeOf(m, th) {          // 轮廓线：#1b2133 / 0.7
    if (!edgeMat) edgeMat = new T.LineBasicMaterial({ color: 0x1b2133, transparent: true, opacity: .7 });
    var l = new T.LineSegments(new T.EdgesGeometry(m.geometry, th), edgeMat);
    l.raycast = function () { };
    m.add(l);
    return l;
  }

  /* ---------- 顶点色（art-spec 的 tintSolid 没导出，这里自己写一份） ---------- */
  function paint(geo, hex) {
    var c = A.srgb(hex), pos = geo.attributes.position;
    var arr = new Float32Array(pos.count * 3);
    for (var i = 0; i < pos.count; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
    return geo;
  }

  /* ==================== 土（照旧岛：土床 + 三条垄） ====================
     所有田的土合成**一个**网格（顶点色区分沟底 / 垄 / 土块）+ 一条轮廓线
     —— 整片田 2 次 draw call，和改之前一样。 */
  /* 一块田的几何（世界坐标摆好）。
     每个顶点带一个 'zone' 标记，用来决定它是哪个颜色：
       0 地表面（垄间的沟底）  1 垄  2 翻起来的土块  3 地块侧边
     —— 两个状态用**同一份几何**，只换顶点色，不重建网格、不加 draw call。 */
  var ZONE_SURF = 0, ZONE_RIDGE = 1, ZONE_CLOD = 2, ZONE_SIDE = 3;
  // 翻起来的土块：铺满整块田（不是堆在中间）
  var CLODS = [[-.26, .20], [.18, .10], [-.10, -.18], [.30, -.22], [-.33, -.10], [.08, .32],
                [-.05, -.30], [.26, .34], [-.30, .34], [.36, .06], [-.38, -.02], [.02, .04]];
  /* 田里的尺寸都按 FIELD_SIZE 算（1.15m）：垄间距 = 田宽 * .28，垄宽 = 田宽 * .13，
     垄高 = 田宽 * .07 —— 改了田块大小，整块田跟着变，不用改别处的数。 */
  function tagZone(geo, zone) {
    var n = geo.attributes.position.count;
    var zs = new Float32Array(n);
    for (var i = 0; i < n; i++) zs[i] = zone;
    geo.setAttribute('zone', new T.BufferAttribute(zs, 1));
    return geo;
  }
  function soilGeos(list) {
    var parts = [];
    var BED_H = FIELD_SIZE * .13;          // 土床厚
    var CAP_H = FIELD_SIZE * .01;          // 沟底那层薄皮
    var RIDGE_H = FIELD_SIZE * .07;        // 垄高
    var RIDGE_D = FIELD_SIZE * .13;        // 垄宽（沿 z）
    var RIDGE_SP = FIELD_SIZE * .28;       // 垄间距（沿 z）
    var CLOD_S = FIELD_SIZE * .12;         // 土块边长
    list.forEach(function (f) {
      var p = cellPos(f.cell); if (!p) return;
      var rot = f.rot || 0, cs = Math.cos(rot), sn = Math.sin(rot);
      function place(geo, ox, oz, oy, zone) {
        var wx = p.x + ox * cs - oz * sn, wz = p.z + ox * sn + oz * cs;
        geo.applyMatrix4(new T.Matrix4().compose(
          new T.Vector3(wx, oy, wz),
          new T.Quaternion().setFromEuler(new T.Euler(0, rot, 0)),
          new T.Vector3(1, 1, 1)));
        parts.push(tagZone(geo, zone));
      }
      // 土床**埋进地里**（中心在 y=0，一半在地下）—— 和旧岛一样：
      // 翻好的田是地面上的几道垄，不是架在草地上的花盆
      place(new T.BoxGeometry(FIELD_SIZE, BED_H, FIELD_SIZE), 0, 0, 0, ZONE_SIDE);                    // 土床（侧边）
      place(new T.BoxGeometry(FIELD_SIZE, CAP_H, FIELD_SIZE), 0, 0, BED_H / 2, ZONE_SURF);           // 沟底
      for (var i = -1; i <= 1; i++) {
        place(new T.BoxGeometry(FIELD_SIZE * .86, RIDGE_H, RIDGE_D), 0, i * RIDGE_SP, BED_H / 2 + CAP_H + RIDGE_H / 2, ZONE_RIDGE);
      }
      CLODS.forEach(function (c) {                                                  // 翻起来的土块
        var g = new T.BoxGeometry(CLOD_S, CLOD_S * .5, CLOD_S * .85);
        g.rotateY(c[0] * 2.2);
        place(g, c[0] * FIELD_SIZE * .46, c[1] * FIELD_SIZE * .46, BED_H / 2 + CAP_H + RIDGE_H + CLOD_S * .2, ZONE_CLOD);
      });
    });
    return parts;
  }
  // 一块田摆在原点的几何（开田模式的预览用；位置靠 mesh.position 挪）
  // 尺寸和 soilGeos 完全一致 —— 空地预览 = 同一份几何、浅色顶点色
  function fieldTemplateGeo() {
    var parts = [];
    var BED_H = FIELD_SIZE * .13, CAP_H = FIELD_SIZE * .01;
    var RIDGE_H = FIELD_SIZE * .07, RIDGE_D = FIELD_SIZE * .13, RIDGE_SP = FIELD_SIZE * .28;
    var CLOD_S = FIELD_SIZE * .12;
    function place(geo, ox, oz, oy, zone) { geo.translate(ox, oy, oz); parts.push(tagZone(geo, zone)); }
    place(new T.BoxGeometry(FIELD_SIZE, BED_H, FIELD_SIZE), 0, 0, 0, ZONE_SIDE);
    place(new T.BoxGeometry(FIELD_SIZE, CAP_H, FIELD_SIZE), 0, 0, BED_H / 2, ZONE_SURF);
    for (var i = -1; i <= 1; i++) place(new T.BoxGeometry(FIELD_SIZE * .86, RIDGE_H, RIDGE_D), 0, i * RIDGE_SP, BED_H / 2 + CAP_H + RIDGE_H / 2, ZONE_RIDGE);
    CLODS.forEach(function (c) {
      var g = new T.BoxGeometry(CLOD_S, CLOD_S * .5, CLOD_S * .85);
      g.rotateY(c[0] * 2.2);
      place(g, c[0] * FIELD_SIZE * .46, c[1] * FIELD_SIZE * .46, BED_H / 2 + CAP_H + RIDGE_H + CLOD_S * .2, ZONE_CLOD);
    });
    var m = A.merge(parts, fieldMat, false);
    return paintField(m.geometry, false);     // 空地：浅色浅垄
  }
  /* 两态：空地 = 浅色浅垄；翻好的田 = 深色垄沟 + 一层翻起来的土块。
     颜色用 art-spec 的 PAL（soilTop / soil / soilFurrow），不新增色板。 */
  var FIELD_CLR = null;
  function fieldClr() {
    if (FIELD_CLR) return FIELD_CLR;
    FIELD_CLR = {
      emptySurf: A.srgb(A.PAL.soilTop), emptyRidge: A.srgb(A.PAL.soilTop),
      tillSurf: A.srgb(A.PAL.soilFurrow), tillRidge: A.srgb(A.PAL.soil),
      // 翻起来的土块 = 亮一点的新土；地块侧边用最深的沟土色 ——
      // 侧边一深，整块田才像「翻过的地」，不像一个亮盒子
      clod: A.srgb(A.PAL.soilTop), side: A.srgb(A.PAL.soilFurrow)
    };
    return FIELD_CLR;
  }
  function paintField(geo, tilled) {
    var C = fieldClr();
    var zone = geo.attributes.zone, n = zone.count;
    var arr = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) {
      var z = zone.getX(i);
      var c = z === ZONE_SURF ? (tilled ? C.tillSurf : C.emptySurf)
            : z === ZONE_RIDGE ? (tilled ? C.tillRidge : C.emptyRidge)
            : z === ZONE_CLOD ? C.clod : C.side;
      arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
    return geo;
  }
  /* 所有田的土合成**一个**网格（顶点色区分地表面 / 垄 / 土块）→ 1 次 draw call + 1 条轮廓线 */
  function rebuildSoil(list) {
    if (soilBed) { aoSkipGrp.remove(soilBed); soilBed.geometry.dispose(); soilBed = null; }
    var parts = soilGeos(list);
    if (!parts.length) return;
    if (!fieldMat) fieldMat = new T.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: grad3() });
    var geo = paintField(A.merge(parts, fieldMat, true).geometry, true);   // 翻好的田：深色垄沟
    soilBed = new T.Mesh(geo, fieldMat);
    // 土是贴着地的，投影看不出来 —— 不投影（省一次 draw call，和改之前一样）
    soilBed.castShadow = false; soilBed.receiveShadow = true;
    edgeOf(soilBed, 25);
    aoSkipGrp.add(soilBed);
  }

  /* ==================== 麦子（三个阶段） ====================
     一丛麦 = 三根秆（带叶子，成熟了加麦穗），合成一个几何；
     每块田放九丛，用 InstancedMesh 画 —— 三个阶段一共 3 次 draw call。 */
  function wheatGeo(stage) {
    var h = stage === 0 ? .17 : stage === 1 ? .40 : .66;
    var geos = [];
    var offs = [[-.05, .02, .10], [.04, -.03, -.08], [0, -.05, .03]];
    offs.forEach(function (o) {
      var st = new T.CylinderGeometry(.016, .022, h, 5);
      st.translate(0, h / 2 + .05, 0);
      st.rotateZ(o[2]); st.rotateX(o[0] * 1.6);
      st.translate(o[0], 0, o[1]);
      geos.push(paint(st, A.PAL.leafMid));
      var nLeaf = stage === 2 ? 1 : 2;
      for (var i = 0; i < nLeaf; i++) {
        var lf = new T.SphereGeometry(.055, 6, 5);
        lf.scale(.95, .32, 1.5);
        lf.translate(o[0] + (i ? .045 : -.045), .05 + h * (stage === 0 ? .55 : .40), o[1]);
        lf.rotateZ(i ? .55 : -.55);
        geos.push(paint(lf, stage === 0 ? A.PAL.leafTop : A.PAL.leafMid));
      }
      if (stage === 2) {
        var ear = new T.SphereGeometry(.043, 6, 5);
        ear.scale(.8, 2.7, .8);
        ear.translate(o[0], .05 + h + .03, o[1]);
        geos.push(paint(ear, A.PAL.wheat));
      }
    });
    return geos;
  }
  function buildWheat() {
    matWheat = A.mat(0xffffff, { rough: .88, vertexColors: true });
    for (var s = 0; s < 3; s++) {
      var tmp = A.merge(wheatGeo(s), matWheat, false);
      var im = new T.InstancedMesh(tmp.geometry, tmp.material, Math.max(1, MAXF * CLUMPS.length));
      im.count = 0;
      im.castShadow = false;        // 麦子矮，影子看不见，省阴影通道的 draw call
      im.receiveShadow = true;
      im.frustumCulled = false;
      fieldGroup.add(im);
      wheat[s] = im;
    }
  }
  function syncWheat(list) {
    var t0 = now();
    for (var s = 0; s < 3; s++) {
      var im = wheat[s], n = 0, born = [], base = [];
      list.forEach(function (f) {
        var st = (f.crop && f.crop.sown) ? f.crop.stage : -1;
        if (st !== s) return;
        var p = cellPos(f.cell); if (!p) return;
        var rot = f.rot || 0, cs = Math.cos(rot), sn = Math.sin(rot);
        CLUMPS.forEach(function (o) {
          var wx = p.x + o[0] * cs - o[1] * sn, wz = p.z + o[0] * sn + o[1] * cs;
          var m = new T.Matrix4().compose(
            new T.Vector3(wx, 0, wz),
            new T.Quaternion().setFromEuler(new T.Euler(0, rot + o[0] * 1.7, 0)),
            new T.Vector3(1, 1, 1));
          im.setMatrixAt(n, m);
          born.push(t0); base.push(m.clone());
          n++;
        });
      });
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
      wheatBorn[s] = born;
      wheatBase[s] = base;
      wheatLast[s] = born.map(function () { return -1; });   // -1 = 还没写过
    }
  }
  /* 麦子「冒出来」：刚长出来的那 400ms 里从 0 放大到 1。
     动画的最后一帧必须写回 1 —— 不然低帧率下（沙箱一帧好几秒）
     动画停在中间那一帧，缩放卡在 0.001，麦子就看不见了（真踩过的坑）。 */
  function stepWheat(t) {
    for (var s = 0; s < 3; s++) {
      var im = wheat[s], dirty = false;
      for (var i = 0; i < im.count; i++) {
        var age = t - wheatBorn[s][i];
        if (!(age >= 0)) continue;                       // 没出生时间（不该有）：不动
        var k = age >= 400 ? 1 : 1 - Math.pow(1 - age / 400, 3);
        if (Math.abs(k - wheatLast[s][i]) < .0005) continue;
        wheatLast[s][i] = k;
        im.setMatrixAt(i, wheatBase[s][i].clone().scale(new T.Vector3(k, k, k)));
        dirty = true;
      }
      if (dirty) im.instanceMatrix.needsUpdate = true;
    }
  }

  /* ==================== 粒子（泥土 / 种子 / 金色） ====================
     一个 Points 装下所有粒子：1 次 draw call。 */
  var PN = 96, pMesh = null, pPos = null, pCol = null, pParts = [];
  function initParticles() {
    var geo = new T.BufferGeometry();
    pPos = new Float32Array(PN * 3);
    pCol = new Float32Array(PN * 3);
    for (var i = 0; i < PN; i++) pPos[i * 3 + 1] = -999;
    geo.setAttribute('position', new T.BufferAttribute(pPos, 3));
    geo.setAttribute('color', new T.BufferAttribute(pCol, 3));
    var m = new T.PointsMaterial({ size: .085, vertexColors: true, transparent: true, opacity: .95, depthWrite: false });
    pMesh = new T.Points(geo, m);
    pMesh.frustumCulled = false;
    pMesh.raycast = function () { };
    scene.add(pMesh);
    for (var j = 0; j < PN; j++) pParts.push({ live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t0: 0, life: 1, c: null });
  }
  function burst(x, z, kind, n) {
    if (!pMesh) return;
    var spec = {
      dirt: { c: A.PAL.soil, up: 1.6, spr: .6, life: 850 },
      seeds: { c: A.PAL.wheat, up: 1.1, spr: .45, life: 950 },
      gold: { c: 0xf2c14e, up: 2.1, spr: .75, life: 1150 }
    }[kind];
    if (!spec) return;
    var col = A.srgb(spec.c);
    for (var i = 0; i < (n || 12); i++) {
      var p = null;
      for (var j = 0; j < PN; j++) if (!pParts[j].live) { p = pParts[j]; break; }
      if (!p) return;
      var a = Math.random() * Math.PI * 2, r = Math.random() * spec.spr;
      p.live = true;
      p.x = x + Math.cos(a) * r; p.y = .12; p.z = z + Math.sin(a) * r;
      p.vx = Math.cos(a) * (.5 + Math.random() * .7);
      p.vz = Math.sin(a) * (.5 + Math.random() * .7);
      p.vy = spec.up * (.6 + Math.random() * .7);
      p.t0 = now(); p.life = spec.life; p.c = col;
    }
  }
  function stepParticles(t, dt) {
    if (!pMesh) return;
    for (var i = 0; i < PN; i++) {
      var p = pParts[i];
      if (!p.live) continue;
      var k = (t - p.t0) / p.life;
      if (k >= 1) { p.live = false; pPos[i * 3 + 1] = -999; continue; }
      p.vy -= 5.2 * dt;
      p.x += p.vx * dt; p.z += p.vz * dt; p.y += p.vy * dt;
      if (p.y < .05) { p.y = .05; p.vy *= -.32; p.vx *= .55; p.vz *= .55; }
      pPos[i * 3] = p.x; pPos[i * 3 + 1] = p.y; pPos[i * 3 + 2] = p.z;
      pCol[i * 3] = p.c.r; pCol[i * 3 + 1] = p.c.g; pCol[i * 3 + 2] = p.c.b;
    }
    pMesh.geometry.attributes.position.needsUpdate = true;
    pMesh.geometry.attributes.color.needsUpdate = true;
  }

  /* ==================== 闪光（作物换阶段） ==================== */
  function flashAt(x, z, color) {
    var m = new T.MeshBasicMaterial({ color: color, transparent: true, opacity: .8, depthWrite: false });
    var s = new T.Mesh(new T.SphereGeometry(.5, 12, 8), m);
    s.position.set(x, .35, z);
    s.scale.setScalar(.05);
    s.raycast = function () { };
    fieldGroup.add(s);
    flashes.push({ o: s, m: m, t0: now(), life: 620, r0: .05, r1: 1.2 });
  }
  function stepFlashes(t) {
    for (var i = flashes.length - 1; i >= 0; i--) {
      var f = flashes[i], k = (t - f.t0) / f.life;
      if (k >= 1) {
        fieldGroup.remove(f.o); f.o.geometry.dispose(); f.m.dispose();
        flashes.splice(i, 1); continue;
      }
      f.o.scale.setScalar(f.r0 + (f.r1 - f.r0) * k);
      f.m.opacity = .8 * (1 - k) * (1 - k);
    }
  }

  /* ==================== 镜头 ====================
     旧岛是「镜头飞到田边」；新岛这里自己补一个缓动（IslandV3.look 是瞬移的）。 */
  var tween = null;
  function flyTo(tx, ty, tz, d, th, ph, ms) {
    if (!window.IslandV3 || !IslandV3.cam) return;
    var c = IslandV3.cam();
    tween = {
      t0: now(), ms: ms || 900,
      a: { x: c.tgt[0], y: c.tgt[1], z: c.tgt[2], d: c.dist, th: c.theta, ph: c.phi },
      b: { x: tx, y: ty, z: tz, d: d, th: th, ph: ph }
    };
  }
  function stepTween(t) {
    if (!tween) return;
    if (window.IntroV3 && IntroV3.state && !IntroV3.state().done) return;   // 开场定格还在跑，别抢镜头
    var k = Math.min(1, (t - tween.t0) / tween.ms);
    var e = 1 - Math.pow(1 - k, 3);
    var a = tween.a, b = tween.b;
    var dth = b.th - a.th;
    while (dth > Math.PI) dth -= Math.PI * 2;
    while (dth < -Math.PI) dth += Math.PI * 2;
    IslandV3.look(
      [a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e, a.z + (b.z - a.z) * e],
      a.d + (b.d - a.d) * e,
      a.th + dth * e,
      a.ph + (b.ph - a.ph) * e
    );
    if (k >= 1) tween = null;
  }

  /* ==================== 屏幕坐标 ==================== */
  function project(x, y, z) {
    if (!cam || !renderer) return { x: 0, y: 0, ok: false };
    var v = new T.Vector3(x, y, z).project(cam);
    var r = renderer.domElement.getBoundingClientRect();
    var ok = v.z <= 1 && Math.abs(v.x) <= 1.08 && Math.abs(v.y) <= 1.08;
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, ok: ok };
  }
  function groundAt(cx, cy) {
    if (!cam || !renderer) return null;
    var rect = renderer.domElement.getBoundingClientRect();
    var ndc = new T.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    var ray = new T.Raycaster();
    ray.setFromCamera(ndc, cam);
    var o = ray.ray.origin, d = ray.ray.direction;
    if (d.y > -1e-4) return null;
    var t = -o.y / d.y;
    if (t <= 0) return null;
    return { x: o.x + d.x * t, z: o.z + d.z * t };
  }
  // 屏幕坐标 → 田片区里的哪一格（不在田片区里返回 null）
  function cellAtScreen(cx, cy) {
    var g = groundAt(cx, cy);
    if (!g) return null;
    var i = cellIndex(g.x, g.z);
    return i < 0 ? null : i;
  }
  function camRot() {
    var c = window.IslandV3 && IslandV3.cam ? IslandV3.cam() : null;
    var th = c ? c.theta : 0;
    return Math.round(th / (Math.PI / 2)) * (Math.PI / 2);
  }

  /* ==================== 开田模式 ==================== */
  function showBar(text) {
    var bar = document.getElementById("i3-placing"), tx = document.getElementById("i3-ptext");
    if (tx) tx.textContent = text;
    if (bar) bar.hidden = false;
  }
  function hideBar() {
    var bar = document.getElementById("i3-placing");
    if (bar) bar.hidden = true;
  }
  function pickSite() {
    if (!started) return;
    document.dispatchEvent(new CustomEvent("sheet:collapse"));   // 竖屏：把抽屉收起来
    // 镜头先飞到田片区：不然玩家在小镇里看不到能开田的地方
    var c = window.IslandV3 && IslandV3.cam ? IslandV3.cam() : null;
    var far = !c || Math.abs(c.tgt[0] - PLOT_CX) > 26 || Math.abs(c.tgt[2] - PLOT_CZ) > 26;
    if (far) flyTo(PLOT_CX, 1.6, PLOT_CZ, 26, .28, .30, 1200);
    picking = true;
    showBar(T_("farm.pickHint"));
    if (hl) hl.visible = false;
    if (hlPlot) hlPlot.visible = false;
  }
  function stopPick() {
    picking = false;
    SHOP_MODEL = null;
    SHOP_CELLS = null;
    if (hl) hl.visible = false;
    if (hlPlot) hlPlot.visible = false;
    if (shopHl) shopHl.visible = false;
    hideBar();
  }
  // 光标跟着走：绿 = 能开，红 = 不能开（和旧岛一样，只有一个方块跟着光标）
  function hoverAt(cx, cy) {
    if (shopMode()) {                        // 商店摆放模式：高亮跟着光标走
      var sc = shopCellAtScreen(cx, cy);
      if (sc < 0) { if (shopHl) shopHl.visible = false; return; }
      var sp = window.FarmProps ? FarmProps.cellPos(sc) : null;
      if (!sp) return;
      var okp = shopSpotOk(sc);
      if (shopHl) {
        shopHl.visible = true;
        shopHl.position.set(sp.x, .03, sp.z);
        shopHl.material.color.setHex(okp ? 0x9be38a : 0xe8826e);
      }
      return;
    }
    if (!picking) return;
    var i = cellAtScreen(cx, cy);
    if (i == null) { if (hl) hl.visible = false; if (hlPlot) hlPlot.visible = false; return; }
    var p = cellPos(i);
    var ok = isTillable(i);
    if (hl) { hl.visible = !ok; hl.position.set(p.x, .03, p.z); hl.material.color.setHex(0xe8826e); }
    if (hlPlot) {                       // 能开的地方：显示浅色的空地块（和翻好的田同一份几何）
      hlPlot.visible = ok;
      hlPlot.position.set(p.x, .012, p.z);
      hlPlot.rotation.y = camRot();
    }
  }
  // 点一下：能开就派 farm:site，不能开就提示换地方
  function pickAt(cx, cy) {
    if (shopMode()) {                        // 商店：只能放在能放的格子上
      var sc = shopCellAtScreen(cx, cy);
      if (sc < 0 || !shopSpotOk(sc)) return null;
      return { cell: sc, rot: camRot() };
    }
    var i = cellAtScreen(cx, cy);
    if (i == null || !isTillable(i)) return null;
    return { cell: i, rot: camRot() };
  }
  function noRoom() {
    if (window.FarmUI && FarmUI.toast) FarmUI.toast(T_("farm.noRoom"));
  }

  /* ==================== 农具（可放置的摆设）====================
     铲子 / 水壶 / 锄头 —— 简单几何拼的（木柄 + 金属头，0.3~0.5m）。
     摆在田边、占住一个格子（blocked() 里算进去 → 那一格不能再开田、也不能再放别的东西）。
     这一步不进商店：placeTool() 是手动摆的，购买流程下一步再接。
     木柄 / 金属头的颜色用小岛现成的（island3d.js 的 PAL.woodDark / PAL.metalMedium），不新增色板。 */
  var toolGroup = null, toolObjs = [];
  /* 木柄 = art-spec.js 的 PAL.woodDark（0x8A5A3A）—— 新岛自己的木头色
     （树皮、栅栏、门框都是它），农具跟着走才不像外来物。
     金属头 = island3d.js 的 PAL.metalMedium（0x7A808A）——
     art-spec 的色板里没有金属色，这一项就沿用小岛现成的，不新增色板。 */
  var TOOL_WOOD = A.PAL.woodDark;
  var TOOL_METAL = 0x7a808a;
  /* 农具的几何：木柄 + 金属头，都是简单几何拼的（0.3~0.5m）。
     柄做得粗一点（半径 3cm）—— 太细的话描边线会把它整个盖住，看着像根铁棍。 */
  function toolGeos(kind) {
    var parts = [];
    function cyl(rt, rb, h, x, y, z, rz, seg) { var g = new T.CylinderGeometry(rt, rb, h, seg || 10); if (rz) g.rotateZ(rz); g.translate(x, y, z); return g; }
    function box(w, h, d, x, y, z, rz) { var g = new T.BoxGeometry(w, h, d); if (rz) g.rotateZ(rz); g.translate(x, y, z); return g; }
    if (kind === 'wateringCan') {
      parts.push(paint(cyl(.10, .11, .20, 0, .10, 0, 0, 12), TOOL_METAL));      // 壶身
      parts.push(paint(cyl(.07, .09, .08, 0, .21, 0, 0, 10), TOOL_METAL));      // 壶口
      parts.push(paint(cyl(.026, .034, .20, .155, .13, 0, -.85, 6), TOOL_METAL));// 壶嘴
      var hd = new T.TorusGeometry(.075, .015, 8, 12, Math.PI);                 // 提手
      hd.rotateY(Math.PI / 2); hd.translate(-.11, .14, 0);
      parts.push(paint(hd, TOOL_METAL));
    } else if (kind === 'hoe') {
      parts.push(paint(cyl(.028, .031, .42, 0, .21, 0, 0, 8), TOOL_WOOD));      // 木柄
      parts.push(paint(box(.15, .034, .07, .065, .034, 0, .5), TOOL_METAL));    // 锄头
    } else {                                                                   // 铲子
      parts.push(paint(cyl(.028, .031, .36, 0, .20, 0, 0, 8), TOOL_WOOD));      // 木柄
      parts.push(paint(box(.17, .030, .21, 0, .030, 0), TOOL_METAL));           // 铲面
      var grip = new T.TorusGeometry(.05, .013, 8, 12, Math.PI);                // 握把
      grip.rotateY(Math.PI / 2); grip.translate(0, .40, 0);
      parts.push(paint(grip, TOOL_WOOD));
    }
    return parts;
  }
  /* 农具摆在田块边上（田在格子中间）——
     往**有田的那一侧**挪：农具挨着它要用的那块田站，而不是躲在格子另一头。
     四个方向都看看，哪边有田就朝哪边挪；都没田就默认挪到 +x。
     偏移量按格子算 —— 不管怎么挪都还在自己那一格里面。 */
  function toolPos(cell) {
    var p = cellPos(cell); if (!p) return null;
    var o = Math.min(FIELD_SIZE * .5 + .18, CELL * .5 - .16);
    var mine = myFields();
    var best = null, bd = 1e9;
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (var d = 0; d < dirs.length; d++) {
      var nx = p.x + dirs[d][0] * CELL, nz = p.z + dirs[d][1] * CELL;
      for (var i = 0; i < mine.length; i++) {
        var q = cellPos(mine[i].cell); if (!q) continue;
        var dd = Math.hypot(nx - q.x, nz - q.z);
        if (dd < bd) { bd = dd; best = dirs[d]; }
      }
    }
    if (!best || bd > CELL * 1.5) best = [1, 0];
    return { x: p.x + best[0] * o, z: p.z + best[1] * o };
  }
  // 所有农具合成**一个**网格 + 一条轮廓线（和土一样）——
  // 三件农具只占 2 次 draw call，不是 6 次
  function rebuildTools() {
    if (toolGroup) aoSkipGrp.remove(toolGroup);
    toolGroup = new T.Group();
    var parts = [];
    toolObjs.forEach(function (o) {
      var pos = toolPos(o.cell); if (!pos) return;
      var rot = o.rot || 0, cs = Math.cos(rot), sn = Math.sin(rot);
      toolGeos(o.tool || 'shovel').forEach(function (g) {
        // 农具本来是站在原点的：先转到田边，再绕自己的轴转
        g.applyMatrix4(new T.Matrix4().compose(
          new T.Vector3(pos.x, .02, pos.z),
          new T.Quaternion().setFromEuler(new T.Euler(0, rot, 0)),
          new T.Vector3(1, 1, 1)));
        parts.push(g);
      });
    });
    if (!parts.length) { aoSkipGrp.add(toolGroup); rebuildToolShadows(); return; }
    var m = new T.Mesh(A.merge(parts, toolMat, true).geometry, toolMat);
    // 农具不投影：一件 0.4m 的农具，投影小得几乎看不见，
    // 却要占一次阴影通道的 draw call —— 不划算
    m.castShadow = false; m.receiveShadow = true;
    // 描边用 60°：圆柱的接缝（30° 左右）不算边，只有真正的转折角才描 ——
    // 否则壶身会被一圈竖线划成楞，水壶看着像木桶
    edgeOf(m, 60);
    toolGroup.add(m);
    aoSkipGrp.add(toolGroup);
    rebuildToolShadows();
  }

  /* 每件农具脚下一小团接触阴影（软边、暖紫、和岛上其他影子一个颜色）。
     真投影看不见 → 用一小团贴地的柔影代替（岛上的树、房子也是这么画的：
     art-spec 的 contactShadow + 一张径向渐变贴图）。
     合成**一个**网格 —— 三件农具的影子只占 1 次 draw call。 */
  function rebuildToolShadows() {
    if (toolShadow) { aoSkipGrp.remove(toolShadow); toolShadow.geometry.dispose(); toolShadow = null; }
    var geos = [];
    toolObjs.forEach(function (o) {
      var pos = toolPos(o.cell); if (!pos) return;
      var g = new T.CircleGeometry(.22, 20);
      g.rotateX(-Math.PI / 2);
      g.translate(pos.x, .014, pos.z);
      geos.push(g);
    });
    if (!geos.length) return;
    var m = new T.Mesh(T.BufferGeometryUtils.mergeBufferGeometries(geos, false), toolShadowMaterial());
    m.name = "farm-tool-shadow";
    m.renderOrder = 2;
    m.castShadow = false; m.receiveShadow = false;
    m.raycast = function () { };
    toolShadow = m;
    aoSkipGrp.add(m);      // 影贴片也别进 SSAO 的深度预渲染（否则会被当成一个面）
  }
  // 手动摆一件农具（这一步不进商店）
  function placeTool(kind, cell) {
    if (!started || !toolGroup) return null;
    if (cellPos(cell) == null) return null;
    if (hasTool(cell)) return null;        // 这一格已经有农具了
    if (fieldAt(cell)) return null;        // 这一格已经是田了
    var o = { type: "supply", tool: kind, cell: cell, rot: 0 };
    toolObjs.push(o);
    rebuildTools();
    try {
      var isl = Store.island(); isl.objs = isl.objs || [];
      var pos = toolPos(cell);
      isl.objs.push({ type: "supply", tool: kind, x: pos.x, z: pos.z, rot: 0, date: Store.dayKey(new Date()) });
      Store.save();
    } catch (e) { }
    return o;
  }
  // 读档：把存档里的农具放回来
  function restoreTools() {
    try {
      var isl = Store.island(); var list = (isl && isl.objs) || [];
      list.forEach(function (o) {
        if (!o || o.type !== "supply") return;
        var i = cellIndex(o.x, o.z); if (i == null) return;
        toolObjs.push({ type: "supply", tool: o.tool, cell: i, rot: o.rot || 0 });
      });
    } catch (e) { }
  }

  /* ==================== 让小人去干活 ==================== */
  function standSpot(x, z) {
    var c = window.IslandV3 && IslandV3.cam ? IslandV3.cam() : null;
    var th = c ? c.theta : 0;
    var dx = Math.sin(th), dz = Math.cos(th);       // 镜头相对目标的方向
    var r = FIELD_SIZE / 2 + .95;
    return { x: x - dx * r, z: z - dz * r };        // 站到田的背面，别挡住田
  }
  function farmWork(cell, kind, cb) {
    var p = cellPos(cell);
    if (!p) { if (cb) cb(); return; }
    // 镜头推到田边
    var c = window.IslandV3 && IslandV3.cam ? IslandV3.cam() : null;
    flyTo(p.x, .9, p.z, 11, c ? c.theta : .28, .40, 900);
    var done = false;
    function finish() { if (done) return; done = true; if (cb) cb(); }
    setTimeout(function () {
      if (kind === "dig") burst(p.x, p.z, "dirt", 18);
      else if (kind === "sow") burst(p.x, p.z, "seeds", 14);
      else burst(p.x, p.z, "gold", 22);
    }, 700);
    var spot = standSpot(p.x, p.z);
    var ok = false;
    if (window.CharsV3 && CharsV3.workAt) ok = CharsV3.workAt(spot.x, spot.z, kind, finish);
    if (!ok) setTimeout(finish, 300);     // 走不过去也别把流程卡死
    setTimeout(finish, 14000);            // 兜底
  }

  /* ==================== 田块上方的飘字 ==================== */
  function pop(cell, big, small) {
    var p = cellPos(cell);
    if (!p) return;
    var pr = project(p.x, .95, p.z);
    if (!pr.ok) return;
    var layer = document.getElementById("i3-farm-layer");
    if (!layer) return;
    var el = document.createElement("div");
    el.style.cssText = "position:absolute;left:" + pr.x + "px;top:" + pr.y + "px;transform:translate(-50%,-50%);" +
      "font:700 20px/1.2 inherit;color:#f7e7b0;text-shadow:0 2px 6px rgba(60,40,20,.65);pointer-events:none;" +
      "transition:transform 1.1s ease-out,opacity 1.1s ease-out;opacity:1;white-space:nowrap;";
    el.innerHTML = "<span>" + big + "</span>" + (small ? "<small style='font-size:12px;margin-left:4px;opacity:.85'>" + small + "</small>" : "");
    layer.appendChild(el);
    requestAnimationFrame(function () {
      el.style.transform = "translate(-50%,-160%)";
      el.style.opacity = "0";
    });
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 1250);
  }

  /* ==================== 田园场景（陪伴模式的第二个场景） ==================== */
  var sceneOn = false;
  function farmSceneApi() {
    return {
      on: sceneOn,
      enter: function () {
        if (this.on) return; this.on = true; sceneOn = true;
        var list = myFields();
        var f = list[0] || null;
        var p = f ? cellPos(f.cell) : { x: PLOT_CX, z: PLOT_CZ };
        flyTo(p.x, 1.0, p.z, 13, .28, .38, 1000);
        if (window.CharsV3 && CharsV3.walkTo) CharsV3.walkTo(p.x + 1.6, p.z + 1.6);
      },
      leave: function () { this.on = false; sceneOn = false; },
      pose: function (st) {
        if (!this.on) return;
        if (window.CharsV3 && CharsV3.poseNow) CharsV3.poseNow(st === "game" ? "stand" : st === "sit" ? "stand" : "stand");
      },
      progress: function () { },
      startReward: function () { if (window.CharsV3 && CharsV3.celebrate) CharsV3.celebrate(); },
      showPot: function () { },
      cheer: function () { if (window.CharsV3 && CharsV3.celebrate) CharsV3.celebrate(); }
    };
  }

  /* ==================== 对外的接口（面板 farm-ui.js 靠这个） ==================== */
  function api() {
    return {
      sync: sync,
      work: farmWork,
      pop: pop,
      pickSite: pickSite,
      stopPick: stopPick,
      // M5 第 3 步 · C 轮：农场商店
      pickSpot: pickSpot,
      shopMode: shopMode,
      shopFree: shopFree,
      placeSpot: placeSpot,
      collectSpot: collectSpot,
      syncShop: syncShop,
      focusShop: function () {
        if (window.IslandV3 && IslandV3.look) IslandV3.look([PLOT_CX, 1.6, PLOT.z1 + 1.3], 18, 0, 0.12);
      },
      burst: burst,
      cellPos: cellPos,
      cellIndex: cellIndex,
      tillable: tillableCells,
      // 田片区所有格子 + 每格现在的状态（家园面板「田地」层的预览用）
      plots: function () {
        var out = [];
        for (var k = 0; k < COLS * ROWS; k++) {
          var i = BASE + k, p = cellPos(i), f = fieldAt(i), st = "empty";
          if (f && f.crop) st = f.crop.ready ? "ready" : (f.crop.stage >= 2 ? "grow" : "sprout");
          out.push({ cell: i, x: p.x, z: p.z, state: st });
        }
        return out;
      },
      project: project,
      // M5 第 3 步 · 田地和农具：手动摆一件农具（这一步不进商店）
      placeTool: function (kind, cell) { return placeTool(kind, cell); },
      toolPos: function (cell) { return toolPos(cell); },
      toolCount: function () { return toolObjs.length; },
      spot: function (id) {
        var f = window.Farm ? Farm.fieldById(id) : null;
        if (!f) return null;
        var p = cellPos(f.cell); if (!p) return null;
        return { x: p.x, y: 0, z: p.z };
      }
    };
  }

  /* ==================== 同步 ==================== */
  function sync() {
    if (!started) return;
    var list = myFields();
    rebuildSoil(list);
    syncWheat(list);
    syncShop();          // 商店买来的东西（刷新后也要恢复）
  }

  /* ==================== 真模型（谷仓/筒仓/围栏/动物） ====================
     进农田区才用动态 script 标签加载 js/scene/farm-models.js（不占首屏流量），
     摆好以后：
       · 算出被压住的田格子 → 开田高亮和点地开田跳过它们
       · 建筑和围栏登记进碰撞体表（WorldCollide 的现有接口，不改那个文件本身）→ 挡小人、挡镜头
     动物默认不摆（许可待确认，见 js/scene/farm-props.js 的文件头）。 */
  function stepProps() {
    if (!window.FarmProps) return;
    var rid = (window.WorldRegionsMgr && WorldRegionsMgr.current) ? WorldRegionsMgr.current() : null;
    var inFarm = (rid === 'farm');
    if (inFarm && !FarmProps.built()) {
      FarmProps.load(function () {
        if (!FarmProps.build(scene)) return;
        PROP_OCC = FarmProps.occupiedCells();
        if (window.WorldCollide) {
          FarmProps.colliders().forEach(function (c) {
            WorldCollide.addBox(c.x, c.z, c.hw, c.hd, c.rot, c.top, c.tag);
          });
        }
      });
    }
    FarmProps.setVisible(inFarm);
  }

  /* ==================== 启动 ==================== */
  function start() {
    if (started) return;
    var b = window.__bench;
    if (!b || !b.scene) return;
    started = true;
    scene = b.scene; cam = b.cam; renderer = b.renderer;

    fieldGroup = new T.Group();
    fieldGroup.name = "farm-v3";
    scene.add(fieldGroup);

    /* 这组不进 SSAO 的深度 / 法线预渲染（跟小猫立牌一个做法，参考 island-v3.js 的 aoSkip）。
       为什么：SSAO 按深度差算遮挡，**细长又贴地的物体**（农具的木柄、水壶嘴）
       在深度预渲染里会抖成一缕缕竖着的毛边，看着像重影 —— 那不是真投影，是 SSAO 的噪点。
       田块本身是平的，倒是没事；但它和农具挨着，一起排除更干净。
       注意：排除的是「预渲染」这一步，主画面照常画。 */
    aoSkipGrp = new T.Group();
    aoSkipGrp.name = "farm-aoskip";
    fieldGroup.add(aoSkipGrp);
    if (window.IslandV3 && IslandV3.aoSkip) IslandV3.aoSkip(aoSkipGrp);

    if (!fieldMat) fieldMat = new T.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: grad3() });
    if (!toolMat) toolMat = new T.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: grad3() });
    buildWheat();
    initParticles();
    restoreTools();
    rebuildTools();

    // 开田模式的高亮方块（只有一个，跟着光标走）
    hl = new T.Mesh(new T.BoxGeometry(CELL, .04, CELL),
      new T.MeshBasicMaterial({ color: 0x9be38a, transparent: true, opacity: .38, depthWrite: false }));
    hl.visible = false;
    hl.raycast = function () { };
    aoSkipGrp.add(hl);

    // 空地块的预览（浅色浅垄，和翻好的田同一份几何，只换顶点色）
    if (!fieldMat) fieldMat = new T.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: grad3() });
    hlPlot = new T.Mesh(fieldTemplateGeo(), fieldMat);
    hlPlot.castShadow = false; hlPlot.receiveShadow = true;
    edgeOf(hlPlot, 25);
    hlPlot.visible = false;
    hlPlot.raycast = function () { };
    aoSkipGrp.add(hlPlot);

    document.addEventListener("farm:change", sync);
    document.addEventListener("farm:stage", function (e) {
      var d = e.detail || {};
      var p = cellPos(d.cell);
      if (p) flashAt(p.x, p.z, d.stage === 2 ? 0xf2c14e : 0x9be38a);
      if (window.Sound) Sound.play("grow");
    });

    // 逻辑层只算「本岛」的田（别的世界存的田不占新岛的名额）
    if (window.Farm && Farm.setCellScope) Farm.setCellScope(mine);
    // 逻辑层也别在被谷仓 / 围栏压住的格子上开田（没登记的旧岛行为不变）
    if (window.Farm && Farm.setCellGuard) Farm.setCellGuard(function (cell) { return !hasProp(cell); });
    // 商店摆东西：这一格能不能放（占住 / 压着田 / 出界 → 不行）
    if (window.Farm && Farm.setPlaceGuard) Farm.setPlaceGuard(function (cell, model) { return shopSpotFree(model, cell); });

    sync();

    var last = now();
    (function loop() {
      requestAnimationFrame(loop);
      var t = now(), dt = Math.min(.05, (t - last) / 1000);
      last = t;
      stepTween(t);
      stepParticles(t, dt);
      stepFlashes(t);
      stepWheat(t);
      stepProps();
    })();
  }


  /* ==================== 商店（C 轮）====================
     摆东西用**道具格子表**（200000 起）：谷仓 4.8m 宽，1.75m 的开田格子塞不下。
     位置只存格子编号（逻辑层只认编号，不认识岛）；编号 → 坐标全在这里换算。
     位置规则（照 5.14 节的规矩）：
       - 空地、没被占住的格子才能放
       - 放不下的格子（占住 / 压着田 / 超出农场区）不可选
       - 放下那一刻才扣钱（扣钱在逻辑层 farm.js 里） */
  var SHOP_MODEL = null;      // 正在摆的模型 id
  var SHOP_CELLS = null;      // 这一款能放的格子（道具格子表）
  var SHOP_PLACED = {};       // 已经画出来的实例（存档里的 id → true）
  var shopHl = null;          // 摆放模式的高亮方块

  function shopSize(model) {
    var S = window.FARM_SIZES || {};
    var s = S[model] && S[model].size;
    return { hx: (s ? s[0] : 1) / 2, hz: (s ? s[2] : 1) / 2, h: s ? s[1] : 1 };
  }
  // 这一格能不能放这一款（道具格子表）
  function shopSpotFree(model, cell) {
    var g = (window.FarmProps ? FarmProps.grid() : null);
    if (!g) return false;
    var k = Math.round(cell) - g.pbase;
    if (k < 0 || k >= g.pcols * g.prows) return false;
    var c = k % g.pcols, r = Math.floor(k / g.pcols);
    return shopSpotFreeAt(model, g.px0 + (c + .5) * g.pcell, g.pz0 + (r + .5) * g.pcell);
  }
  // 这个模型放在 (cx,cz) 行不行：压着田没有 / 和已占的格子撞上没有
  function shopSpotFreeAt(model, cx, cz) {
    var g = (window.FarmProps ? FarmProps.grid() : null);
    if (!g) return false;
    var sz = shopSize(model);
    var occ = FarmProps.occupiedPropCells();
    // 压着的田
    var fs = (FIELD_SIZE || 1.15) / 2;
    var list = myFields();
    for (var i = 0; i < list.length; i++) {
      var fp = cellPos(list[i].cell);
      if (!fp) continue;
      if (Math.abs(cx - fp.x) < sz.hx + fs && Math.abs(cz - fp.z) < sz.hz + fs) return false;
    }
    // 和已占的格子（AABB 对 AABB）
    for (var n in occ) {
      var k = Number(n) - g.pbase;
      if (k < 0) continue;
      var c = k % g.pcols, r = Math.floor(k / g.pcols);
      var ox = g.px0 + (c + .5) * g.pcell, oz = g.pz0 + (r + .5) * g.pcell;
      if (Math.abs(cx - ox) < sz.hx + g.pcell / 2 && Math.abs(cz - oz) < sz.hz + g.pcell / 2) return false;
    }
    return true;
  }
  // 这一款能放在哪些格子
  function shopFree(model) {
    if (!window.FarmProps) return [];
    var g = FarmProps.grid(), out = [], sz = shopSize(model);
    var occ = FarmProps.occupiedPropCells();
    for (var r = 0; r < g.prows; r++) {
      for (var c = 0; c < g.pcols; c++) {
        var n = g.pbase + r * g.pcols + c;
        var cx = g.px0 + (c + .5) * g.pcell, cz = g.pz0 + (r + .5) * g.pcell;
        if (occ[n]) continue;
        if (!shopSpotFreeAt(model, cx, cz)) continue;
        out.push(n);
      }
    }
    return out;
  }
  // 进入摆放模式
  function pickSpot(model) {
    if (!window.FarmProps) return;
    SHOP_MODEL = model;
    SHOP_CELLS = shopFree(model);
    if (!shopHl) {
      shopHl = new T.Mesh(new T.BoxGeometry(CELL, .04, CELL),
        new T.MeshBasicMaterial({ color: 0x9be38a, transparent: true, opacity: .38, depthWrite: false }));
      shopHl.visible = false;
      shopHl.raycast = function () { };
      if (fieldGroup) fieldGroup.add(shopHl);
    }
    shopHl.visible = false;
  }
  function shopMode() { return !!SHOP_MODEL; }
  // 光标下的道具格（投影到道具格子表上）
  function shopCellAtScreen(cx, cy) {
    if (!window.FarmProps || !shopMode()) return -1;
    var g = FarmProps.grid();
    var best = -1, bd = 40 * 40;
    for (var r = 0; r < g.prows; r++) {
      for (var c = 0; c < g.pcols; c++) {
        var p = project(g.px0 + (c + .5) * g.pcell, .02, g.pz0 + (r + .5) * g.pcell);
        if (!p.ok) continue;
        var dx = p.x - cx, dy = p.y - cy;
        var d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = g.pbase + r * g.pcols + c; }
      }
    }
    return best;
  }
  function shopSpotOk(cell) {
    if (!SHOP_CELLS) return false;
    return SHOP_CELLS.indexOf(cell) >= 0;
  }
  // 放下 / 收起：逻辑层记账，画面跟着存档走
  function placeSpot(model, cell, rot) {
    var it = window.Farm ? Farm.placeItem(model, cell, rot) : null;
    if (it) syncShop();
    return it;
  }
  function collectSpot(itemId) {
    var it = window.Farm ? Farm.collectItem(itemId) : null;
    if (it) syncShop();
    return it;
  }
  // 画面和存档对齐：存档里有就画出来，存档里没有就收掉
  function syncShop() {
    if (!window.FarmProps || !window.Farm) return;
    var list = Farm.items();
    var have = {};
    list.forEach(function (it) { have[it.id] = true; });
    FarmProps.allPlaced().forEach(function (p) {
      if (p.id && !have[p.id]) { FarmProps.removeShop(p.model, p.id); delete SHOP_PLACED[p.id]; }
    });
    list.forEach(function (it) {
      if (SHOP_PLACED[it.id]) return;
      if (FarmProps.placeShop(it.model, it.id, it.cell, it.rot)) SHOP_PLACED[it.id] = true;
    });
  }

  /* ==================== 对外 ==================== */
  window.FarmV3 = {
    start: start,
    api: api,
    sceneApi: farmSceneApi,
    // 面板 / 小人 / 点击处理用得到的小工具
    picking: function () { return picking; },
    pickAt: pickAt,
    // C 轮：商店摆放模式
    shopMode: shopMode,
    hoverAt: hoverAt,
    stopPick: stopPick,
    noRoom: noRoom,
    cellIndex: cellIndex,
    cellPos: cellPos,
    // 格子表：道具格子表（farm-props.js）和开田格子表靠它对得上
    grid: function () { return { x0: X0, z0: Z0, cell: CELL, cols: COLS, rows: ROWS, base: BASE }; },
    mine: mine,
    // 小人进农田区时站的位置（田片区南边，离田近）。
    // 镜头永远跟着小人走：他站在田的**南边**，镜头就落在他身后往北看 ——
    // 正好把整片田收进画面。站反了就只能看见土路和树。
    personSpot: function () { return { x: PLOT_CX, z: PLOT.z1 + 1.3 }; },
    // 田片区的矩形（区域内容模块用它来不长草、铺泥地）
    plotRect: function () { return { x0: PLOT.x0, z0: PLOT.z0, x1: PLOT.x1, z1: PLOT.z1 }; },
    // 小人在农田区里能走的地方
    zone: function () { return ZONE; },
    // 这块地能不能站人（田上不行）
    blocks: function (x, z) {
      var list = myFields();
      for (var i = 0; i < list.length; i++) {
        var p = cellPos(list[i].cell);
        if (!p) continue;
        if (Math.abs(x - p.x) < FIELD_SIZE / 2 + .25 && Math.abs(z - p.z) < FIELD_SIZE / 2 + .25) return true;
      }
      // 农具也占着地方：小人不该从农具中间穿过去
      for (var t = 0; t < toolObjs.length; t++) {
        var q = toolPos(toolObjs[t].cell); if (!q) continue;
        if (Math.abs(x - q.x) < .35 && Math.abs(z - q.z) < .35) return true;
      }
      // 建筑和围栏也占着地方（动物不占）
      if (window.FarmProps && FarmProps.blocksPoint && FarmProps.blocksPoint(x, z)) return true;
      return false;
    },
    // 画面上点到哪块田了（点田 = 播种 / 收割）
    hitField: function (cx, cy) {
      var list = myFields();
      if (!list.length) return null;
      var best = null, bd = 34 * 34;
      list.forEach(function (f) {
        var p = cellPos(f.cell); if (!p) return;
        var pr = project(p.x, .25, p.z);
        if (!pr.ok) return;
        var dx = pr.x - cx, dy = pr.y - cy;
        var d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = f.id; }
      });
      return best;
    },
    // 调试用
    stats: function () {
      return { fields: myFields().length, tillable: tillableCells().length, wheat: wheat.map(function (m) { return m ? m.count : 0; }) };
    }
  };
})();