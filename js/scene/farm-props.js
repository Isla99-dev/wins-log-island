/* 农田牧场区的真模型（Quaternius CC0）
 *   · 模型数据：js/scene/farm-models.js（建筑 + 麦子）、js/scene/farm-animals.js（动物）
 *     —— 都是开发期脚本从 FBX 转出来的 base64 GLB（单网格：POSITION/NORMAL/COLOR_0/uint32 索引），
 *     文件头写着「脚本生成，不要手改」，不要手改。
 *   · 进农田区才用动态 script 标签加载 —— 启动时不占首屏流量。
 *   · 摆放表 = 一份数据：模型 id、格子编号、朝向、占格（宽×深，单位=格）。
 *     后面商店（C 轮）直接读这张表，所以 id 命名要稳定、好读。
 *   · 动物：许可还没最终确认（见 models-incoming/SOURCES.md），这一轮只在内部测试用，
 *     默认**关**（?farmanimals=1 可以临时打开）。
 *
 * 格子：道具格子表（200000 起）和开田格子表（100000 起）**同一格宽、同一格线**，
 *   开田格 (c, r) = 道具格 (c + 15, r + 12) —— 两张表对得上，
 *   「道具压住了哪几格田」是算出来的，不是另写一份坐标。
 */
window.FarmProps = (function () {
  var T = window.THREE;

  /* ---------- 道具格子表 ---------- */
  var PBASE = 200000, PCOLS = 24, PROWS = 20;
  var C0 = 15, R0 = 12;        // 开田格相对道具格的偏移（道具表往西往北多出 15 列 12 行）
  var CELL = 1.75;             // 和开田格子表同一格（数值从 FarmV3.grid() 拿，这里只是兜底）

  /* ---------- 摆放表 ----------
     id     模型 id（= FARM_MODELS 里的键，也是商店那一轮的货号）
     cell   道具格子编号（200000 + 行 * 24 + 列）
     rot    绕 y 的转角（弧度）
     fw/fd  占格：宽 × 深，单位=格（1 格 = 1.75m）
     shadow 是否投影（只有大件投影，小件和动物不投影 —— 省阴影通道的 draw call）
     位置全是格子编号，逻辑里不写死坐标。 */
  var LAYOUT = [
    /* 大件：谷仓和筒仓靠后（镜头从南边往北看，靠后 = 不挡田） */
    { id: 'barn',      cell: 200327, rot: 0,          fw: 3, fd: 3, shadow: true },   // 开田格 (0,1)
    { id: 'bigBarn',   cell: 200399, rot: 0,          fw: 3, fd: 3, shadow: true },   // 开田格 (0,4)
    { id: 'silo',      cell: 200088, rot: 0,          fw: 2, fd: 2, shadow: true },
    { id: 'windmill',  cell: 200048, rot: 0,          fw: 3, fd: 1, shadow: true },
    { id: 'smallBarn', cell: 200199, rot: 0,          fw: 3, fd: 3, shadow: true },
    { id: 'openBarn',  cell: 200195, rot: 0,          fw: 3, fd: 3, shadow: true },
    { id: 'chickenCoop', cell: 200052, rot: 0,         fw: 2, fd: 2, shadow: false },
    { id: 'well',      cell: 200202, rot: 0,          fw: 1, fd: 1, shadow: false },
    /* 围栏：沿场院围一圈，四角互相压住（围栏 5.89m，间距 5.25m，所以角上会搭上一点） */
    { id: 'fence',     cell: 200076, rot: 0,          fw: 4, fd: 1, shadow: false },
    { id: 'fence2',    cell: 200101, rot: Math.PI / 2, fw: 1, fd: 4, shadow: false },
    { id: 'fence',     cell: 200148, rot: 0,          fw: 4, fd: 1, shadow: false },
    { id: 'fence2',    cell: 200098, rot: Math.PI / 2, fw: 1, fd: 4, shadow: false },
    /* 动物：许可待确认，默认不摆（见文件头） */
    { id: 'chicken',   cell: 200051, rot: 0,          fw: 1, fd: 1, shadow: false },
    { id: 'duck',      cell: 200053, rot: 0,          fw: 1, fd: 1, shadow: false },
    { id: 'cow',       cell: 200099, rot: 0,          fw: 1, fd: 2, shadow: false },
    { id: 'pig',       cell: 200124, rot: 0,          fw: 1, fd: 1, shadow: false },
    { id: 'sheep',     cell: 200123, rot: 0,          fw: 1, fd: 1, shadow: false }
  ];
  var ANIMAL_IDS = ['chicken', 'cow', 'duck', 'pig', 'sheep'];

  /* ---------- 动物开关 ----------
     **默认显示**（线上线下都显示）。
     网址加 #animals=off 可以藏起来（截图检查用）；#animals=on 又是打开。
     许可万一最后没谈成，把默认改成关、再推一次就行 —— 动物的数据单独放一个文件
     （js/scene/farm-animals.js），关着的时候连数据都不下载。 */
  var animalsOn = true;
  (function () {
    var m = /[#&]animals=(on|off)/.exec(location.hash || '');
    if (m) { animalsOn = (m[1] === 'on'); return; }
    try { if (/[?&]farmanimals=0/.test(location.search)) { animalsOn = false; return; } } catch (e) { }
  })();

  /* ---------- 格子 ↔ 位置 ---------- */
  var GRID = null;     // 开田格子表 + 道具格子表的原点和格宽
  function grid() {
    if (GRID) return GRID;
    var g = (window.FarmV3 && FarmV3.grid) ? FarmV3.grid() : null;
    var b = g || { x0: 88.975, z0: 8.125, cell: 1.75, cols: 7, rows: 5, base: 100000 };
    CELL = b.cell;
    GRID = {
      x0: b.x0, z0: b.z0, cell: b.cell, cols: b.cols, rows: b.rows, base: b.base,
      // 道具格子表：同一格宽、同一格线，往西往北多出 15 列 12 行
      px0: b.x0 - C0 * b.cell, pz0: b.z0 - R0 * b.cell,
      pcell: b.cell, pcols: PCOLS, prows: PROWS, pbase: PBASE
    };
    return GRID;
  }
  // 道具格编号 → 世界坐标（格子的中心）
  function cellPos(n) {
    var g = grid();
    var k = Math.round(n) - PBASE;
    if (k < 0 || k >= PCOLS * PROWS) return null;
    var c = k % PCOLS, r = Math.floor(k / PCOLS);
    return {
      x: g.px0 + (c + .5) * g.pcell,
      z: g.pz0 + (r + .5) * g.pcell
    };
  }
  // 开田格编号 → 道具格编号
  function digToProp(n) {
    var g = grid();
    var k = Math.round(n) - g.base;
    if (k < 0 || k >= g.cols * g.rows) return -1;
    return PBASE + (Math.floor(k / g.cols) + R0) * PCOLS + (k % g.cols) + C0;
  }

  /* ---------- 加载：动态 script 标签 + GLTFLoader 解析 ---------- */
  var RAW = {};         // id -> THREE.Object3D
  var GRAD = null, EDGE = null, MAT = null;
  var state = { loaded: false, loading: false, built: false, ids: [] };

  function gradient() {
    if (GRAD) return GRAD;
    var g = new T.DataTexture(new Uint8Array([100, 100, 100, 180, 180, 180, 238, 238, 238]), 3, 1, T.RGBFormat);
    g.minFilter = g.magFilter = T.NearestFilter;
    g.generateMipmaps = false; g.needsUpdate = true;
    return (GRAD = g);
  }
  function edgeMat() {
    if (!EDGE) EDGE = new T.LineBasicMaterial({ color: 0x1b2133, transparent: true, opacity: .7 });
    return EDGE;
  }
  function toonMat() {
    if (!MAT) MAT = new T.MeshToonMaterial({
      color: 0xffffff, vertexColors: true, gradientMap: gradient(), side: T.DoubleSide
    });
    return MAT;
  }

  function loadScripts(list, done) {
    var i = 0;
    (function next() {
      if (i >= list.length) return done();
      var s = list[i++];
      if (window[s.key]) return next();
      var el = document.createElement('script');
      el.src = s.file;
      el.onload = function () { next(); };
      el.onerror = function () { next(); };      // 某个文件挂了也别卡住
      document.head.appendChild(el);
    })();
  }
  function parseAll(done) {
    var list = [];
    var files = [{ file: 'js/scene/farm-models.js', key: 'FARM_MODELS' }];
    if (animalsOn) files.push({ file: 'js/scene/farm-animals.js', key: 'FARM_ANIMALS' });
    files.forEach(function (f) {
      var src = window[f.key] || {};
      Object.keys(src).forEach(function (id) { list.push({ id: id, b64: src[id] }); });
    });
    state.ids = list.map(function (x) { return x.id; });
    if (!list.length || !T.GLTFLoader) { state.loaded = true; return done(); }
    var loader = new T.GLTFLoader();
    var left = list.length;
    list.forEach(function (it) {
      try {
        var bin = atob(it.b64), u = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        loader.parse(u.buffer, '', function (g) {
          RAW[it.id] = g.scene;
          if (--left === 0) { state.loaded = true; done(); }
        }, function () {
          if (--left === 0) { state.loaded = true; done(); }
        });
      } catch (e) {
        if (--left === 0) { state.loaded = true; done(); }
      }
    });
  }
  function load(done) {
    if (state.loaded) { done && done(); return; }
    if (state.loading) return;
    state.loading = true;
    var files = [{ file: 'js/scene/farm-models.js', key: 'FARM_MODELS' }];
    if (animalsOn) files.push({ file: 'js/scene/farm-animals.js', key: 'FARM_ANIMALS' });
    loadScripts(files, function () {
      parseAll(function () {
        state.loading = false;
        // 模型到了之后，把存档里买来的东西摆出来（刷新后要恢复）
        try {
          if (window.IslandV3 && IslandV3.api && IslandV3.api().syncShop) IslandV3.api().syncShop();
        } catch (e) { }
        done && done();
      });
    });
  }

  /* ---------- 生成实例：1 个网格（共享卡通材质）+ 1 份轮廓线 ---------- */
  function make(id, opt) {
    var src = RAW[id];
    if (!src) return null;
    opt = opt || {};
    var g = new T.Group();
    var clone = src.clone(true);
    clone.traverse(function (o) {
      if (!o.isMesh) return;
      o.material = toonMat();
      o.castShadow = !!opt.shadow;
      o.receiveShadow = true;
      if (opt.outline !== false) {
        var eg = new T.EdgesGeometry(o.geometry, 38);
        var l = new T.LineSegments(eg, edgeMat());
        l.raycast = function () { };          // 轮廓线不挡点选
        l.castShadow = l.receiveShadow = false;
        o.add(l);
      }
    });
    g.add(clone);
    return g;
  }

  /* ---------- 模型好了没有（界面那边等一下：预览快照 / 详情页的大图都要用） ---------- */
  function whenReady(cb) {
    if (state.loaded) { cb && cb(); return; }
    var n = 0;
    (function tick() {
      if (state.loaded) { cb && cb(); return; }
      if (++n > 300) { cb && cb(); return; }
      setTimeout(tick, 100);
    })();
  }

  // 这个模型在不在（详情页的大图先问一句）
  function hasModel(id) { return !!RAW[id]; }

  /* ---------- 尺寸（转换脚本生成的尺寸表：缩略图 / 占格都要用） ---------- */
  function sizeOf(id) {
    var S = window.FARM_SIZES || {};
    var s = S[id] && S[id].size;
    return s ? { w: s[0], h: s[1], d: s[2] } : { w: 1, h: 1, d: 1 };
  }
  // 模型转起来以后的水平包围盒（x/z）
  function footprint(id, rot) {
    var s = sizeOf(id);
    var hw = s.w / 2, hd = s.d / 2;
    var c = Math.abs(Math.cos(rot || 0)), sn = Math.abs(Math.sin(rot || 0));
    return { hx: hw * c + hd * sn, hz: hw * sn + hd * c, w: s.w, h: s.h, d: s.d };
  }

  /* ---------- 摆放：按表把模型摆到格子上 ---------- */
  var GROUP = null;
  var PLACED = [];      // {id, cell, x, z, rot, fw, fd}

  function build(scene) {
    if (state.built) return GROUP;
    state.built = true;
    SHOP_SCENE = scene;
    GROUP = new T.Group();
    GROUP.name = 'farm-props';
    scene.add(GROUP);
    LAYOUT.forEach(function (it) {
      var isAnimal = ANIMAL_IDS.indexOf(it.id) >= 0;
      if (isAnimal && !animalsOn) return;        // 动物开关关着 → 不摆
      var p = cellPos(it.cell);
      if (!p) return;
      var g = make(it.id, { shadow: !!it.shadow });
      if (!g) return;
      // 贴地：高度取岛面的高度（现在是平的 = 0，但地形一变也不会飘）
      var gy = (window.IslandV3 && IslandV3.groundY) ? IslandV3.groundY(p.x, p.z) : 0;
      g.position.set(p.x, gy, p.z);
      g.rotation.y = it.rot || 0;
      GROUP.add(g);
      PLACED.push({
        id: it.id, cell: it.cell, x: p.x, z: p.z, rot: it.rot || 0,
        fw: it.fw, fd: it.fd, animal: isAnimal, g: g
      });
    });
    return GROUP;
  }

  /* ---------- 占格：道具压住了哪几格田（那几格不能开田） ----------
     用模型真实尺寸算（尺寸表是转换脚本给的），不是用表里写的 fw/fd ——
     模型比占格表大一点的时候，才不会漏判。 */
  function occupiedCells() {
    var g = grid();
    var out = {};
    PLACED.forEach(function (it) {
      if (it.animal) return;                     // 动物不占地
      var fp = footprint(it.id, it.rot);
      for (var k = 0; k < g.cols * g.rows; k++) {
        var n = g.base + k;
        var c = k % g.cols, r = Math.floor(k / g.cols);
        var cx = g.x0 + (c + .5) * g.cell, cz = g.z0 + (r + .5) * g.cell;
        if (Math.abs(cx - it.x) < fp.hx + g.cell / 2 && Math.abs(cz - it.z) < fp.hz + g.cell / 2) out[n] = it.id;
      }
    });
    return out;
  }

  /* ---------- 挡路：建筑和围栏挡小人 / 挡镜头，动物不挡 ---------- */
  function colliders() {
    var out = [];
    PLACED.forEach(function (it) {
      if (it.animal) return;
      var s = sizeOf(it.id);
      out.push({
        x: it.x, z: it.z, hw: s.w / 2, hd: s.d / 2, rot: it.rot, top: s.h, tag: 'farmprop'
      });
    });
    return out;
  }

  /* ---------- 小人能不能站在这儿（建筑和围栏占着地方，动物不占） ---------- */
  function blocksPoint(x, z) {
    var all = allPlaced();
    for (var i = 0; i < all.length; i++) {
      var it = all[i];
      if (it.animal) continue;
      var s = sizeOf(it.model);
      var dx = x - it.x, dz = z - it.z;
      var c = Math.cos(it.rot), sn = Math.sin(it.rot);
      var lx = dx * c - dz * sn;
      var lz = dx * sn + dz * c;
      if (Math.abs(lx) < s.w / 2 && Math.abs(lz) < s.d / 2) return true;
    }
    return false;
  }

  /* ---------- 区域不在眼前时整组藏起来（省 draw call） ---------- */
  function setVisible(v) {
    if (!GROUP) return;
    GROUP.visible = !!v;
  }


  /* ================= 商店买来的东西（C 轮）====================
     同一种模型用一个 **InstancedMesh**（摆 3 个还是 1 次 draw call），
     轮廓线也合成一条（所有实例的边线合起来）—— 别一件一个网格。
     位置只存**道具格子编号**（200000 起，和 A 轮那 15 件同一套格子）：
     谷仓 4.8m 宽，1.75m 的开田格子塞不下，模型摆的是场院那一套格子。 */
  var SHOPG = {};        // model -> { mesh, geo, edge, list:[{id, m}], lines }
  var SHOP_SCENE = null;

  function shopScene() { return SHOP_SCENE; }
  function shopGroups() { return SHOPG; }

  // 模型的几何（GLB 里就一个网格）
  function modelGeo(model) {
    var src = RAW[model];
    if (!src) return null;
    var geo = null;
    src.traverse(function (o) { if (o.isMesh && !geo) geo = o.geometry; });
    return geo;
  }
  function shopRender(model, itemId, x, z, rot, gy) {
    var g = SHOPG[model];
    if (!g) {
      var geo = modelGeo(model);
      if (!geo) return null;
      var mesh = new T.InstancedMesh(geo, toonMat(), 32);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.name = 'farm-shop-' + model;
      mesh.userData.farmShop = model;
      if (SHOP_SCENE) SHOP_SCENE.add(mesh);
      g = SHOPG[model] = { mesh: mesh, geo: geo, edge: new T.EdgesGeometry(geo, 38), list: [], lines: null };
    }
    var m = new T.Matrix4().compose(
      new T.Vector3(x, gy || 0, z),
      new T.Quaternion().setFromEuler(new T.Euler(0, rot || 0, 0)),
      new T.Vector3(1, 1, 1));
    g.list.push({ id: itemId, m: m, x: x, z: z, rot: rot || 0 });
    shopRebuild(g);
    return g;
  }
  // 实例矩阵 + 合并的轮廓线
  function shopRebuild(g) {
    var n = g.list.length, i;
    for (i = 0; i < n; i++) g.mesh.setMatrixAt(i, g.list[i].m);
    g.mesh.count = n;
    g.mesh.instanceMatrix.needsUpdate = true;
    if (g.lines && g.lines.parent) {
      g.lines.parent.remove(g.lines);
      g.lines.geometry.dispose();
      g.lines = null;
    }
    if (!n) return;
    var parts = [];
    for (i = 0; i < n; i++) {
      var eg = g.edge.clone();
      eg.applyMatrix4(g.list[i].m);
      parts.push(eg);
    }
    var merged = T.BufferGeometryUtils.mergeBufferGeometries(parts, false);
    parts.forEach(function (p) { p.dispose(); });
    g.lines = new T.LineSegments(merged, edgeMat());
    g.lines.raycast = function () { };
    g.lines.castShadow = g.lines.receiveShadow = false;
    if (SHOP_SCENE) SHOP_SCENE.add(g.lines);
  }
  // 商店那几样东西的网格（点击时要能打中）
  function shopMeshes() {
    var out = [];
    Object.keys(SHOPG).forEach(function (model) { if (SHOPG[model].mesh) out.push(SHOPG[model].mesh); });
    return out;
  }
  // 离这条射线最近的那一件（射线没打中几何时兜底：点在水井中间的空当也能选中）
  function nearest(model, o, d) {
    var g = SHOPG[model];
    if (!g) return null;
    var h = sizeOf(model).h * .5, best = null, bd = 1e9;
    g.list.forEach(function (e) {
      var p = { x: e.x, y: h, z: e.z };
      var vx = p.x - o.x, vy = p.y - o.y, vz = p.z - o.z;
      var t = vx * d.x + vy * d.y + vz * d.z;
      if (t < 0) t = 0;
      var cx = o.x + d.x * t, cy = o.y + d.y * t, cz = o.z + d.z * t;
      var dist = Math.hypot(p.x - cx, p.y - cy, p.z - cz);
      if (dist < bd) { bd = dist; best = p; }
    });
    return (best && bd < 2.5) ? best : null;
  }

  // 离 (x,z) 最近的那一件（模型 id → 存档里的那一件）
  function itemNear(model, x, z) {
    var g = SHOPG[model];
    if (!g) return null;
    var best = null, bd = 1e9;
    g.list.forEach(function (e) {
      var d = Math.hypot(e.x - x, e.z - z);
      if (d < bd) { bd = d; best = e; }
    });
    return (best && bd < 4) ? best : null;
  }

  // 摆一件 / 收掉一件
  function placeShop(model, itemId, cell, rot) {
    var p = cellPos(cell);
    if (!p) return null;
    var gy = (window.IslandV3 && IslandV3.groundY) ? IslandV3.groundY(p.x, p.z) : 0;
    if (!shopRender(model, itemId, p.x, p.z, rot, gy)) return null;
    return { x: p.x, z: p.z, y: gy };
  }
  function removeShop(model, itemId) {
    var g = SHOPG[model];
    if (!g) return;
    var i = -1;
    for (var k = 0; k < g.list.length; k++) if (g.list[k].id === itemId) { i = k; break; }
    if (i < 0) return;
    g.list.splice(i, 1);
    shopRebuild(g);
  }

  /* ================= 占格（道具格子表）====================
     静态布局 + 商店买来的东西，在道具格子表上占了哪些格子。
     用模型**真实尺寸**算（尺寸表里的），不是表里写的 fw/fd ——
     模型比占格表大的时候才不会漏判。 */
  function allPlaced() {
    var out = [];
    PLACED.forEach(function (it) {
      out.push({ id: it.id || null, model: it.id, x: it.x, z: it.z, rot: it.rot || 0, animal: !!it.animal });
    });
    Object.keys(SHOPG).forEach(function (model) {
      var isAnimal = ANIMAL_IDS.indexOf(model) >= 0;
      SHOPG[model].list.forEach(function (e) {
        out.push({ id: e.id, model: model, x: e.x, z: e.z, rot: e.rot || 0, animal: isAnimal });
      });
    });
    return out;
  }
  function occupiedPropCells() {
    var g = grid(), occ = {};
    allPlaced().forEach(function (it) {
      var fp = footprint(it.model, it.rot);
      for (var r = 0; r < g.prows; r++) {
        for (var c = 0; c < g.pcols; c++) {
          var n = g.pbase + r * g.pcols + c;
          var cx = g.px0 + (c + .5) * g.pcell, cz = g.pz0 + (r + .5) * g.pcell;
          if (Math.abs(cx - it.x) < fp.hx + g.pcell / 2 && Math.abs(cz - it.z) < fp.hz + g.pcell / 2) occ[n] = it.id || 'layout';
        }
      }
    });
    return occ;
  }

  return {
    load: load,
    build: build,
    // C 轮：商店买来的东西
    placeShop: placeShop,
    removeShop: removeShop,
    shopMeshes: shopMeshes,
    itemNear: itemNear,
    nearest: nearest,
    sizeOf: sizeOf,
    make: make,                 // 详情页的大图 / 缩略图渲染用（同一份卡通材质 + 轮廓线）
    hasModel: hasModel,
    whenReady: whenReady,
    occupiedPropCells: occupiedPropCells,
    allPlaced: allPlaced,
    occupiedCells: occupiedCells,
    colliders: colliders,
    blocksPoint: blocksPoint,
    setVisible: setVisible,
    layout: function () { return LAYOUT; },
    placed: function () { return PLACED; },
    grid: grid,
    cellPos: cellPos,
    ready: function () { return state.loaded; },
    built: function () { return state.built; },
    animalsOn: function () { return animalsOn; }
  };
})();
