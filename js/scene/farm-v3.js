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
     一格 2.6m，一块田 2.2m —— 比旧岛大一号（新岛的尺度大）。
     编号从 100000 起：旧岛的田是 0~624，两边各算各的。 */
  var BASE = 100000;
  var COLS = 7, ROWS = 5;
  var CELL = 2.6;
  var X0 = 86, Z0 = 6;
  var PLOT = { x0: X0, z0: Z0, x1: X0 + COLS * CELL, z1: Z0 + ROWS * CELL };
  var FIELD_SIZE = 2.2;
  // 每块田 9 丛麦子（3×3），一丛 3 根秆 → 一块田 27 根
  var CLUMPS = [[-.55, -.55], [0, -.55], [.55, -.55],
                [-.55, 0], [0, 0], [.55, 0],
                [-.55, .55], [0, .55], [.55, .55]];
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
    return false;
  }
  function fieldAt(cell) {
    if (!window.Farm) return null;
    return Farm.fieldAt(cell) || null;
  }
  function isTillable(i) {
    var p = cellPos(i);
    if (!p) return false;
    if (fieldAt(i)) return false;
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
  var soilBed = null, soilRidge = null;
  var wheat = [null, null, null];  // 三个阶段各一个 InstancedMesh
  var wheatBorn = [[], [], []], wheatBase = [[], [], []], wheatLast = [[], [], []];
  var hl = null;                  // 开田模式的高亮方块
  var picking = false;
  var flashes = [];
  var matBed = null, matRidge = null, matWheat = null;

  /* ---------- 顶点色（art-spec 的 tintSolid 没导出，这里自己写一份） ---------- */
  function paint(geo, hex) {
    var c = A.srgb(hex), pos = geo.attributes.position;
    var arr = new Float32Array(pos.count * 3);
    for (var i = 0; i < pos.count; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
    return geo;
  }

  /* ==================== 土（照旧岛：土床 + 三条垄） ====================
     所有田的土合成两个网格：土床一个颜色，垄另一个颜色 —— 整片田 2 次 draw call。 */
  function soilGeos(list) {
    var beds = [], ridges = [];
    list.forEach(function (f) {
      var p = cellPos(f.cell); if (!p) return;
      var rot = f.rot || 0, cs = Math.cos(rot), sn = Math.sin(rot);
      function place(geo, ox, oz, oy) {
        var wx = p.x + ox * cs - oz * sn, wz = p.z + ox * sn + oz * cs;
        geo.applyMatrix4(new T.Matrix4().compose(
          new T.Vector3(wx, oy, wz),
          new T.Quaternion().setFromEuler(new T.Euler(0, rot, 0)),
          new T.Vector3(1, 1, 1)));
        return geo;
      }
      beds.push(place(new T.BoxGeometry(FIELD_SIZE, .16, FIELD_SIZE), 0, 0, .02));
      for (var i = -1; i <= 1; i++) {
        ridges.push(place(new T.BoxGeometry(FIELD_SIZE * .86, .13, .28), 0, i * .58, .13));
      }
    });
    return { beds: beds, ridges: ridges };
  }
  function rebuildSoil(list) {
    if (soilBed) { fieldGroup.remove(soilBed); soilBed.geometry.dispose(); soilBed = null; }
    if (soilRidge) { fieldGroup.remove(soilRidge); soilRidge.geometry.dispose(); soilRidge = null; }
    var g = soilGeos(list);
    if (!g.beds.length) return;
    soilBed = A.merge(g.beds, matBed, false);      // 贴地的土不投影：看不出来，白占一次 draw call
    soilRidge = A.merge(g.ridges, matRidge, false);
    fieldGroup.add(soilBed);
    fieldGroup.add(soilRidge);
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
  }
  function stopPick() {
    picking = false;
    if (hl) hl.visible = false;
    hideBar();
  }
  // 光标跟着走：绿 = 能开，红 = 不能开（和旧岛一样，只有一个方块跟着光标）
  function hoverAt(cx, cy) {
    if (!picking || !hl) return;
    var i = cellAtScreen(cx, cy);
    if (i == null) { hl.visible = false; return; }
    var p = cellPos(i);
    hl.visible = true;
    hl.position.set(p.x, .03, p.z);
    hl.material.color.setHex(isTillable(i) ? 0x9be38a : 0xe8826e);
  }
  // 点一下：能开就派 farm:site，不能开就提示换地方
  function pickAt(cx, cy) {
    var i = cellAtScreen(cx, cy);
    if (i == null || !isTillable(i)) return null;
    return { cell: i, rot: camRot() };
  }
  function noRoom() {
    if (window.FarmUI && FarmUI.toast) FarmUI.toast(T_("farm.noRoom"));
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
      burst: burst,
      cellPos: cellPos,
      cellIndex: cellIndex,
      tillable: tillableCells,
      project: project,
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

    matBed = A.matFlat(A.PAL.soilFurrow, .96);
    matRidge = A.matFlat(A.PAL.soilTop, .96);
    buildWheat();
    initParticles();

    // 开田模式的高亮方块（只有一个，跟着光标走）
    hl = new T.Mesh(new T.BoxGeometry(CELL, .04, CELL),
      new T.MeshBasicMaterial({ color: 0x9be38a, transparent: true, opacity: .38, depthWrite: false }));
    hl.visible = false;
    hl.raycast = function () { };
    scene.add(hl);

    document.addEventListener("farm:change", sync);
    document.addEventListener("farm:stage", function (e) {
      var d = e.detail || {};
      var p = cellPos(d.cell);
      if (p) flashAt(p.x, p.z, d.stage === 2 ? 0xf2c14e : 0x9be38a);
      if (window.Sound) Sound.play("grow");
    });

    // 逻辑层只算「本岛」的田（别的世界存的田不占新岛的名额）
    if (window.Farm && Farm.setCellScope) Farm.setCellScope(mine);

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
    })();
  }

  /* ==================== 对外 ==================== */
  window.FarmV3 = {
    start: start,
    api: api,
    sceneApi: farmSceneApi,
    // 面板 / 小人 / 点击处理用得到的小工具
    picking: function () { return picking; },
    pickAt: pickAt,
    hoverAt: hoverAt,
    stopPick: stopPick,
    noRoom: noRoom,
    cellIndex: cellIndex,
    cellPos: cellPos,
    mine: mine,
    // 小人进农田区时站的位置（田片区南边，离田近）
    personSpot: function () { return { x: PLOT_CX, z: Z0 - 2.2 }; },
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