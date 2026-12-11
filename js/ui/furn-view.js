/*
 * 家具小图 / 详情 3D 预览（M5 第 2 步 · 返工）
 *   —— 灯光、卡通材质、末端调色都跟屋里一模一样，所以缩略图、详情图、屋里实景是同一个颜色：
 *        灯   = js/scene/indoor-v3.js 的 buildLights（半球 + 暖阳 + 暖补光）
 *               去掉屋里那两盏只照房间的点光源（它们跟着台灯 / 落地灯的位置，单独一件家具用不上）
 *        材质 = FurnV3.make()：同一份卡通材质 + #1b2133 轮廓线
 *        调色 = js/scene/island-v3.js 的 outPass（Khronos PBR Neutral + 饱和度 1.15 + 转 sRGB），
 *               只去掉暗角（缩略图不能四角发黑），并保留透明通道
 *   —— 每件模型按自己的包围盒自动取景：固定视角 + 四周留 12% 边距 + 居中 + 整件完整可见。
 *      又高又窄的（灯 / 植物）也整件显示，不会为了填满框而放大。
 *   —— 缩略图是开发期用这个文件离线渲染的（render-thumbs.html）；详情页是打开时才实时渲染。
 *   —— 只有一只画布，反复用：先渲染到超采样的离屏目标，再由一遍调色着色器缩回画布（顺带抗锯齿）。
 */
