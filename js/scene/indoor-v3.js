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

  // 桌子：桌面 + 四条腿
  function table(g, cx, cz, w, d, h, mat, matTop) {
    bx(g, w, .08, d, matTop || mat, cx, h, cz);
    var lx = w / 2 - .08, lz = d / 2 - .08;
    [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]].forEach(function (p) {
      bx(g, .09, h - .04, .09, mat, cx + p[0], (h - .04) / 2, cz + p[1]);
    });
  }
  // 椅子：座面 + 靠背 + 四条腿
  function chair(g, cx, cz, mat) {
    bx(g, .46, .08, .46, mat, cx, .44, cz);
    bx(g, .46, .46, .08, mat, cx, .68, cz + .19);
    [[-.17, -.17], [.17, -.17], [-.17, .17], [.17, .17]].forEach(function (p) {
      bx(g, .08, .44, .08, mat, cx + p[0], .22, cz + p[1]);
    });
  }
  // 书架：两片侧板 + 四层板 + 几本书
  function shelf(g, cx, cz, mat) {
    var w = .46, d = 1.9, h = 1.5;
    bx(g, .06, h, d, mat, cx - w / 2, h / 2, cz);
    bx(g, .06, h, d, mat, cx + w / 2, h / 2, cz);
    [.06, .56, 1.06, 1.46].forEach(function (y) { bx(g, w, .05, d, mat, cx, y, cz); });
    var cols = [A.PAL.doorRed, A.PAL.doorTeal, A.PAL.doorMustard, A.PAL.doorBlue, A.PAL.flowerCoral, A.PAL.leafMid];
    for (var i = 0; i < 6; i++) {
      var bw = .1 + (i % 3) * .04, bh = .3 + (i % 2) * .08;
      var base = (i < 3) ? .09 : .59;
      bx(g, bw, bh, .26, A.matFlat(cols[i % cols.length], .9),
        cx - .14 + (i % 3) * .13, base + bh / 2, cz - .62 + Math.floor(i / 3) * 1.2);
    }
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
      glass: A.mat(A.PAL.glassDay, { rough: .35, ei: .12, emissive: 0x6d8fa4, transparent: true, opacity: .5 }).clone()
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
    regWall(g, 'x', wx, R.z0 - t, R.z1 + t);
    return g;
  }

  /* —— 家具（不进墙组，不参与淡出） —— */
  function buildFurniture() {
    var R = ROOM, W = R.x1 - R.x0, D = R.z1 - R.z0;
    var g = new T.Group();
    var mWoodD = A.matWood(2, true);
    var mFloor = A.matWood(5, false);

    /* 地板 */
    var floor = bx(g, W + R.wallT * 2, .18, D + R.wallT, mFloor, 0, -.09, 0, false);
    floor.receiveShadow = true;

    /* 书桌（窗下）+ 椅子 + 桌上小盆栽 —— 专注区 */
    table(g, 1.5, -2.85, 1.7, .62, .72, mWoodD);
    hit(.62, 2.38, -3.18, -2.52);
    chair(g, 1.5, -2.05, mWoodD);
    hit(1.24, 1.76, -2.31, -1.79);
    bx(g, .18, .2, .18, A.matFlat(A.PAL.roofClay, .9), 2.16, .86, -2.86);
    bx(g, .26, .22, .26, A.matFlat(A.PAL.leafMid, .9), 2.16, 1.06, -2.86);

    /* 床（靠左墙）—— 陪伴区 */
    bx(g, 1.5, .26, 2.1, mWoodD, -2.85, .13, .6);
    bx(g, 1.42, .18, 2.0, A.matFlat(A.PAL.wallMint, .92), -2.85, .35, .6);
    bx(g, .9, .14, .42, A.matFlat(A.PAL.fence, .88), -2.85, .5, -.13);
    hit(-3.62, -2.08, -.47, 1.67);

    /* 书架（靠右墙）—— 陪伴区 */
    shelf(g, 3.48, 1.2, mWoodD);
    hit(3.22, 3.74, .22, 2.18);

    /* 地毯 + 小凳（陪伴区，助手站的地方附近） */
    bx(g, 2.4, .03, 1.7, A.matFlat(A.PAL.wallPink, .95), -.3, .015, 1.0, false);
    bx(g, .5, .07, .5, A.matFlat(A.PAL.doorMustard, .9), -.3, .36, 1.0);
    bx(g, .12, .32, .12, A.matFlat(A.PAL.woodDark, .9), -.3, .16, 1.0);
    hit(-.58, -.02, .72, 1.28);

    /* 落地灯（后右角） */
    var lx = 3.3, lz = -2.85;
    bx(g, .3, .06, .3, A.matFlat(A.PAL.woodDark, .9), lx, .03, lz);
    bx(g, .07, 1.3, .07, A.matFlat(A.PAL.woodDark, .9), lx, .68, lz);
    bx(g, .4, .3, .4, A.matFlat(A.PAL.fence, .88), lx, 1.45, lz);
    hit(lx - .2, lx + .2, lz - .2, lz + .2);

    A.mergeByMaterial(g);
    return g;
  }

  function buildRoom() {
    BOXES.length = 0;
    WALLS.length = 0;
    var root = new T.Group();
    root.add(buildWallN());
    root.add(buildWallS());
    root.add(buildWallW());
    root.add(buildWallE());
    root.add(buildFurniture());
    return root;
  }

  /* ---------- 室内相机 ---------- */
  function buildCam() {
    var c = new T.PerspectiveCamera(ILIM.fov, 1.6, .5, 1200);
    c.position.set(0, 4, 6);
    c.lookAt(0, 1.05, 0);
    return c;
  }

  /* ---------- 灯光：屋里自己的 ---------- */
  function buildLights(sc) {
    sc.add(new T.HemisphereLight(0xfff3de, 0x8a7a62, .5));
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
    var fill = new T.DirectionalLight(0xdfe8f2, .2);
    fill.position.set(-3.4, 2.6, 4.2);
    sc.add(fill);
    var lamp = new T.PointLight(0xffd9a0, .5, 5.5);
    lamp.position.set(3.3, 1.45, -2.85);
    sc.add(lamp);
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
      // 8 米的采样半径会把整间屋糊成一块脏斑。屋里换成小半径 + 同步缩小的深度阈值。
      S.ssao.kernelRadius = .5;
      S.ssao.minDistance = .000025;
      S.ssao.maxDistance = .00055;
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