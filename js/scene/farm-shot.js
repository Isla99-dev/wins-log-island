/*
 * 田地层的 3D 预览快照（M5 第 3 步 · D 修正 · 第 1 步）
 * =================================================
 * 「田地」这一层上面那块预览，从 2D 方块格子换成**岛上的真实画面**：
 *   —— 用**主场景**（js/scene/island-v3.js 里的那个 scene）+ **主渲染器**；
 *      不新建 WebGL 上下文，也不另建一套场景。
 *   —— 另开一台**正交相机**（等距视角），对着农场区那 7×5 格田。
 *   —— 渲到一块**离屏渲染目标**上，再把像素读回来变成图片，
 *      放进面板的预览框里。
 *   —— 渲染目标带 stencilBuffer: true —— CLAUDE.md「已知坑」那一条：
 *      不带 stencil 的深度缓冲只有 16 位，贴地的东西会被压成一条条横条纹。
 *   —— 画面里的光和天色就是岛上的：灯光随时间 / 天气走（setScene），
 *      所以夜里拍出来就是夜里。
 *   —— **不动主画面**：整块渲染都在离屏目标上，主画布一个像素都没改，
 *      所以不会出现闪一下；渲染完把渲染目标 / 阴影开关都还回去。
 *   —— 画质低（手动切到「低画质」）或者这台机器拍不出来（读像素失败），
 *      就返回 null —— 界面那边回退到原来的 2D 格子，不报错。
 *
 * 调色：和 island-v3.js 末端 outPass 同一套（Khronos PBR Neutral + 饱和 1.15 + sRGB），
 *   少了暗角 —— 这么小一张图上四角发黑反而难看。
 */
