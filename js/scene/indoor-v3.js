/*
 * M5 室内小屋
 *   第 1 步：门口触发 + 进屋 / 出屋转场（已完成）
 *   第 1a 步（这一版）：正式房间 + 室内碰撞表 + 360° 相机 + 近墙整面淡出
 *   第 1b 步：屋里能走动（点地面走过去，家具和墙挡路）  ← 还没做
 *   第 3 步：书桌专注区（deskApi 真实现）              ← 还没做
 *
 * 进屋 / 出屋这条流程（第 1 步就有的）：
 *   · 小人走到小屋门口 → 门口出现「小屋 · 进去坐坐」→ 点它 → 走到门口 → 淡出 → 切室内 → 淡入
 *   · 屋里点「出去」→ 淡出 → 切回室外 → 淡入 → 小人站在小屋门口
 *
 * 室内是**独立场景**（不是室外场景里的一块区域），理由三条：
 *   1. 室外峰值 draw call 已经贴线（house2 = 210，正好是预算上限）；
 *      室内再塞进同一个场景，要么镇子继续渲染（超预算），要么把镇子整个藏掉（那其实就是手工做场景切换）。
 *   2. 室外的雾（暖粉 #F2DCCB）、太阳位置、色调映射是给一整座岛调的；室内要单独一套。
 *   3. 小人的落地高度用室外地形函数 groundY()（农田还下沉 0.22），室内地板是平的，坐标体系不成立。
 *   —— 详细方案见 交接文档-新岛.md 5.18。
 *
 * 渲染：沿用室外那条 EffectComposer，只把 RenderPass（和 SSAOPass）的 scene / camera 换成室内的，
 * 所以色调映射、泛光、暗角跟室外完全一致 —— 换场景不等于换画面风格。
 *
 * 相机（1a 新增）：
 *   室内自己有一套轨道相机：绕着**小人**转，方向不限（360°），俯仰夹在 5°~72°，距离夹在 1.3~5.6m。
 *   手势不重写：还是 js/world/gesture.js 那套。进屋时把 WorldGesture.bind 到室内这套参数上，
 *   出屋再 bind 回室外（岛那边为此加了个 IslandV3.gestureApi()，只是把手势参数表露出来）。
 *   室内相机的 near / far 跟室外一样（0.5 / 1200）→ SSAO 的深度阈值一个字都不用改。
 *
 * 墙（1a 新增）：
 *   四面墙各自一份材质副本（art-spec 的 matFlat 是按颜色缓存的，所以必须 clone 一份才动得了）。
 *   挡在「人 → 镜头」之间的那面墙整面淡出（opacity 1→0 过渡，淡完直接不画）。
 *   墙、窗框、门、踢脚线、墙上的画都在各自的墙组里 → 墙淡出的时候窗框一起淡，不会剩个空框。
 *   墙不投影（不然屋里的地板会被自己的墙挡出一大片阴影），家具照常投影。
 *
 * 房间里的东西全是 art-spec 现成的方块材质拼的（matWood / matFlat / mat），
 * **没有新增任何美术资源**，art-spec.js 一个字没改。
 */