window.FurnView = (function () {
  var T = window.THREE;
  var DEG = Math.PI / 180;
  var FOV = 30;
  var MARGIN = .12;                 // 四周留的边距（占画框宽高的比例）
  var VIEWS = {
    iso:   { az: 22,  el: 19 },     // 斜俯视（缩略图用的就是它）
    front: { az: 0,   el: 14 },     // 正面（模型的正面统一朝 +z）
    side:  { az: 90,  el: 14 },
    back:  { az: 180, el: 14 }
  };
  var V = { canvas: null, renderer: null, scene: null, cam: null, holder: null, shadow: null,
            rt: null, postScene: null, postCam: null, postMat: null,
            w: 0, h: 0, ss: 0, inst: {}, cur: null };

  /* ---------- 模型来源：家具 / 农场 ----------
     同一套灯、同一套取景、同一套调色 —— 只是「模型从哪来」不一样：
       furn = 家具（js/scene/furn-v3.js）· farm = 农场模型（js/scene/farm-props.js）
     详情页的大图和离线渲的缩略图都走这里，所以两边的模型长得一模一样。 */
  var SRC = {
    furn: {
      has: function (id) { return !!(window.FurnV3 && FurnV3.has(id)); },
      make: function (id) { return window.FurnV3 ? FurnV3.make(id, { cast: false }) : null; },
      ready: function () { return !!(window.FurnV3 && FurnV3.ready()); },
      load: function () { try { window.FurnV3.load(function () { }); } catch (e) { } }
    },
    farm: {
      has: function (id) { return !!(window.FarmProps && FarmProps.hasModel && FarmProps.hasModel(id)); },
      make: function (id) { return window.FarmProps ? FarmProps.make(id, { shadow: false }) : null; },
      ready: function () { return !!(window.FarmProps && FarmProps.ready()); },
      load: function () { try { window.FarmProps.load(function () { }); } catch (e) { } }
    }
  };
  var CUR = "furn";

  /* ---------- 屋里那套灯 ---------- */
  function buildLights(sc) {
    sc.add(new T.HemisphereLight(0xfff3de, 0x8a7a62, .58));
    var sun = new T.DirectionalLight(0xffe6c0, .95);
    sun.position.set(4.2, 7.2, 5.4);
    sun.target.position.set(-.5, 0, -.6);
    sc.add(sun); sc.add(sun.target);
    var fill = new T.DirectionalLight(0xffe3c0, .30);     // 补光：和屋里一样是暖的，不是蓝的
    fill.position.set(-3.6, 2.8, -3.2);
    fill.target.position.set(0, 1, 0);
    sc.add(fill); sc.add(fill.target);
  }

  /* ---------- 末端调色：照抄 outPass，去暗角、留透明 ---------- */
  function postMaterial() {
    return new T.ShaderMaterial({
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
        '  vec4 t = texture2D(tDiffuse, vUv);',
        '  float a = t.a;',
        '  vec3 c = a > 0.001 ? t.rgb / a : vec3(0.0);',      // 离屏里是预乘的，先还原再调色
        '  c = neutral(c * exposure);',
        '  float l = dot(c, vec3(0.2126,0.7152,0.0722));',
        '  c = mix(vec3(l), c, sat);',
        '  gl_FragColor = vec4(toSRGB(c) * a, a);',
        '}'
      ].join('\n'),
      depthTest: false, depthWrite: false
    });
  }

  /* ---------- 很淡的接地阴影：一块贴地的软圆片（跟着这一件的占地走） ---------- */
  var blobTex = null;
  function blobTexture() {
    if (blobTex) return blobTex;
    var cv = document.createElement('canvas'); cv.width = cv.height = 128;
    var g = cv.getContext('2d');
    var grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(58,44,34,0.30)');
    grd.addColorStop(0.5, 'rgba(58,44,34,0.17)');
    grd.addColorStop(0.8, 'rgba(58,44,34,0.05)');
    grd.addColorStop(1, 'rgba(58,44,34,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    blobTex = new T.CanvasTexture(cv);
    blobTex.encoding = T.sRGBEncoding;
    return blobTex;
  }
  function makeShadow() {
    var m = new T.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false });
    var mesh = new T.Mesh(new T.PlaneGeometry(1, 1), m);
    mesh.rotation.x = -Math.PI / 2;
    mesh.renderOrder = -1;                       // 先画，家具压在上面
    return mesh;
  }

  /* ---------- 取景：按这一件自己的包围盒算距离，居中，留 12% 边距 ---------- */
  function cornersOf(box) {
    var a = box.min, b = box.max, out = [];
    for (var i = 0; i < 8; i++) out.push(new T.Vector3(i & 1 ? b.x : a.x, i & 2 ? b.y : a.y, i & 4 ? b.z : a.z));
    return out;
  }
  /* 取景用真实顶点，不是包围盒的 8 个角 —— 圆的 / 斜放的模型（地毯、花瓶、烛台）按角算会偏心 */
  function pointsOf(obj, box) {
    var pts = [], v = new T.Vector3();
    obj.updateMatrixWorld(true);
    obj.traverse(function (o) {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
      var pos = o.geometry.attributes.position;
      for (var i = 0; i < pos.count; i++) pts.push(v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).clone());
    });
    return pts.length ? pts : cornersOf(box);
  }
  function fit(obj, view) {
    var v = VIEWS[view] || VIEWS.iso;
    var az = v.az * DEG, el = v.el * DEG;
    var dir = new T.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    var xAxis = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), dir).normalize();
    var yAxis = new T.Vector3().crossVectors(dir, xAxis).normalize();
    var box = new T.Box3().setFromObject(obj);
    var cs = pointsOf(obj, box), n = cs.length;
    var target = box.getCenter(new T.Vector3());
    var cam = V.cam;
    var tanV = Math.tan(FOV * DEG / 2), tanH = tanV * cam.aspect;
    var lim = 1 - 2 * MARGIN;                    // 模型最多占到画框的 76%
    var d = 1, i, k, it, p, z;
    for (it = 0; it < 8; it++) {
      var lo = 1e-4, hi = 1e3;
      for (i = 0; i < 48; i++) {
        var mid = (lo + hi) / 2, m = 0, ok = true;
        for (k = 0; k < n; k++) {
          p = cs[k].clone().sub(target);
          z = mid - p.dot(dir);
          if (z <= 1e-6) { ok = false; break; }
          m = Math.max(m, Math.abs(p.dot(xAxis)) / (z * tanH), Math.abs(p.dot(yAxis)) / (z * tanV));
        }
        if (ok && m <= lim) hi = mid; else lo = mid;
      }
      d = hi;
      var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (k = 0; k < n; k++) {
        p = cs[k].clone().sub(target);
        z = d - p.dot(dir);
        var nx = p.dot(xAxis) / (z * tanH), ny = p.dot(yAxis) / (z * tanV);
        if (nx < x0) x0 = nx; if (nx > x1) x1 = nx;
        if (ny < y0) y0 = ny; if (ny > y1) y1 = ny;
      }
      var ox = (x0 + x1) / 2, oy = (y0 + y1) / 2;
      if (Math.abs(ox) < 1e-4 && Math.abs(oy) < 1e-4) break;
      target.addScaledVector(xAxis, ox * d * tanH);
      target.addScaledVector(yAxis, oy * d * tanV);
    }
    var zmin = 1e9, zmax = -1e9;
    for (k = 0; k < n; k++) {
      z = d - cs[k].clone().sub(target).dot(dir);
      if (z < zmin) zmin = z; if (z > zmax) zmax = z;
    }
    cam.near = Math.max(1e-4, zmin * .5);
    cam.far = zmax * 1.6 + .01;
    cam.position.copy(target).addScaledVector(dir, d);
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    cam.updateProjectionMatrix();
    return { box: box, target: target, dist: d };
  }

  /* ---------- 画布 / 离屏目标 ---------- */
  function setSize(w, h, ss) {
    ss = ss || 2;
    if (V.renderer && V.w === w && V.h === h && V.ss === ss) return;
    if (!V.renderer) {
      V.canvas = document.createElement('canvas');
      V.renderer = new T.WebGLRenderer({ canvas: V.canvas, antialias: false, alpha: true });
      V.renderer.setPixelRatio(1);
      V.renderer.outputEncoding = T.LinearEncoding;      // 调色在下面那遍着色器里做
      V.renderer.toneMapping = T.NoToneMapping;
      V.renderer.setClearColor(0x000000, 0);
      V.renderer.shadowMap.enabled = false;              // 接地阴影用软圆片，不开阴影贴图
      V.scene = new T.Scene();
      buildLights(V.scene);
      V.holder = new T.Group(); V.scene.add(V.holder);
      V.shadow = makeShadow(); V.scene.add(V.shadow);
      V.cam = new T.PerspectiveCamera(FOV, w / h, .01, 100);
      V.postScene = new T.Scene();
      V.postCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      V.postMat = postMaterial();
      V.postScene.add(new T.Mesh(new T.PlaneGeometry(2, 2), V.postMat));
    }
    V.w = w; V.h = h; V.ss = ss;
    V.canvas.width = w; V.canvas.height = h;
    V.renderer.setSize(w, h, false);
    V.cam.aspect = w / h; V.cam.updateProjectionMatrix();
    if (V.rt) V.rt.dispose();
    /* 离屏目标用 8 位 UnsignedByte —— 和屋里保持一致：
       屋里那条链是 RenderPass → SSAOPass，而 SSAOPass 会把场景先画进它自己的
       beautyRenderTarget（r128 里是 UnsignedByte），再交给 outPass 调色。
       于是亮度超过 1 的表面（床单、桌面）在屋里会被钳成 1，调色后是中性白；
       这里如果用半浮点，同样的表面会留着原来的蓝，缩略图就比屋里「更蓝更暗」。 */
    V.rt = new T.WebGLRenderTarget(w * ss, h * ss, {
      minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat,
      type: T.UnsignedByteType, depthBuffer: true
    });
  }

  /* ---------- 模型实例（缓存：别每次点开都重算一遍轮廓线） ---------- */
  function inst(id) {
    var key = CUR + "/" + id;
    if (V.inst[key]) return V.inst[key];
    var src = SRC[CUR];
    if (!src || !src.has(id)) return null;
    var g = src.make(id);
    if (!g) return null;
    g.visible = false;
    V.inst[key] = g;
    V.holder.add(g);
    return g;
  }

  function render(id, view) {
    var g = inst(id);
    if (!g) return false;
    if (V.cur && V.cur !== g) V.cur.visible = false;
    g.visible = true; V.cur = g;
    var f = fit(g, view);
    var sz = f.box.getSize(new T.Vector3()), c = f.box.getCenter(new T.Vector3());
    V.shadow.position.set(c.x, f.box.min.y - .002, c.z);
    V.shadow.scale.set(Math.max(.02, sz.x * 1.18), Math.max(.02, sz.z * 1.18), 1);
    V.renderer.setRenderTarget(V.rt);
    V.renderer.clear();
    V.renderer.render(V.scene, V.cam);
    V.renderer.setRenderTarget(null);
    V.postMat.uniforms.tDiffuse.value = V.rt.texture;
    V.renderer.render(V.postScene, V.postCam);
    return true;
  }

  /* 模型还没取回来就等一下（页面一打开就在取，进屋前早就好了） */
  function whenLoaded(cb) {
    var src = SRC[CUR];
    if (!src) return cb(false);
    if (src.ready()) return cb(true);
    src.load();
    var n = 0;
    (function tick() {
      if (src.ready()) return cb(true);
      if (++n > 300) return cb(false);
      setTimeout(tick, 100);
    })();
  }

  return {
    VIEWS: VIEWS,
    canvas: function () { return V.canvas; },
    setSize: setSize,
    show: function (id, view) { return render(id, view || 'iso'); },
    whenLoaded: whenLoaded,
    has: function (id) { var s = SRC[CUR]; return !!(s && s.has(id)); },
    ready: function () { var s = SRC[CUR]; return !!(s && s.ready()); },
    // 换模型来源（家具 / 农场）：切的时候把上一个藏起来
    source: function (n) {
      if (n && SRC[n] && n !== CUR) {
        if (V.cur) V.cur.visible = false;
        V.cur = null;
        CUR = n;
      }
      return CUR;
    },
    sourceName: function () { return CUR; }
  };
})();