(function () {
  var T = window.THREE;
  if (!T) return;

  var W = 640, H = 360;        // 快照尺寸（16:9）
  var MARGIN = 1.10;           // 取景四周留白
  var AZ = 36, EL = 30;        // 等距视角：方位角 / 仰角
  var NEAR = 7;                // 离 7×5 格田多远的东西还收进取景（米）
  var TOP = 2.4;               // 田里作物的高度（没有建筑时取景算到多高）
  var DIST = 46;               // 相机离田地多远

  var rtScene = null, rtOut = null, cam = null;
  var quadScene = null, quadCam = null, quadMat = null, quadMesh = null;
  var last = { url: "", ms: 0, calls: 0, az: AZ, el: EL };

  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function bench() { return window.__bench || null; }

  /* 主场景 + 主渲染器在不在（老岛没有 window.__bench → 回退 2D 格子） */
  function supported() {
    var b = bench();
    return !!(b && b.scene && b.scene.isScene && b.renderer && b.renderer.getContext);
  }

  /* 画质低不拍照：
     「低画质」这个开关在老岛上是 localStorage 的 winslog-island3d-quality，
     新岛沿用同一个键；另外 body.low-perf 也是同一个意思。
     网址加 ?q=low（或 ?quality=low）可以强制走回退（截图检查用）。 */
  function lowQuality() {
    try { if (localStorage.getItem("winslog-island3d-quality") === "low") return true; } catch (e) { }
    try { if (document.body && document.body.classList.contains("low-perf")) return true; } catch (e) { }
    try {
      var q = new URLSearchParams(location.search);
      if (q.get("q") === "low" || q.get("quality") === "low") return true;
    } catch (e) { }
    return false;
  }

  /* ---------- 取景范围：7×5 格田 + 附近的建筑 / 围栏 / 动物 ---------- */
  function fieldRect() {
    var g = null;
    try { if (window.FarmV3 && FarmV3.grid) g = FarmV3.grid(); } catch (e) { }
    if (!g || !g.cols || !g.rows) return null;
    return { x0: g.x0, z0: g.z0, x1: g.x0 + g.cols * g.cell, z1: g.z0 + g.rows * g.cell };
  }
  /* 点到矩形的距离（在里面 = 0） */
  function distToRect(x, z, r) {
    var dx = x < r.x0 ? r.x0 - x : (x > r.x1 ? x - r.x1 : 0);
    var dz = z < r.z0 ? r.z0 - z : (z > r.z1 ? z - r.z1 : 0);
    return Math.hypot(dx, dz);
  }
  function bounds() {
    var r = fieldRect();
    if (!r) return null;
    var b = { minX: r.x0, maxX: r.x1, minZ: r.z0, maxZ: r.z1, maxY: TOP };
    function pull(x, z, h) {
      if (!isFinite(x) || !isFinite(z)) return;
      if (distToRect(x, z, r) > NEAR) return;    // 太远的别收进来（不然画面拉太远）
      if (x < b.minX) b.minX = x;
      if (x > b.maxX) b.maxX = x;
      if (z < b.minZ) b.minZ = z;
      if (z > b.maxZ) b.maxZ = z;
      if (h && h > b.maxY) b.maxY = h;           // 筒仓 5.6m、风车 6.9m：算到那么高
    }
    function height(id) {
      try { return (window.FarmProps && FarmProps.sizeOf ? FarmProps.sizeOf(id) : {}).h; } catch (e) { return 0; }
    }
    // 岛上的固定布景（谷仓 / 筒仓 / 风车 / 围栏 / 动物）—— 进了农田区才建
    try {
      if (window.FarmProps && FarmProps.placed) {
        FarmProps.placed().forEach(function (p) { pull(p.x, p.z, height(p.id)); });
      }
    } catch (e) { }
    // 玩家买来摆好的
    try {
      if (window.Farm && Farm.items && window.FarmProps && FarmProps.cellPos) {
        Farm.items().forEach(function (it) {
          var p = FarmProps.cellPos(it.cell);
          if (p) pull(p.x, p.z, height(it.model));
        });
      }
    } catch (e) { }
    b.cx = (r.x0 + r.x1) / 2;                   // 取景对着田的中心 —— 田是主角
    b.cz = (r.z0 + r.z1) / 2;
    return b;
  }

  /* ---------- 等距相机 ---------- */
  function setupCam(b, az, el) {
    var a = (az == null ? AZ : az) * Math.PI / 180;
    var e = (el == null ? EL : el) * Math.PI / 180;
    var dir = new T.Vector3(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a));
    var cx = b.cx, cz = b.cz;
    if (!cam) cam = new T.OrthographicCamera(-1, 1, 1, -1, 0.5, 1600);
    cam.position.set(cx + dir.x * DIST, dir.y * DIST, cz + dir.z * DIST);
    cam.up.set(0, 1, 0);
    cam.lookAt(cx, b.maxY * 0.4, cz);
    cam.updateMatrixWorld(true);
    // 用 8 个角点算正交范围（等距下前后一样大，7×5 格田方方正正）
    // 以「田的中心」为画面中心 —— 建筑 / 围栏 / 动物只是收进来，别把田挤到边上
    var inv = cam.matrixWorldInverse;
    var tv = new T.Vector3(cx, b.maxY * 0.4, cz).applyMatrix4(inv);
    var hx = 0, hy = 0, i, v;
    for (i = 0; i < 8; i++) {
      v = new T.Vector3(i & 1 ? b.maxX : b.minX, (i & 2) ? b.maxY : 0, i & 4 ? b.maxZ : b.minZ).applyMatrix4(inv);
      hx = Math.max(hx, Math.abs(v.x - tv.x));
      hy = Math.max(hy, Math.abs(v.y - tv.y));
    }
    var w = hx * MARGIN, h = hy * MARGIN;
    var aspect = W / H;
    if (w / h < aspect) w = h * aspect; else h = w / aspect;
    cam.left = tv.x - w; cam.right = tv.x + w;
    cam.top = tv.y + h; cam.bottom = tv.y - h;
    cam.near = 0.5; cam.far = 1600;
    cam.updateProjectionMatrix();
  }

  /* ---------- 离屏目标 ---------- */
  function canHalf(r) {
    try {
      var gl = r.getContext();
      return r.capabilities.isWebGL2 ||
        (gl.getExtension("OES_texture_half_float") && gl.getExtension("EXT_color_buffer_half_float"));
    } catch (e) { return false; }
  }
  function makeRT(w, h, type) {
    var rt = new T.WebGLRenderTarget(w, h, {
      minFilter: T.LinearFilter, magFilter: T.LinearFilter,
      format: T.RGBAFormat, type: type,
      depthBuffer: true, stencilBuffer: true      // 16 位深度会出横条纹（CLAUDE.md 已知坑）
    });
    rt.texture.encoding = T.LinearEncoding;      // 场景先渲成线性，最后一道再转 sRGB
    return rt;
  }
  function ensureRT(r) {
    var half = canHalf(r);
    if (rtScene && rtScene.__half === half) return;
    if (rtScene) rtScene.dispose();
    if (rtOut) rtOut.dispose();
    rtScene = makeRT(W, H, half ? T.HalfFloatType : T.UnsignedByteType);
    rtScene.__half = half;
    rtOut = makeRT(W, H, T.UnsignedByteType);
    rtOut.texture.encoding = T.LinearEncoding;    // 这一道自己写 sRGB，别让 three 再转一次
  }

  /* ---------- 调色：和岛上一致（照抄 outPass，少了暗角） ---------- */
  function ensureQuad() {
    if (quadMesh) return;
    quadScene = new T.Scene();
    quadCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    quadMat = new T.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, exposure: { value: 1 }, sat: { value: 1.15 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: [
        'uniform sampler2D tDiffuse; uniform float exposure; uniform float sat; varying vec2 vUv;',
        'vec3 neutral(vec3 color){',
        '  const float startCompression = 0.8 - 0.04;',
        '  const float desaturation = 0.15;',
        '  float peak = max(color.r, max(color.g, color.b));',
        '  if (peak < startCompression) return color;',
        '  float d = 1.0 - startCompression;',
        '  float newPeak = 1.0 - d * d / (peak + d - startCompression);',
        '  color *= newPeak / peak;',
        '  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);',
        '  return mix(color, vec3(newPeak), g);',
        '}',
        'vec3 toSRGB(vec3 c){ return mix(c*12.92, 1.055*pow(max(c,vec3(0.0)),vec3(0.4166667))-0.055, step(vec3(0.0031308),c)); }',
        'void main(){',
        '  vec3 c = texture2D(tDiffuse, vUv).rgb * exposure;',
        '  c = neutral(c);',
        '  float l = dot(c, vec3(0.2126,0.7152,0.0722));',
        '  c = mix(vec3(l), c, sat);',
        '  gl_FragColor = vec4(toSRGB(c), 1.0);',
        '}'
      ].join('\n'),
      depthTest: false, depthWrite: false
    });
    quadMesh = new T.Mesh(new T.PlaneGeometry(2, 2), quadMat);
    quadScene.add(quadMesh);
  }

  /* ---------- 拍一张 ---------- */
  function take(opts) {
    opts = opts || {};
    if (!supported()) return null;
    if (lowQuality()) return null;
    var b = bounds();
    if (!b) return null;
    var B = bench(), r = B.renderer, scene = B.scene;
    var t0 = now();
    ensureRT(r);
    ensureQuad();
    setupCam(b, opts.az == null ? last.az : opts.az, opts.el == null ? last.el : opts.el);

    // 存住主画面状态，渲染完原样还回去
    var prevTarget = r.getRenderTarget();
    var prevAutoClear = r.autoClear;
    var prevShadowAuto = r.shadowMap.autoUpdate;
    var prevShadowNeed = r.shadowMap.needsUpdate;
    r.shadowMap.autoUpdate = false;      // 复用上一帧的阴影贴图：省一大截 draw call，画面也不差
    r.shadowMap.needsUpdate = false;
    // 岛上的固定布景平时只在农田区才显示（farm-props.js 的 setVisible）；
    // 拍照的时候临时打开，拍完还原 —— 不然站在小镇上拍出来是一片空地
    var propsGrp = null;
    try { propsGrp = scene.getObjectByName("farm-props"); } catch (e) { }
    var propsWas = propsGrp ? propsGrp.visible : null;
    if (propsGrp) propsGrp.visible = true;

    var px = null, calls = 0;
    try {
      r.setRenderTarget(rtScene);
      r.autoClear = true;
      r.clear();
      r.render(scene, cam);
      calls = r.info.render.calls;        // 这一遍画了多少 draw call
      r.setRenderTarget(rtOut);
      quadMat.uniforms.tDiffuse.value = rtScene.texture;
      r.clear();
      r.render(quadScene, quadCam);
      px = new Uint8Array(W * H * 4);
      r.readRenderTargetPixels(rtOut, 0, 0, W, H, px);
    } catch (e) {
      px = null;
    } finally {
      r.setRenderTarget(prevTarget);
      r.autoClear = prevAutoClear;
      r.shadowMap.autoUpdate = prevShadowAuto;
      r.shadowMap.needsUpdate = prevShadowNeed;
      if (propsGrp) propsGrp.visible = propsWas;
    }
    if (!px) return null;
    var url = toURL(px);
    if (!url) return null;
    last = { url: url, ms: Math.round(now() - t0), calls: calls, az: last.az, el: last.el };
    return last;
  }

  /* ---------- 像素 → 图片（WebGL 原点在左下，往上翻一行） ---------- */
  function toURL(px) {
    try {
      var cv = document.createElement("canvas");
      cv.width = W; cv.height = H;
      var ctx = cv.getContext("2d");
      if (!ctx) return null;
      var img = ctx.createImageData(W, H);
      var d = img.data;
      for (var y = 0; y < H; y++) {
        var src = (H - 1 - y) * W * 4, dst = y * W * 4;
        for (var x = 0; x < W * 4; x++) d[dst + x] = px[src + x];
      }
      ctx.putImageData(img, 0, 0);
      var url = cv.toDataURL("image/webp", 0.86);
      if (!url || url.length < 200) url = cv.toDataURL("image/jpeg", 0.88);
      return url || null;
    } catch (e) { return null; }
  }

  window.FarmShot = {
    supported: supported,
    lowQuality: lowQuality,
    take: take,
    last: function () { return last; },
    view: function (az, el) {           // 预览上拖动 → 换视角
      if (az != null) last.az = az;
      if (el != null) last.el = Math.max(12, Math.min(70, el));
      return { az: last.az, el: last.el };
    },
    size: function () { return { w: W, h: H }; }
  };
})();