window.IndoorV3 = (function () {
  var T = window.THREE;
  var A = window.ArtSpec;

  var DEG = Math.PI / 180;
  var GHOST = .15;          // 挡路的那面墙淡到这个透明度（不是 0 —— 0 会露出背后的空洞）
  var FADE_MS = 300;          // 淡出 / 淡入各 300ms（合起来 0.6s，在 0.5~0.8s 里）
  var NOOP = function () {};   // 空回调（排队用，不能是 null —— falsy 就把排队记录抹了）
  var NEAR = 2.2;             // 离门口多近算「在门口」（米）

  /* ==================== 房间尺寸（屋里唯一的真相） ====================
     墙、门、窗、家具、碰撞盒、能不能站，全按这几组数来。改一处，下面全跟着动。 */
  var ROOM = {
    x0: -3.8, x1: 3.8,        // 屋内地面左右
    z0: -3.3, z1: 3.3,        // 屋内地面前后
    wallT: .16, wallH: 2.9,
    win: { x0: .75, x1: 2.25, y0: 1.05, y1: 2.05 },   // 后墙（-z）上的窗
    doorX: -2.0,             // 前墙（+z）上的门
    enter: { x: -1.2, z: 1.2 }                       // 进来以后站的地方（门里两步）
  };
  /* 能站人的范围：离墙留出小人半个身子 */
  var BOUNDS = { x0: -3.42, x1: 3.42, z0: -2.92, z1: 2.92 };
  var BOXES = [];            // 家具碰撞盒 {x0,x1,z0,z1}
  var WALLS = [];            // 四面墙：{ group, mats:[{m,base}], axis, pos, a0, a1, y1, op, target }

  /* 室内相机：绕着小人转 */
  var ICAM = { th: .45, ph: .46, d: 4.2, tx: 0, ty: 1.05, tz: 0, free: false };
  var ILIM = { dMin: 1.5, dMax: 6.5, phMin: 5, phMax: 72, fov: 55 };

  var S = {
    started: false,
    on: false,                // 现在是不是在屋里
    busy: false,              // 转场中（别重复触发）
    scene: null, cam: null,
    rp: null, ssao: null, tilt: null,
    outScene: null, outCam: null,
    fade: null, doorEl: null, noticeEl: null,
    near: false,
    pendingExit: null,        // 转场中点的「出去」：排队，等这一轮转场结束再执行
    savedCam: null            // 进屋前室外的相机状态（出屋还原）
  };

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function T_(k, p) {
    if (window.IndoorI18n) return IndoorI18n.t(k, p);
    if (window.I18n) return I18n.t(k, p);
    return k;
  }

  /* ---------- 门口：小屋门前的位置（数据源：WorldHome） ---------- */
  function door() {
    var h = window.WorldHome && WorldHome.HOME;
    if (!h || !h.door) return null;
    return { x: h.door.x, z: h.door.z, rot: (h.house ? (h.house.rot || 0) : 0) };
  }

  /* ==================== 房间 ==================== */
  function bx(g, w, h, d, mat, x, y, z, cast) {
    return A.add(g, new T.BoxGeometry(w, h, d), mat, x, y, z, cast);
  }
  function hit(x0, x1, z0, z1) { BOXES.push({ x0: x0, x1: x1, z0: z0, z1: z1 }); }

  /* ---------- 轮廓线：和室外同一种（#1b2133 / 0.7）----------
     规则照抄 island3d.js 的 edgeAngle()：方块 25°、圆柱/圆锥/圆环 40°、拉伸体 30°，
     球（叶子、灯泡）不画 —— 圆形的东西不描边，不然会多出一圈硬邦邦的多边形。
     每块几何体按自己的规则算边 → 变换到组的坐标 → 按材质合并成一个 LineSegments，
     所以一份材质只多 1 个 draw call（不是每个零件一条线）。
     线不投影、不挡点选。 */
  var EDGE = new T.LineBasicMaterial({ color: 0x1b2133, transparent: true, opacity: .7 });

  function edgeAngle(geo) {
    var t = geo.type;
    if (t === "BoxGeometry" || t === "BoxBufferGeometry") return 25;
    if (/Cylinder|Cone|Torus/.test(t)) return 40;
    if (/Extrude/.test(t)) return 30;
    return 0;                                  // 球：不描边
  }

  function relMatrix(o, root) {               // 和 art-spec 合并时用的是同一套算法
    var m = new T.Matrix4().copy(o.matrix);
    var p = o.parent;
    while (p && p !== root) { m.premultiply(p.matrix); p = p.parent; }
    return m;
  }

  function addOutlines(group) {
    group.updateMatrixWorld(true);
    var buckets = {}, order = [];
    group.traverse(function (o) {
      if (!o.isMesh) return;
      var th = edgeAngle(o.geometry);
      if (!th) return;
      var eg = new T.EdgesGeometry(o.geometry, th);
      if (!eg.attributes.position || !eg.attributes.position.count) { eg.dispose(); return; }
      eg.applyMatrix4(relMatrix(o, group));
      var k = o.material.uuid;
      if (!buckets[k]) { buckets[k] = { geos: [] }; order.push(k); }
      buckets[k].geos.push(eg);
    });
    order.forEach(function (k) {
      var b = buckets[k], geo = null;
      try { geo = T.BufferGeometryUtils.mergeBufferGeometries(b.geos, false); } catch (err) { geo = null; }
      b.geos.forEach(function (gg) { gg.dispose(); });
      if (!geo) return;
      var l = new T.LineSegments(geo, EDGE);
      l.raycast = function () {};              // 线不挡点选
      l.castShadow = l.receiveShadow = false;
      group.add(l);
    });
  }

  /* ---------- 墙：每面墙一份材质副本（淡出时只动自己那面） ---------- */
  function wallMats() {
    return {
      wall: A.matFlat(A.PAL.wallCream, .95).clone(),
      trim: A.matFlat(A.PAL.fence, .88).clone(),
      wood: A.matFlat(A.PAL.woodDark, .9).clone(),
      coral: A.matFlat(A.PAL.flowerCoral, .9).clone(),
      teal: A.matFlat(A.PAL.doorTeal, .88).clone(),
      mustard: A.matFlat(A.PAL.doorMustard, .4).clone(),
      rug: A.matFlat(A.PAL.path4, .95).clone(),
      // 窗玻璃：给一点暖光（屋里要暖，窗是屋里唯一的「外面」，偏蓝会显冷）
      glass: A.mat(A.PAL.glassDay, { rough: .35, ei: .32, emissive: 0xffdcae, transparent: true, opacity: .55 }).clone(),
      // —— 小屋这一版新增的墙上材料（每面墙一份副本，淡出时各自独立）——
      white: A.matFlat(A.PAL.wallWhite, .92).clone(),      // 挂钟表盘 / 架上的小罐
      pink: A.matFlat(A.PAL.wallPink, .95).clone(),        // 窗帘
      amber: A.matFlat(A.PAL.doorMustard, .9).clone(),      // 不透明的琥珀色（灯罩、纸条）
      glow: A.mat(0xfff2d2, { rough: .5, ei: .95, emissive: 0xffc878 }).clone()   // 暖色小灯串
    };
  }
  // 墙上的材质统一设成 transparent：opacity 要能逐帧改（改了还不用重编译 shader）
  function prepMat(m) {
    m.transparent = true;
    m.depthWrite = true;
    return m;
  }
  function collectMats(group) {
    var out = [];
    group.traverse(function (o) {
      if (!o.isMesh || !o.material) return;
      var list = Array.isArray(o.material) ? o.material : [o.material];
      list.forEach(function (m) { out.push({ m: m, base: m.opacity == null ? 1 : m.opacity }); });
    });
    return out;
  }
  function regWall(group, axis, pos, a0, a1) {
    var mats = collectMats(group);
    mats.forEach(function (e) { prepMat(e.m); });
    A.mergeByMaterial(group, { allowTransparent: true });
    // 合并以后再收一次材质（合并只换网格，材质还是那几份）
    var w = { group: group, mats: mats, axis: axis, pos: pos, a0: a0, a1: a1, y1: ROOM.wallH, op: 1, target: 1 };
    WALLS.push(w);
    return w;
  }

  /* —— 后墙（-z）：中间开一个窗 —— */
  function buildWallN() {
    var R = ROOM, t = R.wallT, H = R.wallH, m = wallMats();
    var g = new T.Group();
    var nz = R.z0 - t / 2;
    [[R.x0 - t, R.win.x0], [R.win.x1, R.x1 + t]].forEach(function (s) {
      bx(g, s[1] - s[0], H, t, m.wall, (s[0] + s[1]) / 2, H / 2, nz, false);
    });
    var ww = R.win.x1 - R.win.x0, wcx = (R.win.x0 + R.win.x1) / 2, wcy = (R.win.y0 + R.win.y1) / 2;
    bx(g, ww, R.win.y0, t, m.wall, wcx, R.win.y0 / 2, nz, false);
    bx(g, ww, H - R.win.y1, t, m.wall, wcx, (H + R.win.y1) / 2, nz, false);
    // 窗框 + 玻璃 + 窗台
    bx(g, ww + .2, .1, .1, m.trim, wcx, R.win.y0, R.z0 + .04, false);
    bx(g, ww + .2, .1, .1, m.trim, wcx, R.win.y1, R.z0 + .04, false);
    bx(g, .1, R.win.y1 - R.win.y0 + .1, .1, m.trim, R.win.x0, wcy, R.z0 + .04, false);
    bx(g, .1, R.win.y1 - R.win.y0 + .1, .1, m.trim, R.win.x1, wcy, R.z0 + .04, false);
    bx(g, .05, R.win.y1 - R.win.y0, .06, m.trim, wcx, wcy, R.z0 + .04, false);
    var glass = bx(g, ww, R.win.y1 - R.win.y0, .03, m.glass, wcx, wcy, nz, false);
    glass.receiveShadow = false;
    bx(g, ww + .34, .09, .26, m.trim, wcx, R.win.y0 - .06, R.z0 + .1, false);
    // 墙上的画
    bx(g, .9, .7, .05, m.wood, -.7, 1.8, R.z0 + .03, false);
    bx(g, .72, .52, .06, m.coral, -.7, 1.8, R.z0 + .07, false);
    /* —— 窗帘（窗两侧各一片）+ 窗帘杆 ——
       三条竖褶做出布的起伏，比一块平板像窗帘。帘子挡在玻璃前面一点点。 */
    var rodY = R.win.y1 + .18, rodW = ww + 1.0;
    bx(g, rodW, .045, .045, m.wood, wcx, rodY, R.z0 + .17, false);
    [[R.win.x0 - .32], [R.win.x1 + .02]].forEach(function (c) {
      for (var i = 0; i < 3; i++) {
        bx(g, .10, 1.32, .11 + (i === 1 ? .035 : 0), m.pink,
          c[0] + i * .105, 1.56, R.z0 + .16, false);
      }
    });
    /* —— 软木板（窗右边，专注区那块）——
       板是软木色（path4），上下压一条深木条，板上钉几张小纸条。 */
    bx(g, .85, .85, .045, m.rug, 3.14, 1.62, R.z0 + .035, false);
    bx(g, .91, .05, .06, m.wood, 3.14, 2.06, R.z0 + .045, false);
    bx(g, .91, .05, .06, m.wood, 3.14, 1.18, R.z0 + .045, false);
    [[2.90, 1.80, m.coral, .1], [3.24, 1.70, m.amber, -.16],
    [3.03, 1.42, m.teal, .07], [3.34, 1.44, m.coral, -.22]].forEach(function (n) {
      var note = bx(g, .15, .19, .012, n[2], n[0], n[1], R.z0 + .07, false);
      note.rotation.z = n[3];
    });
    // 踢脚线
    bx(g, R.x1 - R.x0, .16, .06, m.trim, 0, .08, R.z0 + .03, false);
    regWall(g, 'z', nz, R.x0 - t, R.x1 + t);
    return g;
  }

  /* —— 前墙（+z）：中间是门 —— */
  function buildWallS() {
    var R = ROOM, t = R.wallT, H = R.wallH, m = wallMats();
    var g = new T.Group();
    var sz = R.z1 + t / 2;
    var dw = 1.12, dl = R.doorX - dw / 2, dr = R.doorX + dw / 2, dh = 2.02;
    bx(g, (R.x0 - t) - dl, H, t, m.wall, ((R.x0 - t) + dl) / 2, H / 2, sz, false);
    bx(g, dr - (R.x1 + t), H, t, m.wall, (dr + (R.x1 + t)) / 2, H / 2, sz, false);
    bx(g, dw, H - dh, t, m.wall, R.doorX, (H + dh) / 2, sz, false);
    // 门（关着的那扇）+ 门框 + 门把手 + 门口地垫
    bx(g, dw, dh, .07, m.teal, R.doorX, dh / 2, R.z1 + .05, false);
    bx(g, .1, dh + .08, .1, m.trim, R.doorX - dw / 2 - .05, (dh + .08) / 2, R.z1 + .03, false);
    bx(g, .1, dh + .08, .1, m.trim, R.doorX + dw / 2 + .05, (dh + .08) / 2, R.z1 + .03, false);
    bx(g, dw + .2, .1, .1, m.trim, R.doorX, dh + .05, R.z1 + .03, false);
    bx(g, .08, .08, .08, m.mustard, R.doorX + .42, 1.02, R.z1 + .11, false);
    bx(g, 1.2, .04, .55, m.rug, R.doorX, .02, R.z1 - .42, false);
    /* —— 墙上置物架（门右边，陪伴区上方）——
       一块搁板 + 两个托架 + 架上的小东西（书、小罐、一只小瓶）。 */
    var shy = 1.68, shx = .95, shz = R.z1 - .11;
    bx(g, 1.30, .05, .22, m.wood, shx, shy, shz, false);
    bx(g, .06, .17, .16, m.wood, shx - .52, shy - .10, shz, false);
    bx(g, .06, .17, .16, m.wood, shx + .52, shy - .10, shz, false);
    bx(g, .10, .26, .16, m.coral, shx - .44, shy + .155, shz, false);
    bx(g, .085, .22, .16, m.teal, shx - .31, shy + .135, shz, false);
    bx(g, .13, .19, .13, m.white, shx - .09, shy + .12, shz, false);
    bx(g, .11, .21, .11, m.amber, shx + .16, shy + .13, shz, false);
    // 踢脚线
    bx(g, R.x1 - R.x0, .16, .06, m.trim, 0, .08, R.z1 - .03, false);
    regWall(g, 'z', sz, R.x0 - t, R.x1 + t);
    return g;
  }

  /* —— 左墙（-x）—— */
  function buildWallW() {
    var R = ROOM, t = R.wallT, H = R.wallH, m = wallMats();
    var g = new T.Group();
    var wx = R.x0 - t / 2;
    bx(g, t, H, R.z1 - R.z0 + t, m.wall, wx, H / 2, 0, false);
    bx(g, .06, .16, R.z1 - R.z0, m.trim, R.x0 + .03, .08, 0, false);
    /* —— 挂画（床上方）—— */
    bx(g, .05, .58, .74, m.wood, R.x0 + .035, 1.60, -1.75, false);
    bx(g, .07, .44, .60, m.teal, R.x0 + .045, 1.60, -1.75, false);
    bx(g, .09, .17, .23, m.coral, R.x0 + .05, 1.53, -1.68, false);
    /* —— 墙上的一串暖色小灯（休息区）——
       一条下垂的细线（深木色）+ 一串小灯泡（自发光暖黄）。
       灯泡只是「看起来是亮的」，不额外加光源（屋里最多两盏暖色点光源）。 */
    var LP = [], li, lu, lz, ly;
    for (li = 0; li <= 8; li++) {
      lu = li / 8;
      lz = -3.05 + lu * 2.35;
      ly = 2.42 - .30 * Math.sin(lu * Math.PI);
      LP.push([R.x0 + .18, ly, lz]);
    }
    function strut(a, b, w, mat) {
      var dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      var len = Math.hypot(dx, dy, dz);
      var mm = A.add(g, new T.BoxGeometry(w, len, w), mat,
        (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, false);
      mm.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(dx, dy, dz).normalize());
      return mm;
    }
    for (li = 0; li < LP.length - 1; li++) strut(LP[li], LP[li + 1], .022, m.wood);
    for (li = 0; li < LP.length; li++) {
      var bl = A.add(g, new T.SphereGeometry(.05, 10, 8), m.glow, LP[li][0] + .03, LP[li][1] - .08, LP[li][2], false);
      bl.scale.set(1, 1.25, 1);
    }
    regWall(g, 'x', wx, R.z0 - t, R.z1 + t);
    return g;
  }

  /* —— 右墙（+x）—— */
  function buildWallE() {
    var R = ROOM, t = R.wallT, H = R.wallH, m = wallMats();
    var g = new T.Group();
    var wx = R.x1 + t / 2;
    bx(g, t, H, R.z1 - R.z0 + t, m.wall, wx, H / 2, 0, false);
    bx(g, .06, .16, R.z1 - R.z0, m.trim, R.x1 - .03, .08, 0, false);
    /* —— 挂钟（沙发正上方）—— */
    var kx = R.x1 - .07, ky = 2.02, kz = .30;
    var kb = A.add(g, new T.CylinderGeometry(.17, .17, .07, 24), m.wood, kx, ky, kz, false);
    kb.rotation.z = Math.PI / 2;
    var kf = A.add(g, new T.CylinderGeometry(.145, .145, .085, 24), m.white, kx - .012, ky, kz, false);
    kf.rotation.z = Math.PI / 2;
    var khg = new T.BoxGeometry(.022, .10, .016); khg.translate(0, .05, 0);
    var kh1 = A.add(g, khg, m.coral, kx - .058, ky, kz, false); kh1.rotation.x = .75;
    var khg2 = new T.BoxGeometry(.018, .14, .013); khg2.translate(0, .07, 0);
    var kh2 = A.add(g, khg2, m.coral, kx - .058, ky, kz, false); kh2.rotation.x = -.45;
    regWall(g, 'x', wx, R.z0 - t, R.z1 + t);
    return g;
  }

  /* ==================== 家具位置表（下一步做室内走路 / 碰撞直接用） ====================
     屋里每一件家具都登记在这张表里：id、分区、名字、中心点、尺寸（宽 x 深 x 高）、占位盒。
     尺寸按屋里的小人身高校准 —— 小人实高 1.69m（chibi 本体 0.84 × 场景缩放 2.0）：
       床   长 3.00 = 1.78 × 身高   宽 2.35 = 1.39 × 身高
       桌   高 0.76 = 0.45 × 身高   椅 座高 0.44 = 0.26 × 身高
       沙发 坐高 0.44 / 背高 0.88   书架 高 1.55   绿植 高 1.50
     坐标：x 左右（-3.8 左墙 / 3.8 右墙），z 前后（-3.3 后墙 = 窗 / 3.3 前墙 = 门）。
     box 是「占位盒」：下一步做室内碰撞时直接拿去当挡路矩形。
     这一版只登记、不做碰撞逻辑（碰撞是下一步的事）。 */
  var FURN = [];
  function reg(id, zone, name, cx, cz, w, d, h, box, note) {
    FURN.push({ id: id, zone: zone, name: name, c: [cx, cz], size: [w, d, h], box: box, note: note || "" });
    if (box) hit(box[0], box[1], box[2], box[3]);
  }

  /* 家具用的材质：全部沿用 art-spec 的色板 / 木纹贴图，不新增任何美术资源。
     同一件东西共用同一份材质实例 —— 合并之后一份材质 = 1 个 draw call。 */
  function furnMats() {
    return {
      floor: A.matWood(5, false),           // 木地板
      wood: A.matWood(2, true),             // 深木：床架 / 桌腿 / 椅 / 柜 / 书架 / 茶几
      woodL: A.matWood(1, false),           // 浅木：桌面 / 层板
      white: A.matFlat(A.PAL.wallWhite, .92),
      cream: A.matFlat(A.PAL.wallCream, .95),
      pink: A.matFlat(A.PAL.wallPink, .95),
      amber: A.matFlat(A.PAL.doorMustard, .9),
      coral: A.matFlat(A.PAL.flowerCoral, .9),
      clay: A.matFlat(A.PAL.roofClay, .9),
      teal: A.matFlat(A.PAL.doorTeal, .88),
      leaf: A.matFlat(A.PAL.leafMid, .9),
      leaf2: A.matFlat(A.PAL.leafTop, .9),
      soil: A.matFlat(A.PAL.soil, .95),
      lamp: A.mat(0xfff2d2, { rough: .55, ei: .95, emissive: 0xffc878 }),   // 灯泡（暖）
      screen: A.mat(0xd8ecf6, { rough: .35, ei: .8, emissive: 0x8ec4dc })   // 笔记本屏幕
    };
  }

  /* —— 家具（不进墙组，不参与淡出） —— */
  function buildFurniture() {
    var R = ROOM, W = R.x1 - R.x0, D = R.z1 - R.z0;
    var g = new T.Group();
    var m = furnMats();

    /* ---------- 地板 ---------- */
    var floor = bx(g, W + R.wallT * 2, .18, D + R.wallT, m.floor, 0, -.09, 0, false);
    floor.receiveShadow = true;
    reg("floor", "shell", "木地板", 0, 0, W, D, .18, null, "整块地板，不挡路");

    /* ================= 休息区（左后角） =================
       大床：长 3.00 × 宽 2.35（1.78 / 1.39 倍身高），床头贴后墙。 */
    var bedX0 = -3.72, bedX1 = -1.37, bedZ0 = -3.22, bedZ1 = -0.22;
    var bcx = (bedX0 + bedX1) / 2, bcz = (bedZ0 + bedZ1) / 2;
    bx(g, 2.35, .30, 3.00, m.wood, bcx, .15, bcz, true);                  // 床架
    bx(g, 2.39, .82, .10, m.wood, bcx, .41, bedZ0 - .05, true);           // 床头板
    bx(g, 2.27, .22, 2.90, m.white, bcx, .41, bcz + .03, true);           // 床垫
    bx(g, 2.31, .13, 1.92, m.pink, bcx, .58, -1.30, true);                // 被子
    bx(g, 2.31, .07, .34, m.coral, bcx, .69, bedZ1 - .40, true);          // 床尾搭毯
    bx(g, .66, .15, .42, m.white, bcx - .52, .60, bedZ0 + .33, true);     // 枕头 ×2
    bx(g, .66, .15, .42, m.white, bcx + .52, .60, bedZ0 + .33, true);
    reg("bed", "rest", "大床", bcx, bcz, 2.35, 3.00, .70,
      [bedX0, bedX1, bedZ0, bedZ1], "床头贴后墙；长 1.78×身高 / 宽 1.39×身高");

    // 床头柜（床左边）
    var nx = -1.02, nz = -2.86;
    bx(g, .50, .50, .48, m.wood, nx, .25, nz, true);
    bx(g, .54, .05, .52, m.woodL, nx, .545, nz, true);
    bx(g, .42, .03, .02, m.amber, nx, .42, nz + .245, false);
    bx(g, .18, .04, .24, m.coral, nx - .08, .59, nz, false);              // 床头的小书
    bx(g, .09, .12, .09, m.white, nx + .16, .63, nz, false);              // 小杯子
    reg("nightstand", "rest", "床头柜", nx, nz, .54, .52, .57,
      [nx - .27, nx + .27, nz - .26, nz + .26], "床左侧，上面一本小书 + 一个杯子");

    // 拖鞋（床边地上：踩得到，但不挡走路，不进碰撞表）
    [[-1.18, -1.42, .18], [-1.00, -1.63, -.12]].forEach(function (s) {
      var sg = new T.Group(); sg.position.set(s[0], 0, s[1]); sg.rotation.y = s[2]; g.add(sg);
      A.add(sg, new T.BoxGeometry(.13, .022, .26), m.amber, 0, .011, 0, false);
      var tp = A.add(sg, new T.SphereGeometry(.065, 10, 8), m.amber, 0, .022, -.07, false);
      tp.scale.set(1, .75, .9);
    });

    /* ================= 专注区（后右，靠窗） ================= */
    // 书桌：1.70 宽 × 0.76 高 × 0.62 深，摆在窗正下方
    var dx = 1.50, dz = -2.92, dw = 1.70, dd = .62, dh = .76;
    bx(g, dw, .06, dd, m.woodL, dx, dh - .03, dz, true);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (p) {
      bx(g, .07, dh - .06, .07, m.wood, dx + p[0] * (dw / 2 - .10), (dh - .06) / 2, dz + p[1] * (dd / 2 - .09), true);
    });
    bx(g, .42, .30, .50, m.wood, dx + .56, .55, dz, true);                // 桌下抽屉柜
    reg("desk", "focus", "书桌", dx, dz, dw, dd, dh,
      [dx - dw / 2, dx + dw / 2, dz - dd / 2, dz + dd / 2], "窗正下方；桌面高 0.76 = 0.45×身高");

    // 椅子
    var chx = 1.50, chz = -2.12;
    bx(g, .44, .06, .44, m.woodL, chx, .44, chz, true);
    bx(g, .44, .42, .06, m.wood, chx, .66, chz + .19, true);
    [[-.17, -.17], [.17, -.17], [-.17, .17], [.17, .17]].forEach(function (p) {
      bx(g, .06, .44, .06, m.wood, chx + p[0], .22, chz + p[1], true);
    });
    reg("chair", "focus", "书桌椅", chx, chz, .46, .46, .87,
      [chx - .23, chx + .23, chz - .23, chz + .23], "坐高 0.44 = 0.26×身高");

    // 笔记本电脑（屏幕是点亮的暖白，白天工作也亮着）
    var lbx = 1.16, lbz = -2.94, lby = .76;
    bx(g, .36, .022, .25, m.teal, lbx, lby + .011, lbz, false);
    var lid = new T.Group(); lid.position.set(lbx, lby + .015, lbz - .10); lid.rotation.x = -.28; g.add(lid);
    A.add(lid, new T.BoxGeometry(.36, .24, .018), m.teal, 0, .12, 0, false);
    A.add(lid, new T.BoxGeometry(.32, .20, .006), m.screen, 0, .12, .012, false);

    // 台灯（暖色点光源 1：专注区）
    var lmx = 2.16, lmz = -3.02;
    A.add(g, new T.CylinderGeometry(.10, .11, .025, 16), m.wood, lmx, .7725, lmz, false);
    A.add(g, new T.CylinderGeometry(.014, .016, .30, 8), m.wood, lmx, .93, lmz, false);
    var shade = A.add(g, new T.CylinderGeometry(.045, .125, .17, 16, 1, true), m.amber, lmx, 1.10, lmz + .05, false);
    shade.rotation.x = .34;
    A.add(g, new T.SphereGeometry(.048, 10, 8), m.lamp, lmx, 1.055, lmz + .055, false);

    // 马克杯
    var mgx = .84, mgz = -2.76;
    A.add(g, new T.CylinderGeometry(.048, .042, .11, 16), m.white, mgx, .815, mgz, false);
    var rim = A.add(g, new T.TorusGeometry(.048, .006, 6, 16), m.white, mgx, .868, mgz, false);
    rim.rotation.x = Math.PI / 2;
    var handle = A.add(g, new T.TorusGeometry(.034, .007, 6, 14), m.coral, mgx + .052, .815, mgz, false);
    handle.rotation.y = Math.PI / 2;
    A.add(g, new T.CylinderGeometry(.040, .040, .006, 14), m.coral, mgx, .855, mgz, false);

    // 桌上小盆栽
    var px = .84, pz = -3.06;
    A.add(g, new T.CylinderGeometry(.062, .050, .085, 12), m.clay, px, .8025, pz, false);
    for (var pi = 0; pi < 4; pi++) {
      var pa = pi / 4 * Math.PI * 2 + .6;
      var lf = A.add(g, new T.SphereGeometry(.05, 8, 6), m.leaf,
        px + Math.cos(pa) * .042, .90 + (pi % 2) * .035, pz + Math.sin(pa) * .042, false);
      lf.scale.set(1.35, .72, 1.1);
      lf.rotation.z = Math.sin(pa) * .6; lf.rotation.x = Math.cos(pa) * .6;
    }

    // 书架（靠右墙，就在书桌旁边）
    var shx = 3.57, shz = -2.20, shd = .46, shl = 1.50, shh = 1.55;
    bx(g, shd, shh, .04, m.wood, shx, shh / 2, shz - shl / 2 + .02, true);   // 侧板 ×2
    bx(g, shd, shh, .04, m.wood, shx, shh / 2, shz + shl / 2 - .02, true);
    bx(g, .03, shh, shl, m.woodL, shx + shd / 2 - .015, shh / 2, shz, true);  // 背板贴墙
    [.05, .52, .99, 1.50].forEach(function (y) { bx(g, shd, .04, shl, m.woodL, shx, y, shz, true); });
    var bcols = [m.teal, m.amber, m.coral];
    [.07, .54, 1.01].forEach(function (y, si) {
      for (var bi = 0; bi < 9; bi++) {
        var bh = .24 + (bi % 3) * .05, bt = .045 + (bi % 2) * .022;
        bx(g, .19, bh, bt, bcols[(bi + si) % 3], 3.47, y + bh / 2 + .02, shz - shl / 2 + .17 + bi * .15, false);
      }
    });
    reg("bookshelf", "focus", "书架", shx, shz, shd, shl, shh,
      [shx - shd / 2, shx + shd / 2, shz - shl / 2, shz + shl / 2], "靠右墙，书桌旁边");

    /* ================= 陪伴区（前右角） ================= */
    // 圆地毯（只踩不挡路）
    var rgx = 1.15, rgz = 1.30;
    A.add(g, new T.CylinderGeometry(1.30, 1.30, .022, 40), m.cream, rgx, .011, rgz, false);
    var rgr = A.add(g, new T.TorusGeometry(1.255, .045, 8, 40), m.amber, rgx, .022, rgz, false);
    rgr.rotation.x = -Math.PI / 2;
    reg("rug", "buddy", "圆地毯", rgx, rgz, 2.60, 2.60, .022, null, "只踩不挡路，不进碰撞表");

    // 双人小沙发（靠右墙，脸朝屋里）
    var sfx = 3.35, sfz = 1.32;
    bx(g, .86, .30, 1.55, m.clay, sfx, .15, sfz, true);                     // 底座
    bx(g, .74, .14, .68, m.clay, 3.29, .37, sfz - .36, true);               // 坐垫 ×2
    bx(g, .74, .14, .68, m.clay, 3.29, .37, sfz + .36, true);
    bx(g, .18, .54, 1.55, m.clay, 3.71, .50, sfz, true);                    // 靠背
    bx(g, .86, .34, .16, m.clay, sfx, .47, sfz - .695, true);               // 扶手 ×2
    bx(g, .86, .34, .16, m.clay, sfx, .47, sfz + .695, true);
    var pil1 = bx(g, .34, .34, .12, m.amber, 3.55, .62, sfz - .38, false);   // 抱枕 ×2
    pil1.rotation.x = -.35; pil1.rotation.y = .12;
    var pil2 = bx(g, .32, .32, .12, m.coral, 3.55, .61, sfz + .40, false);
    pil2.rotation.x = -.30; pil2.rotation.y = -.15;
    reg("sofa", "buddy", "双人小沙发", sfx, sfz, .86, 1.55, .88,
      [2.90, 3.78, .50, 2.14], "靠右墙；坐高 0.44 / 背高 0.88");

    // 小茶几
    var tbx = 1.20, tbz = 1.32;
    bx(g, .95, .05, .55, m.woodL, tbx, .435, tbz, true);
    bx(g, .80, .03, .42, m.wood, tbx, .16, tbz, true);
    [[-.42, -.22], [.42, -.22], [-.42, .22], [.42, .22]].forEach(function (p) {
      bx(g, .06, .41, .06, m.wood, tbx + p[0], .205, tbz + p[1], true);
    });
    reg("coffee", "buddy", "小茶几", tbx, tbz, .95, .55, .46,
      [tbx - .475, tbx + .475, tbz - .275, tbz + .275], "地毯上");

    // 猫窝
    var cbx = 2.30, cbz = 2.58;
    A.add(g, new T.CylinderGeometry(.34, .28, .20, 20, 1, true), m.white, cbx, .10, cbz, true);
    A.add(g, new T.CylinderGeometry(.34, .34, .04, 20), m.white, cbx, .20, cbz, true);
    A.add(g, new T.CylinderGeometry(.27, .27, .07, 18), m.coral, cbx, .17, cbz, false);
    reg("catbed", "buddy", "猫窝", cbx, cbz, .68, .68, .24,
      [cbx - .34, cbx + .34, cbz - .34, cbz + .34], "小圆窝 + 一块垫子");

    // 落地灯（暖色点光源 2：陪伴区角落）
    var flx = 3.42, flz = 2.80;
    A.add(g, new T.CylinderGeometry(.19, .21, .04, 18), m.wood, flx, .02, flz, false);
    A.add(g, new T.CylinderGeometry(.022, .026, 1.34, 8), m.wood, flx, .69, flz, false);
    A.add(g, new T.CylinderGeometry(.20, .26, .30, 18, 1, true), m.amber, flx, 1.44, flz, false);
    A.add(g, new T.SphereGeometry(.07, 10, 8), m.lamp, flx, 1.40, flz, false);
    reg("floorlamp", "buddy", "落地灯", flx, flz, .42, .42, 1.60,
      [flx - .21, flx + .21, flz - .21, flz + .21], "暖色点光源 2（陪伴区角落）");

    /* ================= 玄关 / 角落 ================= */
    // 一株大绿植（前左角）
    var gx = -3.15, gz = 2.55;
    A.add(g, new T.CylinderGeometry(.30, .24, .40, 16), m.clay, gx, .20, gz, true);
    A.add(g, new T.CylinderGeometry(.315, .315, .05, 16), m.clay, gx, .405, gz, true);
    A.add(g, new T.CylinderGeometry(.26, .26, .03, 14), m.soil, gx, .40, gz, false);
    A.add(g, new T.CylinderGeometry(.028, .038, .72, 8), m.soil, gx, .76, gz, true);
    var LEAF = [
      [.00, .62, .00, 0, 0, 0], [.17, 1.00, .05, -.6, .4, .2], [-.16, 1.08, .10, .5, -.4, -.2],
      [.12, .86, -.15, .3, .6, -.3], [-.13, .92, -.13, -.4, -.5, .3], [.06, 1.26, .03, .1, .2, .1],
      [-.06, 1.32, -.04, -.1, -.2, -.1], [.19, .72, -.10, .7, .2, .5], [-.21, .74, .10, -.7, -.3, -.5],
      [.10, 1.44, .06, .2, .8, .2], [-.09, 1.40, -.07, -.2, -.7, -.2]
    ];
    LEAF.forEach(function (L, i) {
      var lf = A.add(g, new T.SphereGeometry(.19, 10, 8), i % 2 ? m.leaf2 : m.leaf,
        gx + L[0], L[1], gz + L[2], false);
      lf.scale.set(1.4, .26, .85);
      lf.rotation.set(L[3], L[4], L[5]);
    });
    reg("plant", "entry", "大绿植", gx, gz, .62, .62, 1.50,
      [gx - .31, gx + .31, gz - .31, gz + .31], "前左角，高 1.5");

    addOutlines(g);                          // 轮廓线（先算：合并后就没有原始几何体了）
    A.mergeByMaterial(g);
    /* 投影：只让「大件实木」投影（床 / 沙发 / 书架 / 桌 / 椅 / 花盆）。
       地毯、薄片、小物件一律不投 —— 屋里要干净，不能出现黑色三角形的脏影。
       合并之后每份材质只有一个网格，所以在这里统一按材质定 castShadow。 */
    var NO_CAST = [m.floor, m.cream, m.amber, m.coral, m.teal, m.leaf, m.leaf2, m.soil, m.lamp, m.screen];
    g.children.forEach(function (mm) {
      if (!mm.isMesh) return;
      mm.castShadow = NO_CAST.indexOf(mm.material) < 0;
      mm.receiveShadow = true;
    });
    return g;
  }

  function buildRoom() {
    BOXES.length = 0;
    WALLS.length = 0;
    FURN.length = 0;
    var root = new T.Group();
    root.add(buildWallN());
    root.add(buildWallS());
    root.add(buildWallW());
    root.add(buildWallE());
    root.add(buildFurniture());
    return root;
  }

  /* ---------- 室内相机 ----------
     far 从 1200 收到 60：屋里最大 7.6 米，镜头最远也只到 15 米左右，
     但 near/far 从 0.5/1200 变成 0.5/60 之后深度精度提升约 40 倍 ——
     SSAO 的深度比较不再被量化误差搞脏，墙面上不会糊出一块块脏斑。
     （原来的 0.5/1200 是照抄室外的，室外场景大才需要那么远的 far。） */
  function buildCam() {
    var c = new T.PerspectiveCamera(ILIM.fov, 1.6, .5, 60);
    c.position.set(0, 4, 6);
    c.lookAt(0, 1.05, 0);
    return c;
  }

  /* ---------- 灯光：屋里自己的 ----------
     整体暖色调：半球光暖白 + 一盏暖阳 + 一盏暖补光 + **两盏**暖色点光源
     （书桌上的台灯、陪伴区角落的落地灯 —— 屋里最多两盏点光源，就这两盏）。
     墙上那串暖色小灯只是「看起来是亮的」（自发光材质），不占光源名额。 */
  function buildLights(sc) {
    sc.add(new T.HemisphereLight(0xfff3de, 0x8a7a62, .58));
    var sun = new T.DirectionalLight(0xffe6c0, .95);
    sun.position.set(4.2, 7.2, 5.4);
    sun.target.position.set(-.5, 0, -.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -6; sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 6; sun.shadow.camera.bottom = -6;
    sun.shadow.camera.near = 1; sun.shadow.camera.far = 22;
    sun.shadow.bias = -.0012;
    sun.shadow.normalBias = .02;
    sc.add(sun); sc.add(sun.target);
    // 补光：从左后打过来，把休息区（床）那一侧的暗面提起来（原来偏冷，这里改成暖色）
    var fill = new T.DirectionalLight(0xffe3c0, .30);
    fill.position.set(-3.6, 2.8, -3.2);
    fill.target.position.set(0, 1, 0);
    sc.add(fill); sc.add(fill.target);
    // 暖色点光源 1：书桌上的台灯
    var deskLamp = new T.PointLight(0xffd9a0, .55, 2.8);
    deskLamp.position.set(2.16, 1.02, -2.98);
    sc.add(deskLamp);
    // 暖色点光源 2：陪伴区角落的落地灯
    var floorLamp = new T.PointLight(0xffd9a0, .60, 4.4);
    floorLamp.position.set(3.42, 1.40, 2.80);
    sc.add(floorLamp);
  }

  /* ==================== 墙的淡出 ====================
     人和镜头之间隔着一面墙 → 那面墙整面淡掉。
     判定：镜头到人的那条线段，穿过墙所在的那个平面时，落点落在墙的范围里、且高度没超过墙高。 */
  function blocks(w, t, c) {
    var tv = w.axis === 'x' ? t.x : t.z;
    var cv = w.axis === 'x' ? c.x : c.z;
    if ((tv - w.pos) * (cv - w.pos) >= 0) return false;   // 两边在同一侧 → 不挡
    var u = (w.pos - tv) / (cv - tv);
    if (u <= 0 || u >= 1) return false;
    var ot = w.axis === 'x' ? t.z : t.x;
    var oc = w.axis === 'x' ? c.z : c.x;
    var o = ot + (oc - ot) * u;
    if (o < w.a0 || o > w.a1) return false;
    var y = t.y + (c.y - t.y) * u;
    return y >= 0 && y <= w.y1;
  }
  function applyWall(w, v) {
    for (var i = 0; i < w.mats.length; i++) {
      var e = w.mats[i];
      e.m.opacity = e.base * v;
      // 墙淡成薄片以后就别再写深度了：不然它后面的玻璃 / 半透明件会被挡掉
      e.m.depthWrite = v > .9;
    }
    w.group.visible = true;
  }
  function updateWalls(dt) {
    if (!S.cam) return;
    var tgt = { x: ICAM.tx, y: ICAM.ty, z: ICAM.tz };
    var cam = S.cam.position;
    var k = Math.min(1, dt * 6);
    for (var i = 0; i < WALLS.length; i++) {
      var w = WALLS[i];
      w.target = blocks(w, tgt, cam) ? GHOST : 1;   // GHOST = 0.15：留一层薄墙，不留空洞
      if (w.op === w.target) continue;
      w.op += (w.target - w.op) * k;
      if (Math.abs(w.target - w.op) < .015) w.op = w.target;
      applyWall(w, w.op);
    }
  }

  /* ==================== 屋里的碰撞 / 能不能站 ====================
     （表和函数这一步就建好；第 1b 步才让小人在屋里走来走去） */
  function walkable(x, z) {
    if (x < BOUNDS.x0 || x > BOUNDS.x1 || z < BOUNDS.z0 || z > BOUNDS.z1) return false;
    for (var i = 0; i < BOXES.length; i++) {
      var b = BOXES[i];
      if (x > b.x0 - .34 && x < b.x1 + .34 && z > b.z0 - .34 && z < b.z1 + .34) return false;
    }
    return true;
  }
  function nearestWalkable(x, z) {
    if (walkable(x, z)) return { x: x, z: z };
    for (var r = .25; r <= 3.5; r += .25) {
      var n = 16;
      for (var i = 0; i < n; i++) {
        var a = i / n * Math.PI * 2;
        var tx = x + Math.cos(a) * r, tz = z + Math.sin(a) * r;
        if (walkable(tx, tz)) return { x: tx, z: tz };
      }
    }
    return null;
  }
  // 把人从家具里推出来（沿最浅的一边推 → 贴着家具走）
  function resolve(x, z, r) {
    r = r || .34;
    for (var i = 0; i < BOXES.length; i++) {
      var b = BOXES[i];
      var x0 = b.x0 - r, x1 = b.x1 + r, z0 = b.z0 - r, z1 = b.z1 + r;
      if (x > x0 && x < x1 && z > z0 && z < z1) {
        var dl = x - x0, dr = x1 - x, db = z - z0, dt = z1 - z;
        var m = Math.min(dl, dr, db, dt);
        if (m === dl) x = x0; else if (m === dr) x = x1;
        else if (m === db) z = z0; else z = z1;
      }
    }
    x = Math.max(BOUNDS.x0, Math.min(BOUNDS.x1, x));
    z = Math.max(BOUNDS.z0, Math.min(BOUNDS.z1, z));
    return { x: x, z: z };
  }

  /* ---------- DOM：转场遮罩 / 门口提示 / 屋内提示 ---------- */
  function ensureDom() {
    if (!S.fade) {
      var f = document.createElement('div');
      f.id = 'indoor-fade';
      document.body.appendChild(f);
      S.fade = f;
    }
    if (!S.doorEl) {
      var d = document.createElement('div');
      d.className = 'indoor-door';
      var b = document.createElement('b'); b.textContent = T_('indoor.door');
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'indoor-door-btn'; btn.textContent = T_('indoor.doorEnter');
      btn.addEventListener('click', function (e) { e.stopPropagation(); onDoorClick(); });
      d.appendChild(b); d.appendChild(btn);
      d.addEventListener('click', onDoorClick);
      document.body.appendChild(d);
      S.doorEl = d;
    }
    if (!S.noticeEl) {
      var n = document.createElement('div');
      n.className = 'indoor-notice';
      var t = document.createElement('span'); t.textContent = T_('indoor.togetherHint');
      var ob = document.createElement('button');
      ob.type = 'button'; ob.textContent = T_('indoor.leave');
      ob.addEventListener('click', function () { hideNotice(); exit(); });
      n.appendChild(t); n.appendChild(ob);
      document.body.appendChild(n);
      S.noticeEl = n;
    }
  }

  /* 世界坐标 → 屏幕坐标（用渲染用的那只相机算） */
  function project(x, y, z) {
    var b = window.__bench;
    if (!b || !b.cam) return null;
    b.cam.updateMatrixWorld();
    var v = new T.Vector3(x, y, z);
    v.project(b.cam);
    if (v.z > 1 || v.x < -1.02 || v.x > 1.02 || v.y < -1 || v.y > 1) return null;
    // 用画布自己的位置（画布不一定是铺满窗口的）
    var r = b.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }

  /* ---------- 转场 ---------- */
  function fade(on) {
    if (!S.fade) return;
    S.fade.style.opacity = on ? '1' : '0';
    if (on) S.fade.classList.add('on'); else S.fade.classList.remove('on');
  }

  /* ---------- 手势：进屋接到室内相机，出屋接回室外 ---------- */
  var GAPI = {
    apply: function (R) { ICAM.th = R.th; ICAM.ph = R.ph; ICAM.d = R.d; },
    minD: function () { return ILIM.dMin; },
    maxD: function () { return ILIM.dMax; },
    pitchMin: function () { return ILIM.phMin; },     // 室内要能压得更低（5°）
    pitchMax: function () { return ILIM.phMax; },     // 也能俯得更陡（72°）
    size: function () { return { w: window.innerWidth || 1, h: window.innerHeight || 1 }; }
  };
  function bindGesture(on) {
    var G = window.WorldGesture;
    if (!G) return;
    if (on) {
      var info = G.info ? G.info() : null;
      S.savedCam = (info && info.real) ? { th: info.real.th, ph: info.real.ph, d: info.real.d } : null;
      G.bind(GAPI);
      G.setState({ th: ICAM.th, ph: ICAM.ph, d: ICAM.d });
    } else {
      var out = (window.IslandV3 && IslandV3.gestureApi) ? IslandV3.gestureApi() : null;
      if (out) G.bind(out);
      var sc = S.savedCam;
      G.setState({ th: sc ? sc.th : 0, ph: sc ? sc.ph : .44, d: sc ? sc.d : 14 });
      S.savedCam = null;
    }
  }

  // 换场景：只改 RenderPass / SSAOPass 指向谁，画面风格（色调映射等）不变
  function swap(toIndoor) {
    var b = window.__bench;
    if (!b || !b.composer) return;
    var d = door();
    if (toIndoor) {
      S.outScene = S.rp.scene; S.outCam = S.rp.camera;
      S.rp.scene = S.scene; S.rp.camera = S.cam;
      if (S.ssao) {
      S.ssao.scene = S.scene; S.ssao.camera = S.cam;
      // 室外那套 AO：kernelRadius = 8（世界单位）——屋里才 7.6 米大，
      // 8 米的采样半径会把整间屋糊成一块脏斑。
      // 屋里这一版：半径收到 .25（只留很近的一点接触阴影），
      // 深度阈值同步放大（相机 far 也从 1200 收到 60，归一化深度跟着变）。
      // 之前用 .5 / .000025 / .00055 时，墙面上会糊出一块块方形脏斑（AO 采样深度差
      // 落在量化误差里），现在干净了。
      S.ssao.kernelRadius = .25;
      S.ssao.minDistance = .0006;
      S.ssao.maxDistance = .006;
    }
      if (S.tilt) S.tilt.uniforms.amount.value = 0;   // 屋里不要移轴微缩
      S.on = true;
      // 相机：从门口那一眼看进来
      ICAM.tx = ROOM.enter.x; ICAM.tz = ROOM.enter.z;
      ICAM.th = .45; ICAM.ph = .46; ICAM.d = 4.2;
      bindGesture(true);
      // 小人搬进室内场景：站在门里，脸朝着屋里
      if (window.CharsV3 && CharsV3.enterIndoor) {
        CharsV3.enterIndoor(S.scene, ROOM.enter.x, ROOM.enter.z, 0);
      }
    } else {
      S.rp.scene = S.outScene; S.rp.camera = S.outCam;
      if (S.ssao) {
        S.ssao.scene = S.outScene; S.ssao.camera = S.outCam;
        S.ssao.kernelRadius = S.ssaoKR;
        S.ssao.minDistance = S.ssaoMin;
        S.ssao.maxDistance = S.ssaoMax;
      }
      S.on = false;
      bindGesture(false);
      // 小人搬回室外场景：站在家门口（和进屋前同一个门口）
      if (window.CharsV3 && CharsV3.leaveIndoor && d) {
        CharsV3.leaveIndoor(S.outScene, d.x, d.z, d.rot);
      }
      // 让室外重新算一次移轴（进屋时把它关掉了）
      if (window.IslandV3 && IslandV3.look) IslandV3.look();
    }
  }

  function enter(cb) {
    if (S.busy || S.on) return false;
    S.busy = true;
    S.pendingExit = null;
    hideDoor();
    fade(true);
    setTimeout(function () {
      swap(true);
      fade(false);
      setTimeout(function () {
        S.busy = false;
        if (cb) cb();
        // 淡入期间就点了「出去」→ 这时候排上队，等淡入完了再出去
        if (S.pendingExit) { var pe = S.pendingExit; S.pendingExit = null; exit(pe); }
      }, FADE_MS);
    }, FADE_MS);
    return true;
  }

  function exit(cb) {
    if (!S.on) return false;
    // 正在淡入（刚进屋就点「出去」）：别静默拒绝，排上队等这一轮转场结束
    // 注意：这里必须存一个「真值」—— 不带回调调用 exit() 时 cb 是 undefined，
    // 直接存 cb || null 会把排队记录抹掉（undefined || null === null），点「出去」就没反应了。
    if (S.busy) { S.pendingExit = cb || NOOP; return true; }
    S.busy = true;
    hideNotice();
    fade(true);
    setTimeout(function () {
      swap(false);
      fade(false);
      setTimeout(function () {
        S.busy = false;
        if (cb) cb();
        if (S.pendingExit) { var pe2 = S.pendingExit; S.pendingExit = null; exit(pe2); }
      }, FADE_MS);
    }, FADE_MS);
    return true;
  }

  /* ---------- 门口的提示 ---------- */
  function hideDoor() {
    if (S.doorEl) S.doorEl.classList.remove('on');
    S.near = false;
  }

  function updateDoor() {
    if (S.on || S.busy) { hideDoor(); return; }
    var d = door();
    if (!d || !window.CharsV3 || !CharsV3.personPos) { hideDoor(); return; }
    var p = CharsV3.personPos();
    if (!p) { hideDoor(); return; }
    var dist = Math.hypot(p.x - d.x, p.z - d.z);
    if (dist > NEAR) { hideDoor(); return; }
    var s = project(d.x, 1.75, d.z);
    if (!s) { hideDoor(); return; }
    S.doorEl.style.left = Math.round(s.x) + 'px';
    S.doorEl.style.top = Math.round(s.y) + 'px';
    S.doorEl.classList.add('on');
    S.near = true;
  }

  function onDoorClick() {
    if (S.busy || S.on) return;
    var d = door();
    if (!d) return;
    hideDoor();
    var p = window.CharsV3 && CharsV3.personPos ? CharsV3.personPos() : null;
    var there = p && Math.hypot(p.x - d.x, p.z - d.z) < .7;
    if (there || !window.CharsV3 || !CharsV3.walkToDone) { enter(); return; }
    // 先走到门口，站稳了再切场景
    if (CharsV3.walkToDone(d.x, d.z, function () { enter(); })) return;
    enter();
  }

  /* ---------- 屋里的温和提示 ---------- */
  function showNotice() {
    if (!S.noticeEl) return;
    S.noticeEl.classList.add('on');
  }
  function hideNotice() {
    if (S.noticeEl) S.noticeEl.classList.remove('on');
  }

  // 屋里点「一起做」：专注区还没接上（下一步做）—— 先给一句温和的话 + 一个「出去」按钮。
  // 用捕获阶段监听，这样能先于主界面的处理把「一起做」拦下来（不启动计时、不跳回室外）。
  document.addEventListener('click', function (e) {
    if (!S.on || S.busy) return;
    var el = e.target && e.target.closest ? e.target.closest('#togo, [data-go="together"]') : null;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    showNotice();
  }, true);

  /* ---------- 每帧（屋里） ---------- */
  // 从 (x,z) 沿 (hx,hz) 走，走到出屋还有多远（米）
  function wallAhead(x, z, hx, hz) {
    var m = .25;
    var x0 = ROOM.x0 + m, x1 = ROOM.x1 - m, z0 = ROOM.z0 + m, z1 = ROOM.z1 - m;
    var t = Infinity;
    if (hx > 1e-6) t = Math.min(t, (x1 - x) / hx);
    else if (hx < -1e-6) t = Math.min(t, (x0 - x) / hx);
    if (hz > 1e-6) t = Math.min(t, (z1 - z) / hz);
    else if (hz < -1e-6) t = Math.min(t, (z0 - z) / hz);
    return t;
  }
  function updateCam(dt) {
    var p = (window.CharsV3 && CharsV3.personPos) ? CharsV3.personPos() : null;
    var tx = p ? p.x : ICAM.tx, tz = p ? p.z : ICAM.tz;
    var k = Math.min(1, dt * 5);
    ICAM.tx += (tx - ICAM.tx) * k;
    ICAM.tz += (tz - ICAM.tz) * k;
    var cp = Math.cos(ICAM.ph), sp = Math.sin(ICAM.ph);
    var d = ICAM.d;
    // 镜头尽量留在屋里（贴着墙走）：屋里看出去四面墙都在，才像「在屋里」
    if (!ICAM.free) {
      var tExit = wallAhead(ICAM.tx, ICAM.tz, Math.sin(ICAM.th), Math.cos(ICAM.th));
      if (tExit > 0) {
        var dMax = tExit / Math.max(.08, cp);      // 水平能走多远 → 换算成沿视线的距离
        if (dMax > ILIM.dMin) d = Math.min(d, dMax);
        // dMax <= dMin：人贴着墙了，屋里放不下镜头 —— 允许出墙，那面墙会淡成薄片
      }
    }
    S.cam.position.set(
      ICAM.tx + Math.sin(ICAM.th) * cp * d,
      ICAM.ty + sp * d,
      ICAM.tz + Math.cos(ICAM.th) * cp * d
    );
    S.cam.lookAt(ICAM.tx, ICAM.ty, ICAM.tz);
  }

  var lastT = 0;
  function render(dt) {
    var b = window.__bench;
    if (!b || !b.composer) return;
    // 相机是室内自己那只，但画布尺寸变了要跟上
    var w = b.renderer.domElement.clientWidth, h = b.renderer.domElement.clientHeight;
    if (w && h && (S.cam.aspect !== w / h || S.cam.__w !== w)) {
      S.cam.aspect = w / h; S.cam.__w = w; S.cam.updateProjectionMatrix();
    }
    // 岛那边传进来的 dt 被钳到 0.05 秒（给动画用），墙的淡出要按**真实墙钟**走：
    // 不然机器卡的时候一帧好几秒，淡出要拖好几帧才走完（看着像卡住）
    var now = performance.now();
    var rdt = lastT ? Math.min(.5, (now - lastT) / 1000) : .016;
    lastT = now;
    // 手势照常推进（室内绑的是室内那套参数）
    if (window.WorldGesture) window.WorldGesture.update(dt);
    updateCam(rdt);
    updateWalls(rdt);
    b.composer.render();
  }

  /* ---------- 调试 / 截图用：直接摆相机 ---------- */
  function setCam(o) {
    if (!o) return;
    if (o.free != null) ICAM.free = !!o.free;   // free = 允许镜头出墙（调试 / 拍图用）
    if (o.th != null) ICAM.th = o.th;
    if (o.ph != null) ICAM.ph = clamp(o.ph, ILIM.phMin * DEG, ILIM.phMax * DEG);
    if (o.d != null) ICAM.d = clamp(o.d, ILIM.dMin, ILIM.dMax);
    if (window.WorldGesture) {
      if (window.WorldGesture.setState) window.WorldGesture.setState({ th: ICAM.th, ph: ICAM.ph, d: ICAM.d });
      else if (window.WorldGesture.setTarget) window.WorldGesture.setTarget(ICAM.th, ICAM.ph, ICAM.d);
    }
  }

  /* ---------- 启动 ---------- */
  function start() {
    if (S.started) return true;
    var b = window.__bench;
    if (!b || !b.composer || !b.renderer) return false;
    S.started = true;
    S.rp = b.composer.passes[0];
    S.ssaoKR = 8; S.ssaoMin = .0004; S.ssaoMax = .009;   // 室外的 AO 参数（进出屋来回切）
    for (var i = 0; i < b.composer.passes.length; i++) {
      var p = b.composer.passes[i];
      if (p !== S.rp && p.beautyRenderTarget && p.scene && p.camera) S.ssao = p;
      if (p.uniforms && p.uniforms.amount && p.uniforms.resolution) S.tilt = p;
    }
    S.scene = new T.Scene();
    S.scene.background = new T.Color(0xefe4d2);
    S.scene.add(buildRoom());
    buildLights(S.scene);
    S.cam = buildCam();
    ensureDom();
    // 门口的提示每帧跟着人走（屋里不显示）
    (function loop() {
      requestAnimationFrame(loop);
      if (!S.on) updateDoor();
    })();
    return true;
  }

  // 等场景准备好（island-v3.js 建好 __bench 之后）
  (function wait() {
    if (start()) return;
    requestAnimationFrame(wait);
  })();

  return {
    start: start,
    active: function () { return S.on; },
    busy: function () { return S.busy; },
    render: render,
    enter: enter,
    exit: exit,
    door: door,
    setCam: setCam,
    /* 屋里那套：能不能站 / 找得到的位置 / 把人推出来 */
    walkable: walkable,
    nearestWalkable: nearestWalkable,
    resolve: resolve,
    room: ROOM,
    /* 家具位置表：id / 分区 / 名字 / 中心点 / 尺寸 / 占位盒 —— 下一步做室内走路与碰撞直接用 */
    furn: function () { return FURN; },
    state: function () {
      return {
        on: S.on, busy: S.busy, near: S.near,
        door: door(), scene: !!S.scene, cam: !!S.cam,
        icam: { th: ICAM.th, ph: ICAM.ph, d: ICAM.d, tx: ICAM.tx, tz: ICAM.tz, free: ICAM.free },
        camPos: S.cam ? [S.cam.position.x, S.cam.position.y, S.cam.position.z] : null,
        walls: WALLS.map(function (w) { return { axis: w.axis, pos: w.pos, op: +w.op.toFixed(3), target: w.target, visible: w.group.visible }; })
      };
    }
  };
})();