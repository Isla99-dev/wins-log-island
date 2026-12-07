/* 家具模型运行时（M5）
 *   · 三个系列的 base64 GLB 放在 js/scene/furn-<系列>.js（开发期脚本生成，别手改）
 *   · 进入小屋时才用动态 script 标签加载 —— 启动时不读，不占首屏流量
 *   · 每个模型 = 1 个网格（顶点色已经烘焙好 PAL 色）+ 1 份 EdgesGeometry 轮廓线（#1b2133 / 0.7）
 *   · 材质：MeshToonMaterial + 3 档渐变（暗 100 / 中 180 / 亮 238，NearestFilter）
 */
window.FurnV3 = (function () {
  var T = window.THREE;

  var SERIES = [
    { file: 'js/scene/furn-kenney.js', key: 'FURN_KENNEY' },
    { file: 'js/scene/furn-kaykit.js', key: 'FURN_KAYKIT' },
    { file: 'js/scene/furn-sjolle.js', key: 'FURN_SJOLLE' }
  ];

  var RAW = {};        // id -> THREE.Object3D（GLB 解析后的原始场景）
  var GRAD = null;     // 3 档渐变贴图
  var EDGE = null;     // 轮廓线材质
  var MAT = null;      // 卡通材质（所有模型共用一份 → 合并时能按材质归堆）
  var state = { loaded: false, loading: false, ids: [] };

  /* 3 档渐变：暗 / 中 / 亮，最亮一档压到 238（灯再近也不会把地面打成一片白） */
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

  /* ---------- 加载：动态 script 标签 + GLTFLoader 解析 ---------- */
  function loadScripts(done) {
    var i = 0;
    (function next() {
      if (i >= SERIES.length) return done();
      var s = SERIES[i++];
      if (window[s.key]) return next();
      var el = document.createElement('script');
      el.src = s.file;
      el.onload = function () { next(); };
      el.onerror = function () { next(); };   // 某个系列挂了也别卡住
      document.head.appendChild(el);
    })();
  }

  function parseAll(done) {
    var list = [];
    SERIES.forEach(function (s) {
      var src = window[s.key] || {};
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
    loadScripts(function () { parseAll(function () { state.loading = false; done && done(); }); });
  }

  /* ---------- 生成实例 ---------- */
  /* 每个模型：1 个网格（共享卡通材质）+ 1 份轮廓线。
     轮廓线阈值 38°：方块的棱（90°）出线，圆柱侧面（<25°）不出线。 */
  function make(id, opt) {
    var src = RAW[id];
    if (!src) return null;
    opt = opt || {};
    var g = new T.Group();
    var clone = src.clone(true);
    clone.traverse(function (o) {
      if (!o.isMesh) return;
      o.material = toonMat();
      o.castShadow = opt.cast !== false;
      o.receiveShadow = true;
      if (opt.outline !== false) {
        var eg = new T.EdgesGeometry(o.geometry, 38);
        var l = new T.LineSegments(eg, edgeMat());
        l.raycast = function () {};      // 线不挡点选
        l.castShadow = l.receiveShadow = false;
        o.add(l);
      }
    });
    g.add(clone);
    return g;
  }

  function has(id) { return !!RAW[id]; }

  return {
    load: load,
    make: make,
    has: has,
    ids: function () { return state.ids; },
    ready: function () { return state.loaded; }
  };
})();
