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
  var WALL_FADE = .70;       // 相机在墙内侧时，离相机最近的那面墙淡到这个透明度
  var WALL_HIDE = .04;       // 相机跑到墙外侧时，那面墙几乎藏起来（否则整个画面被墙挡住）
  var FADE_MS = 300;          // 淡出 / 淡入各 300ms（合起来 0.6s，在 0.5~0.8s 里）
  var NOOP = function () {};   // 空回调（排队用，不能是 null —— falsy 就把排队记录抹了）
  var NEAR_HOUSE = 5.0;       // 离门口多近算「在小屋旁边」（米）—— 门上方那个「进去坐坐」的入口
  var FAR_HOUSE = 6.5;        // 滞回：进了 5.0 才显示，出了 6.5 才藏（站在边缘不会一闪一闪）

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
    fade: null, doorEl: null, noticeEl: null, outEl: null,
    near: false,
    doorNear: false,          // 滞回：小人现在算「在小屋旁边」吗
    doorHoldUntil: 0,         // 刚出门：这段时间内不弹「进去坐坐」
    histPushed: false,         // 进屋时压了一条历史（用来拦手机的返回手势）
    histPopping: false,         // history.back() 是异步的：这一小段时间里别响应 popstate
    pendingExit: null,        // 转场中点的「出去」：排队，等这一轮转场结束再执行
    savedCam: null,           // 进屋前室外的相机状态（出屋还原）
    roomRoot: null,           // 房间根节点（真模型家具要挂上去）
    furnReady: false,         // 真模型家具加载好了没
    furnCbs: [],              // 等家具加载的回调
    furnAdded: false          // 真模型家具已经挂进房间了没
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

  /* 真模型家具加载好了：挂进房间，放行等着进屋的人 */
  function onFurnLoaded() {
    if (S.furnReady) return;
    S.furnReady = true;
    attachReal();          // 房间还没建好也没关系：start() 会补挂一次
    var cbs = S.furnCbs; S.furnCbs = [];
    cbs.forEach(function (cb) { try { cb(); } catch (e) { } });
  }
  /* 把真模型家具挂进房间（只挂一次） */
  function attachReal() {
    if (!S.roomRoot || S.furnAdded) return;
    S.furnAdded = true;
    S.roomRoot.add(buildRealFurniture());
  }
  /* 进屋前等家具 —— 转场那 300ms 黑屏正好把加载藏住 */
  function furnReady(cb) {
    if (S.furnReady) { cb(); return; }
    S.furnCbs.push(cb);
  }

  /* ==================== 家具（M5：换成安装包里的真模型） ====================
     这屋里的家具原来是我用方块拼的，现在换成 Kenney / KayKit / sjolle 三个包里的 3D 模型。
     **位置、朝向、碰撞表（hit 进去的那些矩形）一个字没改** —— 变的只有模型本身：
       · 家具还是原来那些槽位（床 -2.54/-1.72、书桌 1.50/-2.92 …）
       · 碰撞盒（reg 的 box）还是原来那些，人走的路线、挡路的范围一点没变
       · 屋子尺寸、地板、墙、门、窗、镜头、淡出逻辑一点没动
     每个模型 = 1 个网格（共享卡通材质：白 + 顶点色 + 3 档渐变）+ 1 份轮廓线（#1b2133 / 0.7）。
     模型的缩放和「原点在底部中心」在转换期就烘进 GLB 了（见 js/scene/furn-*.js 的生成脚本）。

     摆放表：[模型id, x, z, 离地y, 绕Y转, 是否投影, 说明]
     —— 「原朝向」统一是 +z。审核时逐个量过：椅背 / 床头 / 柜门 / 书架开口在哪一头。
        椅子朝 -z（正对书桌）；书架和沙发转 -90°（开口/靠背贴右墙，开口朝屋里）。 */
  var REAL = [
    /* 休息区（左后角） */
    ['bed_single_A', -2.54, -1.72, 0, 0, true, 'KayKit 单人床：长 3.00 正好顶到后墙，床头在 -z'],
    ['cabinetBed', -1.02, -2.86, 0, 0, true, 'Kenney 床头柜：抽屉面朝屋里'],
    ['books', -1.12, -2.88, .536, 0, false, '床头柜上的一摞书'],
    ['tablecupwood01', -0.90, -2.80, .536, 0, false, '床头柜上的杯子'],
    /* 专注区（后右，靠窗） */
    ['desk', 1.50, -2.84, 0, 0, true, 'Kenney 书桌：抽屉面朝屋里，背板贴后墙', true],
    ['chair', 1.50, -2.12, 0, Math.PI, true, 'Kenney 椅子：正对书桌（M5 第 5 步：她正对桌子坐好）'],
    ['laptop', 1.16, -2.94, .884, 0, false, '桌上的笔记本（屏幕在 -z）', true],
    ['book_set', 1.85, -2.60, .884, 0, false, '桌上的一摞书', true],
    ['lampRoundTable', 2.16, -3.02, .884, 0, false, '桌上的台灯（暖色点光源 1 跟着它）', true],
    ['tablecupwood01', 0.84, -2.72, .884, 0, false, '桌上的马克杯', true],
    ['plantSmall2', 0.84, -3.08, .884, 0, false, '桌上小盆栽', true],
    ['bookcaseOpen', 3.51, -2.20, 0, -Math.PI / 2, true, 'Kenney 书架：开口朝屋里'],
    /* 陪伴区（前右角） */
    ['rugRound', 1.15, 1.30, 0, 0, false, '圆地毯（只踩不挡路，不进碰撞表）'],
    ['loungeSofa', 3.32, 1.32, 0, -Math.PI / 2, true, 'Kenney 双人沙发：背靠右墙'],
    ['tableCoffeeSquare', 1.20, 1.32, .02, 0, true, 'Kenney 茶几：方形的，比原来的方块深一点'],
    ['lampRoundFloor', 3.42, 2.80, 0, 0, false, 'Kenney 落地灯（暖色点光源 2）'],
    /* 玄关（前左角） */
    ['pottedPlant', -3.15, 2.55, 0, 0, true, 'Kenney 大绿植']
  ];

  /* ==================== 遮挡淡出（M5 第 4 步）====================
     面对面能绕着她转一整圈 → 转到某些角度，桌上的台灯 / 书 / 笔记本会挡在她脸前面。
     做法和墙淡出一个思路：每帧从相机朝她的**脸 / 头顶 / 胸口**各打一条射线，
     谁挡在前面谁就淡到 0.14；不再挡了再平滑淡回来（lerp，不闪）。

     ⚠️ **材质必须每件一份**：家具模型全都共用 FurnV3 的 MAT / EDGE 两个单例
     （furn-v3.js 里 toonMat() / edgeMat() 只建一份）→ 直接改 opacity 会把整屋家具一起淡掉。
     所以 prepareFade() 给每个要淡出的实例**克隆一份**材质（网格一份、描边线一份）。 */
  var FADE_CANDS = [];
  function prepareFade(inst) {
    var mats = [];
    inst.traverse(function (o) {
      if (!o.isMesh && !o.isLineSegments) return;
      if (!o.material) return;
      o.material = o.material.clone();     // 独立材质：淡它不会连带别的家具
      o.material.transparent = true;
      o.material.depthWrite = true;
      o.material.needsUpdate = true;
      mats.push(o.material);
    });
    FADE_CANDS.push({ id: FADE_CANDS.length, group: inst, mats: mats, op: 1 });
  }
  function underRoot(root, obj) {
    var o = obj;
    while (o) { if (o === root) return true; o = o.parent; }
    return false;
  }
  function updateFade(dt) {
    if (!FADE_CANDS.length) return;
    var cam = S.cam; if (!cam) return;
    var pts = (window.CharsV3 && CharsV3.protectPoints) ? CharsV3.protectPoints() : null;
    var block = {};
    if (pts && pts.length) {
      var ray = new T.Raycaster();
      var groups = FADE_CANDS.map(function (c) { return c.group; });
      for (var i = 0; i < pts.length; i++) {
        var dx = pts[i].x - cam.position.x, dy = pts[i].y - cam.position.y, dz = pts[i].z - cam.position.z;
        var len = Math.hypot(dx, dy, dz);
        if (len < .05) continue;
        ray.set(cam.position, new T.Vector3(dx / len, dy / len, dz / len));
        ray.near = 0;
        ray.far = len - .03;               // 只看她之前那一段
        var hits = ray.intersectObjects(groups, true);
        if (!hits.length) continue;
        var hit = hits[0].object;
        for (var c2 = 0; c2 < FADE_CANDS.length; c2++) {
          if (underRoot(FADE_CANDS[c2].group, hit)) { block[FADE_CANDS[c2].id] = true; break; }
        }
      }
    }
    var k = Math.min(1, Math.max(.001, dt) * 6);
    for (var j = 0; j < FADE_CANDS.length; j++) {
      var c = FADE_CANDS[j];
      var target = block[c.id] ? .14 : 1;
      c.op += (target - c.op) * k;
      if (Math.abs(target - c.op) < .005) c.op = target;
      var op = Math.max(0, Math.min(1, c.op));
      c.mats.forEach(function (m) { m.opacity = op; });
    }
  }

  /* 真模型家具：进屋前先等模型加载完（进屋转场有 300ms 黑屏，正好藏住加载） */
  function buildRealFurniture() {
    var g = new T.Group();
    g.name = 'indoor-furniture';   // M5 第 5 步：hitFurn 按名字找家具组
    if (!window.FurnV3) return g;
    REAL.forEach(function (r) {
      var inst = window.FurnV3.make(r[0], { cast: r[5] !== false });
      if (!inst) return;
      inst.position.set(r[1], r[3] || 0, r[2]);
      inst.rotation.y = r[4] || 0;
      inst.userData.furnId = r[0];   // M5 第 5 步：点家具时认得出是哪件
      g.add(inst);
      if (r[7]) prepareFade(inst);       // 第 8 位 = 可淡出（挡着她的时候淡掉）
      if (r[0] === "plantSmall2") DESK_PLANT = inst;   // 桌上那盆小植物：专注时随进度长大
    });
    return g;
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
       大床 → KayKit bed_single_A（真模型）。
       位置 / 尺寸 / 碰撞盒跟原来一模一样：
       长 3.00 × 宽 2.35（1.78 / 1.39 倍身高），床头贴后墙。 */
    var bedX0 = -3.72, bedX1 = -1.37, bedZ0 = -3.22, bedZ1 = -0.22;
    var bcx = (bedX0 + bedX1) / 2, bcz = (bedZ0 + bedZ1) / 2;
    reg("bed", "rest", "大床", bcx, bcz, 2.35, 3.00, .70,
      [bedX0, bedX1, bedZ0, bedZ1], "床头贴后墙；长 1.78×身高 / 宽 1.39×身高（模型：KayKit bed_single_A）");

    // 床头柜（床左边）→ Kenney cabinetBed
    var nx = -1.02, nz = -2.86;
    reg("nightstand", "rest", "床头柜", nx, nz, .54, .52, .57,
      [nx - .27, nx + .27, nz - .26, nz + .26], "床左侧，上面一摞书 + 一个杯子（模型：Kenney cabinetBed）");

    // 拖鞋（床边地上：踩得到，但不挡走路，不进碰撞表）
    [[-1.18, -1.42, .18], [-1.00, -1.63, -.12]].forEach(function (s) {
      var sg = new T.Group(); sg.position.set(s[0], 0, s[1]); sg.rotation.y = s[2]; g.add(sg);
      A.add(sg, new T.BoxGeometry(.13, .022, .26), m.amber, 0, .011, 0, false);
      var tp = A.add(sg, new T.SphereGeometry(.065, 10, 8), m.amber, 0, .022, -.07, false);
      tp.scale.set(1, .75, .9);
    });

    /* ================= 专注区（后右，靠窗） ================= */
    // 书桌 → Kenney desk（1.69 宽 × 0.88 高 × 0.90 深）
    var dx = 1.50, dz = -2.92, dw = 1.70, dd = .62, dh = .76;
    reg("desk", "focus", "书桌", dx, dz, dw, dd, dh,
      [dx - dw / 2, dx + dw / 2, dz - dd / 2, dz + dd / 2], "窗正下方；桌面高 0.76 = 0.45×身高（模型：Kenney desk）");

    // 椅子 → Kenney chair（正对书桌）
    var chx = 1.50, chz = -2.12;
    reg("chair", "focus", "书桌椅", chx, chz, .46, .46, .87,
      [chx - .23, chx + .23, chz - .23, chz + .23], "坐高 0.44 = 0.26×身高（模型：Kenney chair）");

    // 书架（靠右墙，就在书桌旁边）→ Kenney bookcaseOpen
    var shx = 3.57, shz = -2.20, shd = .46, shl = 1.50, shh = 1.55;
    reg("bookshelf", "focus", "书架", shx, shz, shd, shl, shh,
      [shx - shd / 2, shx + shd / 2, shz - shl / 2, shz + shl / 2], "靠右墙，书桌旁边（模型：Kenney bookcaseOpen）");

    /* ================= 陪伴区（前右角） ================= */
    // 圆地毯 → Kenney rugRound（只踩不挡路）
    var rgx = 1.15, rgz = 1.30;
    reg("rug", "buddy", "圆地毯", rgx, rgz, 2.60, 2.60, .022, null, "只踩不挡路，不进碰撞表（模型：Kenney rugRound）");

    // 双人小沙发 → Kenney loungeSofa（靠右墙，脸朝屋里）
    var sfx = 3.35, sfz = 1.32;
    reg("sofa", "buddy", "双人小沙发", sfx, sfz, .86, 1.55, .88,
      [2.90, 3.78, .50, 2.14], "靠右墙；坐高 0.44 / 背高 0.88（模型：Kenney loungeSofa）");

    // 小茶几 → Kenney tableCoffeeSquare
    var tbx = 1.20, tbz = 1.32;
    reg("coffee", "buddy", "小茶几", tbx, tbz, .95, .55, .46,
      [tbx - .475, tbx + .475, tbz - .275, tbz + .275], "地毯上（模型：Kenney tableCoffeeSquare）");

    // 猫窝（三个包里没有猫窝，还是原来的方块拼的）
    var cbx = 2.30, cbz = 2.58;
    A.add(g, new T.CylinderGeometry(.34, .28, .20, 20, 1, true), m.white, cbx, .10, cbz, true);
    A.add(g, new T.CylinderGeometry(.34, .34, .04, 20), m.white, cbx, .20, cbz, true);
    A.add(g, new T.CylinderGeometry(.27, .27, .07, 18), m.coral, cbx, .17, cbz, false);
    reg("catbed", "buddy", "猫窝", cbx, cbz, .68, .68, .24,
      [cbx - .34, cbx + .34, cbz - .34, cbz + .34], "小圆窝 + 一块垫子");

    // 落地灯 → Kenney lampRoundFloor（暖色点光源 2：陪伴区角落）
    var flx = 3.42, flz = 2.80;
    reg("floorlamp", "buddy", "落地灯", flx, flz, .42, .42, 1.60,
      [flx - .21, flx + .21, flz - .21, flz + .21], "暖色点光源 2（陪伴区角落）（模型：Kenney lampRoundFloor）");

    /* ================= 玄关 / 角落 ================= */
    // 一株大绿植（前左角）→ Kenney pottedPlant
    var gx = -3.15, gz = 2.55;
    reg("plant", "entry", "大绿植", gx, gz, .62, .62, 1.50,
      [gx - .31, gx + .31, gz - .31, gz + .31], "前左角，高 1.5（模型：Kenney pottedPlant）");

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
    deskLamp.position.set(2.16, 1.42, -2.98);   // 跟着 Kenney 台灯的灯泡高度（台灯 0.72 高，放在 0.88 的桌面上）
    sc.add(deskLamp);
    // 暖色点光源 2：陪伴区角落的落地灯
    var floorLamp = new T.PointLight(0xffd9a0, .60, 4.4);
    floorLamp.position.set(3.42, 1.78, 2.80);   // 跟着 Kenney 落地灯的灯罩（整灯 1.98 高）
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
  /* 墙的淡出（M5 第 5 步：360° 环视）
     —— 相机绕着目标点转，转到哪面墙跟前，**离相机最近的那面墙**淡一点，
     这样镜头贴墙时不会只看到一堵墙（屋里看出去四面墙都在，才像「在屋里」）。
     淡到 WALL_FADE（0.7）—— 不是以前的 GHOST(0.15)：
     15% 太透，会露出墙外的空洞；0.7 只是「有点透」，看不出破。 */
  /* 墙的淡出（M5 第 5 步：360° 环视，镜头可以绕到墙外）
     —— 相机在墙**内侧**：离相机最近的那面墙淡到 WALL_FADE(0.7)，
        贴着墙时不会只看到一堵墙；
     —— 相机在墙**外侧**（转去看她正面，桌子贴墙 → 相机只能到墙外）：
        那一面墙几乎藏起来 WALL_HIDE(0.04)，不然整个画面都是墙；
     —— 墙外是**暖米色背景**（scene.background = 0xefe4d2），不会露黑洞。 */
  function updateWalls(dt) {
    if (!S.cam) return;
    var cam = S.cam.position;
    var k = Math.min(1, dt * 6);
    for (var i = 0; i < WALLS.length; i++) {
      var w = WALLS[i];
      var v = w.axis === 'x' ? cam.x : cam.z;
      var inside = (w.pos > 0) ? (v < w.pos) : (v > w.pos);   // 相机还在屋里这一侧？
      if (!inside) {
        w.target = WALL_HIDE;              // 相机跑到墙外了 → 这面墙藏起来
      } else {
        // 在屋里：离相机最近的那面墙淡一点
        var dist = Math.abs(v - w.pos);
        w.target = (dist < 1.6) ? WALL_FADE : 1;
      }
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

  /* ==================== 屋里走路（第 1b 步）====================
     屋里是另一个场景，室外的路网用不上 → 这里自己有一张小格子图：
     0.2m 一格，标出哪些格子能站人（家具和墙都算挡路）。
     路怎么找：格子图上 BFS → 格子路径压成几个拐点 → 小人顺着走。
     每段路都再用 walkable 复核一遍：有一段不通就走到那儿为止（绝不许穿家具）。 */
  var NAV = { cell: .2, x0: -3.6, z0: -3.0, nx: 37, nz: 31, grid: null };
  var NAV_NB = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];

  function navBuild() {
    if (NAV.grid) return NAV.grid;
    var g = new Uint8Array(NAV.nx * NAV.nz);
    for (var j = 0; j < NAV.nz; j++) {
      for (var i = 0; i < NAV.nx; i++) {
        var x = NAV.x0 + (i + .5) * NAV.cell, z = NAV.z0 + (j + .5) * NAV.cell;
        g[j * NAV.nx + i] = walkable(x, z) ? 1 : 0;
      }
    }
    NAV.grid = g;
    return g;
  }
  function navIdx(x, z) {
    var i = Math.floor((x - NAV.x0) / NAV.cell), j = Math.floor((z - NAV.z0) / NAV.cell);
    if (i < 0 || j < 0 || i >= NAV.nx || j >= NAV.nz) return -1;
    return j * NAV.nx + i;
  }
  function navPos(k) {
    var i = k % NAV.nx, j = (k - i) / NAV.nx;
    return { x: NAV.x0 + (i + .5) * NAV.cell, z: NAV.z0 + (j + .5) * NAV.cell };
  }
  /* 两点之间能不能直线走过去（每 12cm 查一次） */
  function clearLine(x1, z1, x2, z2) {
    var d = Math.hypot(x2 - x1, z2 - z1);
    var n = Math.max(2, Math.ceil(d / .12));
    for (var i = 1; i <= n; i++) {
      var t = i / n;
      if (!walkable(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t)) return false;
    }
    return true;
  }
  /* 从 from 走到 to 的路（绕开家具和墙）。走不通返回 null。 */
  function walkPath(from, to) {
    var g = navBuild();
    var s = navIdx(from.x, from.z), t = navIdx(to.x, to.z);
    if (s < 0 || t < 0) return null;
    if (!g[t]) return null;
    if (s === t) return clearLine(from.x, from.z, to.x, to.z) ? [{ x: to.x, z: to.z }] : null;
    var prev = new Int32Array(NAV.nx * NAV.nz);
    for (var i0 = 0; i0 < prev.length; i0++) prev[i0] = -1;
    var seen = new Uint8Array(NAV.nx * NAV.nz);
    var q = [s], head = 0, found = false;
    while (head < q.length) {
      var cur = q[head++];
      if (cur === t) { found = true; break; }
      var ci = cur % NAV.nx, cj = (cur - ci) / NAV.nx;
      for (var k = 0; k < NAV_NB.length; k++) {
        var ni = ci + NAV_NB[k][0], nj = cj + NAV_NB[k][1];
        if (ni < 0 || nj < 0 || ni >= NAV.nx || nj >= NAV.nz) continue;
        var nk = nj * NAV.nx + ni;
        if (seen[nk] || !g[nk]) continue;
        if (NAV_NB[k][0] && NAV_NB[k][1] && (!g[cj * NAV.nx + ni] || !g[nj * NAV.nx + ci])) continue;  // 斜着走：两边也得是通的
        seen[nk] = 1; prev[nk] = cur; q.push(nk);
      }
    }
    if (!found) return null;
    var cells = [], kk = t;
    while (kk !== -1) { cells.push(kk); if (kk === s) break; kk = prev[kk]; }
    cells.reverse();
    // 压成拐点：方向变了才留一个点
    var out = [{ x: from.x, z: from.z }], px = from.x, pz = from.z, ldx = 0, ldz = 0;
    for (var c = 0; c < cells.length; c++) {
      var q2 = navPos(cells[c]);
      var dx = q2.x - px, dz = q2.z - pz, l = Math.hypot(dx, dz);
      if (l < 1e-6) continue;
      var ux = dx / l, uz = dz / l;
      if (ldx || ldz) {
        if (Math.abs(ux - ldx) > 1e-6 || Math.abs(uz - ldz) > 1e-6) out.push({ x: px, z: pz });
      }
      ldx = ux; ldz = uz; px = q2.x; pz = q2.z;
    }
    out.push({ x: to.x, z: to.z });
    // 每段都复核：有一段不通就走到那儿为止
    var ok = [], cx = from.x, cz = from.z;
    for (var o = 1; o < out.length; o++) {
      if (!clearLine(cx, cz, out[o].x, out[o].z)) break;
      ok.push(out[o]); cx = out[o].x; cz = out[o].z;
    }
    return ok.length ? ok : null;
  }
  /* 屋里点地面：屏幕坐标 → 屋里地板上的点（屋里那只相机 + y=0 平面） */
  function groundAt(cx, cy) {
    var b = window.__bench;
    if (!b || !b.renderer || !S.cam) return null;
    var rect = b.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var ndc = new T.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    var ray = new T.Raycaster();
    ray.setFromCamera(ndc, S.cam);
    var o = ray.ray.origin, d = ray.ray.direction;
    if (d.y > -1e-4) return null;                 // 朝上或平行 → 没有交点
    var t = -o.y / d.y;
    if (t <= 0) return null;
    return { x: o.x + d.x * t, z: o.z + d.z * t, dist: t };
  }

  /* ==================== 书桌专注区（M5 第 3 步）====================
     陪伴模式（js/ui/companion.js）驱动这一段：
       enter()       人走到椅子边坐上，镜头缓动到书桌视角
       pose(state)   type 专注打字 / sit 停一下 / game 一起休息
       progress(k)   桌上那盆小植物随进度长大
       startReward() 一开始的小奖励：植物先缩到很小，再慢慢长
       showPot()     接着上次：植物直接长到现在的进度
       cheer()       做完了：屋里的人开心一下
       idle(now)     专注久了偶尔抬头看你一眼
     屋里点「一起做」→ 选任务和时长 → 开始 → 走进来坐下。 */
  var FOCUS = { on: false, mode: "type", idleAt: 0, slide: null, cam: null, camBack: null, hold: null, aim: null, seated: true,
                  bubble: null, bubbleUntil: 0, lastTap: -1, plantK: 0, seatKey: "desk", viewKey: "face" };
  var DESK_PLANT = null;              // 桌上那盆小植物（专注时随进度长大）

  /* 座位：正对书桌（face = PI，朝 -z 对着桌上的笔记本电脑）。
     M5 第 5 步按用户要求改回来 —— 她身体朝向桌子。
     代价（实测几何）：脸在 (1.50,1.37,-2.73)、头顶在 (1.50,1.80,-1.63)，
     头顶比脸更靠近 +z → 镜头在她身后时**必然看到后脑勺和头发**。
     这次按用户的要求：默认镜头放她身后，能看到桌子和笔记本；
     想看脸就转到正面（靠「离镜头最近的墙淡出」解决穿墙）。 */
  /* ==================== 座位表（M5 第 3 步 · 地基）====================
     之前只有书桌一把椅子：SEAT / DESK_AIM / SEAT_CAM 都是写死的常量，
     换地方坐就得改一堆代码。现在改成一张表 —— 每个座位 = 坐哪 + 朝哪 + 坐多高 +
     相机站哪 + 看哪 + 用 chibi 的哪个姿势 + 手上的道具 + 姿势覆写。
     切座位只改 FOCUS.seatKey，**计时一个字不碰**（companion 的 s.acc / s.runAt）。

     字段：
       x/z    屁股落在哪（世界坐标，米）
       y      坐高（整个人抬多高）—— 椅子和沙发座高一样（0.44），所以 y 一样
       face   朝向（0 = +z，PI = -z，-PI/2 = -x）
       walk   起身站的地方（走过去先到这儿，再滑到座位上）
       aim    相机盯着的点（默认在她脸附近）
       cam    默认机位（相机站哪）
       chibi  专注时用 chibi 自带的哪个姿势（type 打字 / sit 坐着）
       look   「抬头看你一眼」用哪个姿势
       prop   手上的道具（book = 书）
       over   姿势覆写表（给 chars-v3.js 的 setPoseOver 用） */
  var SEATS = {
    desk: {
      // 机位跟着「视角」走（并肩 / 面对面），位置不变
      key: "desk", chibi: "type", look: "sit", prop: null,
      x: 1.50, z: -2.12, y: .21, face: Math.PI,
      walk: { x: 1.50, z: -1.45 },
      useView: true,
      over: null
    },
    bed: {
      // 床上看书（M5 第 3 步 · 第二步）
      // 几何是量出来的（探针打射线量的床面高度）：
      //   枕头 z∈[-2.7,-2.1] 高 0.755 / 被面 0.50 / 床头板 0.92
      // Q 版头大身体薄 —— 平躺的话头和身体没法同时贴床（差 0.42 米），
      // 所以她**半躺 30° 靠着枕头**：背贴被面、头陷进枕头 9cm，两边都对得上。
      // face = 0：躺下时头要朝 -z（床头），face=0 正好（face=PI 会把头翻到床尾）
      key: "bed", chibi: "sleep", look: "sleep", game: "sleep", prop: "book",
      x: -2.54, z: -1.33, y: .45, face: 0,
      walk: { x: -2.54, z: -0.05 },   // 床尾那块能站的地（床的碰撞盒到 z=-0.22）
      aim: { x: -2.50, y: 0.85, z: -1.90 },
      cam: { px: -0.30, py: 2.30, pz: 0.20 },   // 斜侧拉远：竖屏横屏都看得全
      // 躺着不动的那部分（rig 的旋转/位置）—— 任何姿势都得保留
      over: { rigRot: [-1.05, 0, 0], rigPos: [0, 0, 0] },
      // 只有「基准姿势」才有的部分：手臂、头、眼镜、睁眼
      overBase: {
        arm: [[-.35, 0, 0], [-.35, 0, 0]],
        fore: [[-1.5, 0, .7], [-1.5, 0, -.7]],
        headTilt: -.2, glasses: true, face: "normal"
      }
    },
    sofa: {
      key: "sofa", chibi: "sit", look: "sit", prop: "book",
      x: 3.14, z: 1.32, y: .21, face: -Math.PI / 2,
      walk: { x: 2.56, z: 1.32 },
      aim: { x: 3.14, y: 1.30, z: 1.32 },
      // 相机退到 3.25 米外：能看全她坐在沙发上的样子 + 手里那本书
      // （书桌那套是「正对她的脸」特写，沙发这套要看动作，退远一点）
      cam: { px: 0.15, py: 1.66, pz: 1.92 },
      over: {
        // 沙发上看书：上臂朝前、小臂抬起往内收 → 两只手在胸前捧书；头低一点看书
        arm: [[-.35, 0, 0], [-.35, 0, 0]],
        fore: [[-1.5, 0, .7], [-1.5, 0, -.7]],
        headTilt: .22
      }
    }
  };
  function seat() { return SEATS[FOCUS.seatKey] || SEATS.desk; }

  /* ==================== 视角（M5 第 4 步 · 面对面）====================
     「视角」是另一个维度：同一个座位（书桌）有两种看法 ——
       并肩   ：第 5 步那版的侧后方机位（看得到侧脸、桌上的杯子），360° 随便转
       面对面 ：正对她的脸（相机在墙外），画面底部有一层虚化的桌面前景
     面对面第一版**只允许小范围转动**（±20°）——
     因为那层前景是屏幕空间的 SVG，转太多就露馅（它不跟镜头转）。
     桌子**不用改成 3D**：书桌本来就是真模型（Kenney desk，在 (1.50,-2.84)），
     屏幕空间的只有那张 SVG 前景。 */
  var VIEWS = {
    side: {   // 并肩：第 5 步那版（侧后方，看得到侧脸和桌上的杯子）
      key: "side",
      aim: { x: 0.70, y: 1.60, z: -2.30 },
      cam: { px: -1.47, py: 2.60, pz: -1.05 },
      clamp: null                     // 360° 不限
    },
    face: {   // 面对面：正对她的脸（相机在墙外）+ 虚化的桌面前景
      key: "face",
      aim: { x: 1.50, y: 1.30, z: -2.12 },
      cam: { px: 1.50, py: 2.05, pz: -4.40 },
      // 不限转动：桌上的东西挡她的时候**淡出**（见下面的 updateFade），
      // 所以不需要再靠「小角度」来躲
      clamp: null
    }
  };
  /* 座位 + 视角 → 这一套的机位（目标点 + 相机站哪 + 转动的限制） */
  function seatCam(s) {
    if (s.useView) {
      var v = VIEWS[FOCUS.viewKey] || VIEWS.face;
      return { aim: v.aim, cam: v.cam, clamp: v.clamp };
    }
    return { aim: s.aim, cam: s.cam, clamp: null };
  }
  /* 机位：相机站哪 + 看哪 → 极坐标（手势通道要的是 th/ph/d）
     相机减目标 = (sin(th)*cp*d, sin(ph)*d, cos(th)*cp*d) → dx/dy/dz 都取「相机 - 目标」 */
  function seatViewOf(aim, cam) {
    var dx = cam.px - aim.x, dy = cam.py - aim.y, dz = cam.pz - aim.z;
    var dist = Math.hypot(dx, dy, dz);
    return {
      th: Math.atan2(dx, dz),
      ph: Math.asin(Math.max(-1, Math.min(1, dy / dist))),
      d: dist
    };
  }
  function seatView(s) { var c = seatCam(s); return seatViewOf(c.aim, c.cam); }
  /* 当前视角的转动限制（面对面才有；别的座位是纯 3D，不限） */
  function viewLimit() {
    var s = seat();
    if (!s.useView) return null;
    var c = seatCam(s);
    return c.clamp || null;
  }

  /* 机位只有一份出处：SEAT_CAM（相机站哪）+ DESK_AIM（看哪），
     SEAT_VIEW 由这两点反推（手势通道要的是极坐标）。
     数值是用**实测模型顶点**投影算的（probe-face2/3.py 把她的 1020 个顶点
     投到屏幕上量的），不是拍脑袋。

     M5 第 5 步：她改成正对书桌 → 默认机位放到**她身后**（+z 侧），
     略高，能同时看到她（背影）和桌面上的笔记本 / 盆栽 / 马克杯：
       相机 (0.90, 1.95, 1.80)，离人 2.2 米；
       画面里（NDC）：头 -0.80（画面最左，不挡桌面）、笔记本 -0.29、盆栽 +0.07。
     想看脸 → 转到 -z 侧（她正面），靠「离镜头最近的墙淡出」解决穿墙。 */
  var DESK_AIM = { x: 1.50, y: 1.30, z: -2.12 };   // 目标点 = 她的座位（正对着脸）
  /* 默认机位（用户 2026-12-08 选的那张）：**正对她的脸**。
     相机 (1.50, 2.05, -4.40) = 她身后 2.28 米、抬高 0.75 米；目标点 (1.50, 1.30, -2.12) = 她的座位。

     ⚠️ 为什么相机在**墙外**：书桌贴着后墙（桌面 z=-2.84），
     而她的长发一直铺到 z≈-2.73 —— 想正面拍到脸，相机只能越过桌子到墙外。
     这时 updateWalls 会把后墙淡到 0.04（几乎隐藏），墙外是暖米色背景（0xefe4d2），
     所以不会看到黑洞，也不会看到一堵墙挡在中间。

     顺带的好处：她本来就朝着这个方向，**「转头看镜头」几乎不用转**（角度差 0）。
     她走开时相机跟着走（目标点交还 updateCam）→ 相机回到屋里，正常。 */
  var SEAT_CAM = { px: 1.50, py: 2.05, pz: -4.40 };   // 她身后 2.28 米、抬高 0.75 米（墙外）

  /* 专注期间的机位：每帧写一次 + 同步给手势通道。
     只在动画那 900ms 里改 ICAM 的话，动画一停手势就把旧值灌回来（镜头弹回原位）——
     屋里的相机是 WorldGesture.update → GAPI.apply → ICAM 每帧写回的。 */
  function focusCamSet(th, ph, d) {
    ICAM.th = th; ICAM.ph = ph; ICAM.d = d;
    if (window.WorldGesture && WorldGesture.setState) {
      WorldGesture.setState({ th: th, ph: ph, d: d });
    }
  }
  /* 换专注机位（越肩 / 正面 / 侧面…）—— 换了之后常驻，不会被手势打回 */
  function focusView(th, ph, d) {
    if (th == null) return FOCUS.hold;
    if (!FOCUS.hold) { var v0 = seatView(seat()); FOCUS.hold = { th: v0.th, ph: v0.ph, d: v0.d }; }
    FOCUS.hold = { th: th, ph: ph == null ? FOCUS.hold.ph : ph, d: d == null ? FOCUS.hold.d : d };
    focusCamSet(FOCUS.hold.th, FOCUS.hold.ph, FOCUS.hold.d);
    return FOCUS.hold;
  }
  /* 绝对机位：相机站在 (px,py,pz)、看着 (ax,ay,az)。
     比极坐标好调 —— 改距离不会让相机绕着目标点跑到人物背后。 */
  function focusViewAbs(px, py, pz, ax, ay, az) {
    if (!FOCUS.hold) { var v1 = seatView(seat()); FOCUS.hold = { th: v1.th, ph: v1.ph, d: v1.d }; }
    // 相机减目标 = (sin(th)*cp*d, sin(ph)*d, cos(th)*cp*d)
    var dx = px - ax, dy = py - ay, dz = pz - az;
    var dist = Math.hypot(dx, dy, dz);
    if (dist > .01) {
      FOCUS.hold.th = Math.atan2(dx, dz);
      FOCUS.hold.ph = Math.asin(Math.max(-1, Math.min(1, dy / dist)));
      FOCUS.hold.d = dist;
    }
    FOCUS.aim = { x: ax, y: ay, z: az };
    focusCamSet(FOCUS.hold.th, FOCUS.hold.ph, FOCUS.hold.d);
    return { px: px, py: py, pz: pz, ax: ax, ay: ay, az: az };
  }
  /* ---------- 点小人：头顶冒一句话 ----------
     气泡是 DOM（不进 3D、不加 draw call），每帧按小人头顶位置摆。
     只在专注模式里出现；点她不影响计时、不算 Win、不加金币。 */
  var TAP_KEYS = ["comp.tap1","comp.tap2","comp.tap3","comp.tap4","comp.tap5",
                  "comp.tap6","comp.tap7","comp.tap8","comp.tap9","comp.tap10"];
  function bubbleEl() {
    if (!S.bubbleEl) {
      var el = document.createElement("div");
      el.className = "comp-bubble glass";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
      S.bubbleEl = el;
    }
    return S.bubbleEl;
  }
  /* 挑一句：随机，但不连着重复上一句 */
  function tapLine() {
    var i = Math.floor(Math.random() * TAP_KEYS.length);
    if (TAP_KEYS.length > 1 && i === FOCUS.lastTap) i = (i + 1) % TAP_KEYS.length;
    FOCUS.lastTap = i;
    return TAP_KEYS[i];
  }
  /* 点小人：弹一句话 + 她做个小反应 */
  function focusTap() {
    if (!FOCUS.on) return false;
    var el = bubbleEl();
    el.textContent = T_(tapLine());
    el.classList.add("is-on");
    FOCUS.bubbleUntil = performance.now() + 3000;
    // 小反应：抬头看你一眼 / 眨眨眼 / 挥下手 —— 全部用现有动作，不新建姿势
    if (window.CharsV3) {
      var r = Math.random();
      if (r < .4 && CharsV3.poseNow) CharsV3.poseNow("stand");
      else if (r < .7 && CharsV3.faceNow) CharsV3.faceNow("blink", 1200);
      else if (CharsV3.poseNow) CharsV3.poseNow("wave");
    }
    return true;
  }
  /* 气泡每帧跟着头顶走；3 秒后自己淡出 */
  function focusBubbleTick(now) {
    var el = S.bubbleEl;
    if (!el) return;
    if (FOCUS.bubbleUntil && now > FOCUS.bubbleUntil) {
      FOCUS.bubbleUntil = 0;
      el.classList.remove("is-on");
      return;
    }
    if (!FOCUS.bubbleUntil) return;
    var p = window.CharsV3 && CharsV3.personPos ? CharsV3.personPos() : null;
    if (!p) return;
    var sp = project(p.x, 1.62, p.z);     // 头顶上方一点
    if (!sp) { el.classList.remove("is-on"); FOCUS.bubbleUntil = 0; return; }
    el.style.left = Math.round(sp.x) + "px";
    el.style.top = Math.round(sp.y) + "px";
  }
  function focusPlant(k) {
    FOCUS.plantK = Math.max(0, Math.min(1, k));
    if (!DESK_PLANT) return;
    var s = .55 + .45 * FOCUS.plantK;
    DESK_PLANT.scale.set(s, s, s);
  }
  function focusEnter(seatKey, viewKey) {
    if (FOCUS.on) return;
    if (seatKey && SEATS[seatKey]) FOCUS.seatKey = seatKey;
    if (viewKey && VIEWS[viewKey]) FOCUS.viewKey = viewKey;
    var s = seat();
    FOCUS.on = true; FOCUS.mode = "type";
    // 盆栽进度不清零：出门再回来时接着上次长（第一次进来本来就是 0）
    focusPlant(FOCUS.plantK);
    applySeatLook(s, "type");
    if (window.CharsV3) {
      // 滑行起点 = 走到座位前面的**那一刻**的位置（不是刚进专注区时的位置，
      // 否则人从门口一路直线滑到座位，中间会穿过家具）
      var slideFrom = function () {
        var p = CharsV3.personPos ? CharsV3.personPos() : null;
        return { x: p ? p.x : s.walk.x, z: p ? p.z : s.walk.z };
      };
      var p0 = slideFrom();
      var ok = CharsV3.walkToDone ? CharsV3.walkToDone(s.walk.x, s.walk.z, function () {
        var q = slideFrom();
        FOCUS.slide = { t0: performance.now(), x0: q.x, z0: q.z };
      }) : false;
      if (!ok) FOCUS.slide = { t0: performance.now(), x0: p0.x, z0: p0.z };
    }
    FOCUS.camBack = { th: ICAM.th, ph: ICAM.ph, d: ICAM.d };
    // 镜头缓动到座位视角，但**只是缓动一次**，之后就交还给手势（单指转、双指缩放）
    FOCUS.hold = null;
    var sc = seatCam(s);
    FOCUS.aim = { x: sc.aim.x, y: sc.aim.y, z: sc.aim.z };
    var v = seatView(s);
    FOCUS.cam = { from: { th: ICAM.th, ph: ICAM.ph, d: ICAM.d },
                  to: { th: v.th, ph: v.ph, d: v.d }, t0: performance.now() };
    FOCUS.idleAt = performance.now() + 90000 + Math.random() * 90000;
  }
  function focusLeave(resetPlant) {
    if (!FOCUS.on) return;
    FOCUS.on = false; FOCUS.slide = null; FOCUS.seated = false;
    if (window.CharsV3 && CharsV3.stand) CharsV3.stand();
    // 盆栽复位只在**真正结束陪伴**时做（resetPlant）——
    // 只是出门的话，进度和盆栽要留着，回来接着看
    if (resetPlant && DESK_PLANT) DESK_PLANT.scale.set(1, 1, 1);
    // 机位缓动回进来时的样子，缓动完就把相机交还给手势通道
    if (FOCUS.camBack) {
      var back = FOCUS.camBack;
      FOCUS.hold = null;
      FOCUS.cam = { from: { th: ICAM.th, ph: ICAM.ph, d: ICAM.d }, to: back, t0: performance.now() };
      FOCUS.camBack = null;
    } else { FOCUS.hold = null; }
    // 目标点交还给 updateCam（它会重新跟人）—— 必须清空 aim，
    // 否则镜头一直瞄着书桌不走
    FOCUS.aim = null;
    // 收起气泡
    FOCUS.bubbleUntil = 0;
    if (S.bubbleEl) S.bubbleEl.classList.remove("is-on");
  }
  /* 点椅子/书桌 → 走回去坐好（坐下后镜头回到书桌视角） */
  function focusSit() {
    if (!FOCUS.on) return false;
    var s = seat();
    FOCUS.seated = true;
    var sc = seatCam(s);
    FOCUS.aim = { x: sc.aim.x, y: sc.aim.y, z: sc.aim.z };   // 坐回去 → 瞄座位
    applySeatLook(s, FOCUS.mode);
    if (window.CharsV3 && CharsV3.walkToDone) {
      var slideFrom = function () {
        var q = window.CharsV3 && CharsV3.personPos ? CharsV3.personPos() : null;
        return { x: q ? q.x : s.walk.x, z: q ? q.z : s.walk.z };
      };
      // 机位缓动**立刻开始**（不等她走到位）：走到位要好几秒，
      // 这期间目标点已经是新的、机位还是旧的 → 相机会跑到「旧机位 + 新目标点」的错位地方
      var v = seatView(s);
      FOCUS.cam = { from: { th: ICAM.th, ph: ICAM.ph, d: ICAM.d }, to: { th: v.th, ph: v.ph, d: v.d }, t0: performance.now() };
      var p0 = slideFrom();
      var ok = CharsV3.walkToDone(s.walk.x, s.walk.z, function () {
        var q = slideFrom();
        FOCUS.slide = { t0: performance.now(), x0: q.x, z0: q.z };
      });
      if (!ok) FOCUS.slide = { t0: performance.now(), x0: p0.x, z0: p0.z };
    }
    return true;
  }
  /* 点地面走开 → 站起来走过去。**不自动回椅子**（M5 第 5 步） */
  function focusUnsit() {
    if (!FOCUS.on) return false;
    FOCUS.seated = false;
    FOCUS.slide = null;          // 不清掉的话，focusTick 会每帧把她按回椅子上
    // 目标点交还给 updateCam（它会跟人走）—— 她走开时不能还瞄着桌子
    FOCUS.aim = null;
    if (window.CharsV3 && CharsV3.stand) CharsV3.stand();
    return true;
  }
  function focusPose(state) {
    if (!FOCUS.on) return;
    // 走开了就别再把她按回椅子上（M5 第 5 步：专注时能走动）
    if (!FOCUS.seated) return;
    // 正在走路的话也别打断（会把人冻在路中间，walkToDone 的回调也就不会触发）
    var pp = window.CharsV3 && CharsV3.state ? CharsV3.state() : null;
    if (pp && pp.rawMode === "walk") return;
    FOCUS.mode = state || "type";
    var s = seat();
    applySeatLook(s, FOCUS.mode);
    if (window.CharsV3 && CharsV3.sit) {
      var p = CharsV3.personPos ? CharsV3.personPos() : s;
      CharsV3.sit(p.x, p.z, s.face, seatPose(FOCUS.mode), s.y);
    }
  }
  /* ---------- 姿势 / 道具（M5 第 3 步 · 地基）----------
     companion 传的是**语义**（type 专注 / sit 抬头看你 / game 休息 / happy 庆祝），
     每个座位把它翻成自己的 chibi 姿势。 */
  function seatPose(state) {
    var s = seat();
    if (state === "type") return s.chibi;                 // 专注时的姿势
    if (state === "sit") return s.look || s.chibi;        // 抬头看你一眼
    if (state === "game") return s.game || state;         // 休息（床上还是躺着）
    return state;                                         // happy 直接用 chibi 自带的
  }
  /* 道具 + 姿势覆写：只有「基准姿势」才带（休息 / 庆祝的时候书先收起来） */
  function applySeatLook(s, mode) {
    if (!window.CharsV3) return;
    // 「基准姿势」= 专注中（type）或这个座位自己的默认姿势 —— 这两种才带书和手臂覆写
    var base = (mode === "type" || mode === s.chibi);
    if (CharsV3.setProp) CharsV3.setProp(base ? s.prop : null);
    if (CharsV3.setPoseOver) {
      // over = 骨架（躺着的人就算换姿势也得躺着）；overBase = 只有基准姿势才有
      var ov = null;
      if (s.over || (base && s.overBase)) {
        ov = {};
        var k;
        if (s.over) for (k in s.over) ov[k] = s.over[k];
        if (base && s.overBase) for (k in s.overBase) ov[k] = s.overBase[k];
      }
      CharsV3.setPoseOver(ov);
    }
  }
  /* ---------- 换座位（专注中也能换）----------
     **计时不重置**：companion 的 s.acc / s.runAt 一个字不碰。
     也不走 focusLeave / focusEnter —— 那会复位盆栽、清掉气泡和机位备份。
     做法：改座位 → 换道具和姿势 → 镜头缓动到新机位 → 她走过去坐下。 */
  function focusSetSeat(key) {
    if (!FOCUS.on) return false;
    var s = SEATS[key];
    if (!s) return false;
    if (FOCUS.seatKey === key) return true;
    FOCUS.seatKey = key;
    FOCUS.mode = "type";
    FOCUS.seated = true;
    applySeatLook(s, "type");
    var sc = seatCam(s);
    FOCUS.aim = { x: sc.aim.x, y: sc.aim.y, z: sc.aim.z };
    // 机位缓动**立刻开始**（她走过去要好几秒，不能等到了才动镜头 ——
    // 那几秒里目标点已经是新的、机位还是旧的 → 相机跑到错位的地方）
    var v = seatView(s);
    FOCUS.cam = { from: { th: ICAM.th, ph: ICAM.ph, d: ICAM.d }, to: { th: v.th, ph: v.ph, d: v.d }, t0: performance.now() };
    if (window.CharsV3 && CharsV3.walkToDone) {
      var slideFrom = function () {
        var q = window.CharsV3 && CharsV3.personPos ? CharsV3.personPos() : null;
        return { x: q ? q.x : s.walk.x, z: q ? q.z : s.walk.z };
      };
      var p0 = slideFrom();
      var ok = CharsV3.walkToDone(s.walk.x, s.walk.z, function () {
        var q = slideFrom();
        FOCUS.slide = { t0: performance.now(), x0: q.x, z0: q.z };
      });
      if (!ok) FOCUS.slide = { t0: performance.now(), x0: p0.x, z0: p0.z };
    }
    return true;
  }
  /* ---------- 换视角（并肩 / 面对面）----------
     专注中也能切，**计时不重置**（companion 的 s.acc / s.runAt 一个字不碰），
     也不走 focusLeave / focusEnter —— 那是会复位盆栽、清掉机位备份的。
     只有书桌场景有视角（沙发 / 床上是纯 3D，没有屏幕空间的前景层）。 */
  function focusSetMode(key) {
    if (!FOCUS.on) return false;
    var v = VIEWS[key];
    if (!v) return false;
    if (FOCUS.viewKey === key) return true;
    FOCUS.viewKey = key;
    var s = seat();
    if (s.useView) {
      var c = seatCam(s);
      FOCUS.aim = { x: c.aim.x, y: c.aim.y, z: c.aim.z };
      var b = seatViewOf(c.aim, c.cam);
      // 机位缓动立刻开始（别等下一帧：目标点和机位必须同时换）
      FOCUS.cam = { from: { th: ICAM.th, ph: ICAM.ph, d: ICAM.d }, to: { th: b.th, ph: b.ph, d: b.d }, t0: performance.now() };
      FOCUS.hold = null;
    }
    return true;
  }
  function focusProgress(k) { if (FOCUS.on) focusPlant(k); }
  function focusReward() { if (FOCUS.on) focusPlant(0); }
  function focusPot() { if (FOCUS.on) focusPlant(FOCUS.plantK); }
  function focusCheer() {
    if (!FOCUS.on) return;
    focusPose("happy");
    setTimeout(function () { if (FOCUS.on) focusPose("type"); }, 4200);
  }
  function focusIdle(now) {
    if (!FOCUS.on || FOCUS.mode !== "type") return;
    if (now < FOCUS.idleAt) return;
    FOCUS.idleAt = now + 90000 + Math.random() * 90000;   // 一两分钟一次
    // **转头看向镜头**（M5 第 5 步）—— 不然整段时间只能看到背影。
    // 用 chars-v3.js 的 CharsV3.lookAt（转的是 chibi 现有的 head 组，chibi.js 没改）
    if (window.CharsV3 && CharsV3.lookAt && S.cam) {
      var cp = S.cam.position;
      CharsV3.lookAt(cp.x, cp.z, 3400);
    }
    focusPose("sit");                       // 抬头看你一眼
    setTimeout(function () { if (FOCUS.on && FOCUS.mode === "sit") focusPose("type"); }, 3400);
  }

  /* 专注时每帧要动的：镜头缓动 + 人滑到椅子上 + 偶尔的小动作 */
  function focusTick(now) {
    if (FOCUS.cam) {
      var k = Math.min(1, (now - FOCUS.cam.t0) / 900), e = k * k * (3 - 2 * k);
      focusCamSet(
        FOCUS.cam.from.th + (FOCUS.cam.to.th - FOCUS.cam.from.th) * e,
        FOCUS.cam.from.ph + (FOCUS.cam.to.ph - FOCUS.cam.from.ph) * e,
        FOCUS.cam.from.d + (FOCUS.cam.to.d - FOCUS.cam.from.d) * e);
      if (k >= 1) FOCUS.cam = null;
    }
    // 动画一结束就不再写机位 —— 镜头交还给手势，玩家可以单指拖动环视、双指捏合缩放
    if (FOCUS.slide && window.CharsV3 && CharsV3.sit) {
      var sk = Math.min(1, (now - FOCUS.slide.t0) / 600), se = sk * sk * (3 - 2 * sk);
      var ss = seat();
      CharsV3.sit(FOCUS.slide.x0 + (ss.x - FOCUS.slide.x0) * se,
                   FOCUS.slide.z0 + (ss.z - FOCUS.slide.z0) * se,
                   ss.face, seatPose(FOCUS.mode), ss.y * se);
      if (sk >= 1) FOCUS.slide = null;
    }
    if (FOCUS.on) focusIdle(now);
    focusBubbleTick(now);
  }
  /* 椅子前面那块能站的地（从椅子上起身时先退到这儿） */
  function seatSpot() {
    var w = seat().walk;
    var t = nearestWalkable(w.x, w.z);
    return t || { x: w.x, z: w.z };
  }

  /* ---------- 屋里点家具（M5 第 5 步）----------
     射线打屋里的家具组，返回那件家具的 id（desk / chair / bed / sofa…），
     没打到家具就返回 null（= 点的是地面）。 */
  var FURN_GROUP = null;
  function hitFurn(cx, cy) {
    var b = window.__bench;
    if (!b || !b.renderer || !S.on) return null;
    var cam = S.cam;
    if (!cam) return null;
    var r = b.renderer.domElement.getBoundingClientRect();
    var ndx = ((cx - r.left) / r.width) * 2 - 1;
    var ndy = -((cy - r.top) / r.height) * 2 + 1;
    if (!FURN_GROUP) {
      // 家具组是场景里的一个 Group：按名字找它
      FURN_GROUP = S.scene ? S.scene.getObjectByName('indoor-furniture') : null;
    }
    if (!FURN_GROUP) return null;
    var ray = new T.Raycaster();
    ray.setFromCamera(new T.Vector2(ndx, ndy), cam);
    var hits = ray.intersectObject(FURN_GROUP, true);
    for (var i = 0; i < hits.length; i++) {
      var o = hits[i].object;
      while (o) {
        if (o.userData && o.userData.furnId) return o.userData.furnId;
        o = o.parent;
      }
    }
    return null;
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
    // 常驻的「出去」按钮：进屋后一直都在（不管有没有开始专注）
    if (!S.outEl) {
      var ob2 = document.createElement('button');
      ob2.type = 'button'; ob2.className = 'indoor-out glass';
      ob2.id = 'indoor-out';
      ob2.setAttribute('data-ico', 'doorout');
      var ot = document.createElement('span');
      ot.textContent = T_('indoor.leave');
      ot.setAttribute('data-i18n', 'indoor.leave');
      ob2.appendChild(ot);
      ob2.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); leaveRoom(); });
      // 图标：Icons.decorate(el) 查的是 el 的后代（不含 el 自己），
      // 所以这里直接把 svg 插到按钮最前面（文字在后面的 span 里）
      if (window.Icons && Icons.svg) {
        ob2.insertAdjacentHTML('afterbegin', Icons.svg('doorout', 17));
        var ico = ob2.firstElementChild;
        if (ico) ico.dataset.name = 'doorout';
      }
      document.body.appendChild(ob2);
      S.outEl = ob2;
    }
  }

  /* 世界坐标 → 屏幕坐标（用渲染用的那只相机算） */
  function project(x, y, z) {
    var b = window.__bench;
    if (!b) return null;
    var cam = (S.on && S.cam) ? S.cam : b.cam;      // 屋里用屋里那只相机
    if (!cam) return null;
    cam.updateMatrixWorld();
    var v = new T.Vector3(x, y, z);
    v.project(cam);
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
    apply: function (R) {
      // 面对面模式：镜头只允许小范围转动 —— 那层前景是屏幕空间的 SVG，转太多就露馅
      // 机位动画期间不钳（动画路径是故意的，不然会和钳制打架，画面会一跳一跳）
      var lim = FOCUS.cam ? null : viewLimit();
      if (lim) {
        var b = seatViewOf(seatCam(seat()).aim, seatCam(seat()).cam);
        var nt = clamp(R.th, b.th - lim.th, b.th + lim.th);
        var np = clamp(R.ph, b.ph - lim.ph, b.ph + lim.ph);
        var nd = clamp(R.d, b.d - lim.d, b.d + lim.d);
        if (nt !== R.th || np !== R.ph || nd !== R.d) {
          R.th = nt; R.ph = np; R.d = nd;
          // 手势通道内部的值也要拉回来（不然它会一直往越界方向推）
          if (window.WorldGesture && WorldGesture.setState) WorldGesture.setState({ th: nt, ph: np, d: nd });
        }
      }
      ICAM.th = R.th; ICAM.ph = R.ph; ICAM.d = R.d;
    },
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
      showOutBtn(true);
      pushBackGuard();
      // 相机：从门口那一眼看进来
      ICAM.tx = ROOM.enter.x; ICAM.tz = ROOM.enter.z;
      ICAM.th = .45; ICAM.ph = .46; ICAM.d = 4.2;
      bindGesture(true);
      // 小人搬进室内场景：站在门里，脸朝着屋里
      if (window.CharsV3 && CharsV3.enterIndoor) {
        CharsV3.enterIndoor(S.scene, ROOM.enter.x, ROOM.enter.z, 0);
      }
      // 出门前在专注 → 回来自动接着进专注区（同一个计时）
      if (S.resumeFocus) {
        S.resumeFocus = false;
        setTimeout(function () { focusEnter(); }, 120);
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
      showOutBtn(false);
      popBackGuard();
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
      furnReady(function () {
        swap(true);
        fade(false);
        setTimeout(function () {
          S.busy = false;
          if (cb) cb();
          // 淡入期间就点了「出去」→ 这时候排上队，等淡入完了再出去
          if (S.pendingExit) { var pe = S.pendingExit; S.pendingExit = null; exit(pe); }
        }, FADE_MS);
      });
    }, FADE_MS);
    return true;
  }

  /* 出门（常驻的「出去」按钮 / Esc 键 /「回到小岛」都走这里）：
     —— 只把人带出屋、场景换回室外、相机交还手势通道；
     —— **不结束专注计时**：计时条留在屏幕上，盆栽进度照常，
        回到屋里再进去能接着看到同一个计时。
     结束整个陪伴是另一件事（专注卡右上角的 × → Companion.quit）。 */
  /* 「出去」按钮：只在屋里显示（出屋就藏起来） */
  /* ---- 手机返回手势：在屋里时返回 = 出门（拦不住也不影响别的） ---- */
  function pushBackGuard() {
    if (S.histPushed) return;
    try {
      history.pushState({ winsIndoor: 1 }, '');
      S.histPushed = true;
    } catch (e) { }
  }
  function popBackGuard() {
    if (!S.histPushed) return;
    S.histPushed = false;
    S.histPopping = true;        // history.back() 是异步的，popstate 稍后才来
    try { history.back(); } catch (e) { S.histPopping = false; }
  }
  function showOutBtn(on) {
    if (!S.outEl) return;
    S.outEl.classList.toggle('on', !!on);
  }
  /* 返回手势来了：人在屋里 → 当成「出门」，再压回一条历史（这样连按返回也是出门，不会退出网页） */
  window.addEventListener('popstate', function () {
    if (S.histPopping) { S.histPopping = false; return; }   // 是我们自己弹掉的那条历史
    if (!S.on) return;
    leaveRoom();
  });
  function leaveRoom(cb) {
    if (!S.on) return false;
    var wasFocus = FOCUS.on;
    // 出屋前把专注区收起来（人站起来、盆栽复位、镜头交还手势）——
    // 但**不动计时**：计时在 companion.js 里，和这一段无关
    if (wasFocus) focusLeave(false);   // 出门：不复位盆栽（进度留着）
    // 记住「刚才在专注」→ 回到屋里时自动进专注区
    S.resumeFocus = wasFocus;
    // 出门后 2 秒内不弹「进去坐坐」胶囊。
    // 冷却要在**出屋一开始**就设 —— exit() 有两段 300ms 的转场延迟，
    // 等回调里再设的话，那 600ms 里胶囊已经弹出来了。
    S.doorHoldUntil = performance.now() + 2000;
    exit(function () { if (cb) cb(); });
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

  /* ---------- 浮层清单（统一登记在一处）----------
     门口那个「进去坐坐」是浮在最上层的：只要有别的浮层开着，它就会盖住菜单第一项、
     还会抢到点击（面板本身又是半透明的，它会被糊在面板底下，看着就像浮在上面）。
     所以：**有任何一样浮层开着，就把它藏起来让位**。
     以后新增浮层，只要往下面这张表里加一条 id 就行；
     body 上的 class 和现成的 API（抽屉 / 引导 / 开场镜头）也写在这同一个函数里。 */
  var OVERLAY_IDS = [
    "i3-more",         // 「更多」菜单
    "i3-time-pop",     // 右上角的时间选项
    "i3-placing",      // 摆放 / 开田的提示条
    "i3-tip",          // 「先看看」提示浮层
    "energy-card",     // 今天有多少电
    "comp-setup",      // 一起做：选场景 / 选任务
    "settings-modal",  // 设置
    "import-confirm",  // 导入确认
    "printer-modal",   // 小票
    "farm-modal",      // 农场弹窗
    "chibi-modal"      // 角色预览
  ];
  function anyOverlayOpen() {
    var b = document.body;
    // 离开「小岛」这一屏的：聊天页 / 商店 / 历史 / 世界地图 / 设置页……
    if (b.dataset && b.dataset.hv && b.dataset.hv !== "home") return true;
    if (b.classList.contains("has-modal")) return true;             // 设置 / 小票 / 各种弹窗
    if (b.classList.contains("side-open")) return true;             // 右边小助手侧栏
    if (b.classList.contains("is-companion") || b.classList.contains("comp-choosing") || b.classList.contains("comp-asking")) return true;  // 一起做
    if (b.classList.contains("hp-open")) return true;               // 家园面板
    if (window.Sheet && Sheet.state && Sheet.state() !== "peek") return true;   // 抽屉半开 / 全开
    if (window.Onboarding && Onboarding.isActive && Onboarding.isActive()) return true;  // 引导
    if (window.IntroV3 && IntroV3.state) { var ist = IntroV3.state(); if (ist.started && !ist.done) return true; }  // 开场镜头
    for (var i = 0; i < OVERLAY_IDS.length; i++) {
      var el = document.getElementById(OVERLAY_IDS[i]);
      if (el && !el.hidden) return true;
    }
    if (document.querySelector(".m3-card:not([hidden])")) return true;   // 点东西弹出来的信息卡
    return false;
  }

  function updateDoor() {
    if (S.on || S.busy) { hideDoor(); return; }
    // 刚出门的 2 秒内不弹胶囊（出一次门弹一次，太吵）
    if (performance.now() < S.doorHoldUntil) { hideDoor(); return; }
    if (anyOverlayOpen()) { hideDoor(); return; }
    var d = door();
    if (!d || !window.CharsV3 || !CharsV3.personPos) { hideDoor(); return; }
    var p = CharsV3.personPos();
    if (!p) { hideDoor(); return; }
    var dist = Math.hypot(p.x - d.x, p.z - d.z);
    // 滞回：进了 NEAR_HOUSE 才显示，出了 FAR_HOUSE 才藏（站在边缘不会一闪一闪）
    if (S.doorNear) { if (dist > FAR_HOUSE) S.doorNear = false; }
    else { if (dist < NEAR_HOUSE) S.doorNear = true; }
    if (!S.doorNear) { hideDoor(); return; }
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
    // M5 第 3 步：进书桌专注区（选任务和时长 → 开始 → 走进来坐下）
    if (window.Companion && Companion.open) Companion.open(null, "desk");
    else showNotice();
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
  /* 室内相机（M5 第 5 步：360° 环视）
     —— 相机绕着**目标点**转（th 是轨道角，可以转一整圈）；
     —— 目标点默认跟着小人走（不在专注区时），专注时瞄桌面那片；
     —— 相机位置**锁在屋内**：出墙就是黑洞，所以按「到墙还有多远」把距离收回来；
     —— 离墙太近时（<0.45m）把相机往屋里挪一点，避免贴脸穿墙。 */
  /* 室内相机（M5 第 5 步：360° 环视）
     —— 相机绕着**目标点**转（th 是轨道角，可以转一整圈）；
     —— 目标点默认跟着小人走，专注时瞄桌面那片；
     —— **相机允许出墙**：书桌贴着后墙，转去看她正面时相机只能到墙外，
        硬拉回屋里会让她永远只能看到背影。
        出墙时那面墙几乎藏起来（updateWalls），墙外是暖米色背景 → 不露黑洞。
     —— 只留一条软限制：相机别离目标点太远（免得飞到房间外面找不着人）。 */
  function updateCam(dt) {
    var p = (window.CharsV3 && CharsV3.personPos) ? CharsV3.personPos() : null;
    var aim = FOCUS.aim;
    var tx = aim ? aim.x : (p ? p.x : ICAM.tx), tz = aim ? aim.z : (p ? p.z : ICAM.tz);
    var ty = aim ? aim.y : ICAM.ty;
    var k = Math.min(1, dt * 5);
    ICAM.tx += (tx - ICAM.tx) * k;
    ICAM.tz += (tz - ICAM.tz) * k;
    ICAM.ty += (ty - ICAM.ty) * k;
    var cp = Math.cos(ICAM.ph), sp = Math.sin(ICAM.ph);
    var d = ICAM.d;
    // 软限制：离目标点最远 6 米（超出就收回来）—— 防止镜头飞到屋外找不着人
    if (d > 6) d = 6;
    var sx = Math.sin(ICAM.th) * cp, sz = Math.cos(ICAM.th) * cp;
    S.cam.position.set(
      ICAM.tx + sx * d,
      ICAM.ty + sp * d,
      ICAM.tz + sz * d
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
    focusTick(performance.now());
    updateCam(rdt);
    updateWalls(rdt);
    updateFade(rdt);      // 桌上东西挡着她 → 淡出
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
    S.roomRoot = buildRoom();
    S.scene.add(S.roomRoot);
    /* 真模型家具：模型到了才挂（页面一加载就开始取，见文件末尾）。
       早挂会挂出一个空组 —— 那时候 FurnV3.make() 还取不到模型，
       而 furnAdded 一置真，后面模型到了也不会再挂一次。 */
    if (S.furnReady) attachReal();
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

  /* 真模型家具：页面刚加载就开始取那三个系列的 base64 GLB（约 1MB），
     不用等 __bench —— 玩家从室外走到门口要好几秒，这段时间正好把模型取回来。
     进屋转场还有 300ms 黑屏兜底，万一没取完也不至于看见半屋家具。 */
  if (window.FurnV3) window.FurnV3.load(onFurnLoaded);
  else onFurnLoaded();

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
    // 第 1b 步：屋里点地面走过去（家具和墙挡路）
    walkPath: walkPath,
    groundAt: groundAt,
    // 第 3 步：书桌专注区（陪伴模式的「书桌」场景）
    focusEnter: focusEnter, focusLeave: focusLeave, focusPose: focusPose,
    leaveRoom: leaveRoom,
    hitFurn: hitFurn,
    cam: function () { return S.cam; },   // 屋里那只相机（点人判定要用它）
    scene: function () { return S.scene; },   // 屋里那只场景（量室内 draw call 用）
    // 调试出口：看专注区内部状态（验收脚本用）
    focusDebug: function () {
      return { on: FOCUS.on, seated: FOCUS.seated, mode: FOCUS.mode, seat: FOCUS.seatKey,
               hasSlide: !!FOCUS.slide, slide: FOCUS.slide,
               hasCam: !!FOCUS.cam, aim: FOCUS.aim };
    },
    seatSpot: seatSpot,
    focusProgress: focusProgress, focusReward: focusReward, focusPot: focusPot,
    focusCheer: focusCheer, focusIdle: focusIdle, focusTap: focusTap,
    focusView: focusView, focusViewAbs: focusViewAbs,
    focusSit: focusSit, focusUnsit: focusUnsit,
    // M5 第 3 步：换座位（专注中可切，计时不重置）
    focusSetSeat: focusSetSeat,
    focusSeat: function () { return FOCUS.seatKey; },
    // M5 第 4 步：换视角（并肩 / 面对面），计时不重置
    focusSetMode: focusSetMode,
    // 遮挡淡出的当前状态（验收脚本用）：每件东西的不透明度
    fadeState: function () {
      return FADE_CANDS.map(function (c) {
        return { id: c.id, furnId: (c.group.userData && c.group.userData.furnId) || "",
                 op: +c.op.toFixed(3), mats: c.mats.length };
      });
    },
    focusView: function () { return FOCUS.viewKey; },
    seats: function () {
      return Object.keys(SEATS).map(function (k) { return { key: k, prop: SEATS[k].prop }; });
    },
    focusOn: function () { return FOCUS.on; },
    plantScale: function () { return DESK_PLANT ? +DESK_PLANT.scale.x.toFixed(4) : null; },
    project: project,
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