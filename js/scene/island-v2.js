/*
 * 新岛测试页（island-test.html）
 *
 * 把样品台那套画风（冻结在 main 8e871b6）铺到一座真正的岛上：
 * 岛形圆润不规则，四周全是海 —— 海面 + 一圈浅色沙滩 + 白色浪花。
 * 光照 / 后处理 / 镜头参数全部照抄样品台，一个数都没动；
 * 这一版只做「扩岛」和「修手机滑动」，内容后面再一块一块铺。
 *
 * 全局：window.IslandV2
 */
var IslandV2 = (function () {
  'use strict';
  var T = THREE;
  var A = window.ArtSpec;

  var renderer, scene, cam, composer, bloomPass, outPass, ssaoPass, tiltPass, FOG;
  var Q = new URLSearchParams(location.search);
  var frameNo = 0, ready = false;
  var VW = 1, VH = 1;
  var clock = null;
  var LIGHTS = null;

  // 农田可以有多块：每块都要在地形上挖下去 0.22
  // 第 4 步：农田整块搬到岛的东侧（以后种地玩法主要在那边），小镇让出中间
  var FARMS = [
    { x: 26.0, z: -8.0, w: 8.4, d: 6.0 },
    { x: 37.0, z: 4.0, w: 7.0, d: 5.0, crop: 'veg' },
    { x: 30.0, z: 12.0, w: 6.0, d: 4.4 }
  ];
  /* ---------- 岛形：圆润不规则 ----------
     半径随方向起伏：三个不同频率的正弦叠加，
     边界既不是圆也不是方，斜看过去像一座真正的小岛。 */
  var ISLE_R = 48;        // 基准半径（岸线离岛心的距离）——第 4 步：30 → 48，面积约 2.6 倍
  var BEACH_W = 7.0;      // 沙滩带宽度（干沙 1.6 + 湿沙 2.6 + 水下 2.8）
  var WET_OFF = 1.6;      // 草边 → 干沙/湿沙分界
  var WATER_OFF = 4.2;    // 草边 → 水边
  var WATER_Y = -.42;     // 水面高度
  function isleR(a) {
    return ISLE_R * (1 + .12 * Math.sin(3 * a + .7) + .08 * Math.sin(5 * a + 2.1) + .05 * Math.sin(7 * a + 4.3));
  }
  function edgeR(x, z) { return isleR(Math.atan2(z, x)); }        // 该方向上的岸线半径
  function onIsland(x, z) { return Math.hypot(x, z) <= edgeR(x, z); }
  function offEdge(x, z) { return Math.hypot(x, z) - edgeR(x, z); } // 离草边的距离（负 = 在岛内）

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  // 手机 / 平板：AO 默认关（它是手机上最贵的一块）
  function isMobileDevice() {
    if (typeof navigator === 'undefined') return false;
    if (navigator.maxTouchPoints > 1 && /Android|iPad|iPhone|iPod/i.test(navigator.userAgent || '')) return true;
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')) return true;
    return Math.min(innerWidth, innerHeight) < 480;
  }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function sstep(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }

  /* ---------- 哈希噪声（草地斑块） ---------- */
  function hash2(x, z, seed) {
    var n = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function vnoise(x, z, cell, seed) {
    var fx = x / cell, fz = z / cell;
    var x0 = Math.floor(fx), z0 = Math.floor(fz);
    var tx = fx - x0, tz = fz - z0;
    tx = tx * tx * (3 - 2 * tx); tz = tz * tz * (3 - 2 * tz);
    var a = hash2(x0, z0, seed), b = hash2(x0 + 1, z0, seed);
    var c = hash2(x0, z0 + 1, seed), d = hash2(x0 + 1, z0 + 1, seed);
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  }
  // 草地颜色：亮草 40% / 基础草 45% / 阴影冷草 10% / 干草斑 5%
  function grassColor(x, z) {
    // 原来还有一档 1.15 单位的细噪声：它把草坪切成一堆小色块，
    // 局部方差飙到 0.036，开阔草坪就再也算不上「平整」。去掉后只剩大色块。
    var n = vnoise(x, z, 6.5, 3) * .56 + vnoise(x, z, 2.6, 11) * .44;
    // 档位之间的色差收小一档：色差太跳，地面就不是「平整草地」而是花斑
    var bright = A.mixHex(A.PAL.grass, A.PAL.grassBright, .55),
        base = A.PAL.grass,
        shade = A.mixHex(A.PAL.grass, A.PAL.grassShade, .62),
        dry = A.mixHex(A.PAL.grass, A.PAL.grassDry, .5);
    // 规格：亮草 40% / 基础草 45% / 阴影冷草 10% / 干草斑 5%
    // 边界用 smoothstep 过渡 → 斑块边缘柔和
    // 阈值按噪声实测分位数定（否则干草斑一块都没有、冷草只有 2%）：
    // 亮草 40% / 基础草 45% / 阴影冷草 10% / 干草斑 5%
    var t1 = sstep(.26, .52, n);     // 亮草 → 基础草（过渡带加宽，边缘要柔和）
    var t2 = sstep(.56, .76, n);     // 基础草 → 阴影冷草
    var t3 = sstep(.72, .86, n);     // 阴影冷草 → 干草斑
    var wB = 1 - t1;
    var wS = t2 * (1 - t3);
    var wD = t3;
    var wBase = t1 * (1 - t2);
    var cB = A.srgb(bright), cBase = A.srgb(base), cS = A.srgb(shade), cD = A.srgb(dry);
    return [
      cB.r * wB + cBase.r * wBase + cS.r * wS + cD.r * wD,
      cB.g * wB + cBase.g * wBase + cS.g * wS + cD.g * wD,
      cB.b * wB + cBase.b * wBase + cS.b * wS + cD.b * wD
    ];
  }
  // 沙滩坡度：草边(y=0) → 水边(y=-0.42)，每米 0.1 —— 和样品台同一条坡
  var BEACH_SLOPE = .1;
  function beachY(off) { return -off * BEACH_SLOPE; }   // off = 离草边的距离
  // 地形：只有农田那几块下沉 0.22（草是平的；沙滩是另一张网格）
  function stageY(x, z) {
    var y = 0;
    for (var i = 0; i < FARMS.length; i++) {
      var F = FARMS[i];
      var qx = Math.abs(x - F.x) - F.w / 2, qz = Math.abs(z - F.z) - F.d / 2;
      var out = Math.max(qx, qz);
      if (out <= 0) y -= .22;
      else if (out < 3.2) y -= .22 * (1 - sstep(0, 3.2, out));
    }
    return y;
  }

  /* ---------- 天空 ---------- */
  function buildSky() {
    var geo = new T.SphereGeometry(600, 32, 20);
    var mat = new T.ShaderMaterial({
      uniforms: {
        top: { value: A.srgb(A.PAL.skyTop) },
        mid: { value: A.srgb(A.PAL.skyHorizon) },
        bot: { value: A.srgb(A.PAL.haze) }
      },
      vertexShader: 'varying vec3 vL; void main(){ vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vL;',
        'void main(){',
        '  float h = normalize(vL).y;',
        // 地平线上一条很窄的暖粉，往上很快就是通透的蓝。
        // 以前蓝要爬到仰角 55° 才出来，低角度机位只看得到灰紫的地平线带 —— 整片天都是灰的。
        '  vec3 c = mix(bot, mid, smoothstep(-0.005, 0.022, h));',
        '  c = mix(c, top, smoothstep(0.02, 0.17, h));',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'
      ].join('\n'),
      side: T.BackSide, depthWrite: false, fog: false
    });
    var sky = new T.Mesh(geo, mat);
    sky.frustumCulled = false;
    sky.renderOrder = -1;
    scene.add(sky);
    return sky;
  }

  /* ---------- 云：天空不能是一块空渐变 ---------- */
  function buildClouds() {
    var R = A.rng(301);
    var tops = [], bottoms = [];
    // 云必须落在「地平线以上 0~5 度」这条窄带里才看得见（相机高 9.8m，俯角 18 度，
    // 画框顶边只比水平线高 5 度），所以云压得很低、离得不远
    var spots = [
      { x: -38, y: 13.1, z: -55, s: 1.0 }, { x: 34, y: 16.1, z: -95, s: 1.25 },
      { x: 58, y: 14.8, z: -70, s: .85 }, { x: -70, y: 14.3, z: -75, s: 1.1 },
      { x: 92, y: 21.1, z: -140, s: .75 }, { x: -30, y: 17.8, z: -120, s: .9 }
    ];
    spots.forEach(function (sp, ci) {
      var lobes = 4 + Math.floor(R() * 3);
      for (var i = 0; i < lobes; i++) {
        var r = (2.4 + R() * 2.2) * sp.s;   // 云要小：远看才像云不像贴片
        var g = new T.SphereGeometry(r, 12, 8);
        g.scale(1.25, .52, 1);
        g.translate((i - lobes / 2) * r * .95, R() * r * .22, R() * r * .5);
        g.translate(sp.x, sp.y, sp.z);
        (R() > .45 ? tops : bottoms).push(g);
      }
    });
    var mt = new T.MeshBasicMaterial({ color: 0xf6f8fc, fog: false });
    var mb = new T.MeshBasicMaterial({ color: 0xdae4f0, fog: false });
    if (tops.length) { var m1 = A.merge(tops, mt); m1.frustumCulled = false; m1.castShadow = false; scene.add(m1); }
    if (bottoms.length) { var m2 = A.merge(bottoms, mb); m2.frustumCulled = false; m2.castShadow = false; scene.add(m2); }
  }

  /* ---------- 空中花粉 / 小光点（慢慢飘） ---------- */
  var POLLEN = null;
  function buildPollen() {
    var n = 48;                                   // 30~60 之间
    var R = A.rng(707);
    var pos = new Float32Array(n * 3), base = [];
    for (var i = 0; i < n; i++) {
      var x = -17 + R() * 33, z = -11 + R() * 25, y = .7 + R() * 6.5;
      base.push({ x: x, y: y, z: z, ph: R() * 6.283, sp: .18 + R() * .4, amp: .35 + R() * .9 });
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    }
    var geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    // 软圆点贴图
    var c = document.createElement('canvas'); c.width = c.height = 64;
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,248,225,1)');
    grd.addColorStop(.30, 'rgba(255,228,165,.55)');
    grd.addColorStop(1, 'rgba(255,214,140,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    var tex = new T.CanvasTexture(c);
    tex.encoding = T.sRGBEncoding;
    var m = new T.PointsMaterial({
      size: .34, map: tex, transparent: true, depthWrite: false,
      blending: T.AdditiveBlending, sizeAttenuation: true, color: 0xFFE9C0, fog: false
    });
    var pts = new T.Points(geo, m);
    pts.frustumCulled = false;
    scene.add(pts);
    POLLEN = { pts: pts, base: base, attr: geo.attributes.position };
    return POLLEN;
  }
  function updatePollen(t) {
    if (!POLLEN) return;
    var arr = POLLEN.attr.array, bs = POLLEN.base;
    for (var i = 0; i < bs.length; i++) {
      var b = bs[i], tt = t * b.sp + b.ph;
      arr[i * 3] = b.x + Math.sin(tt * .7) * b.amp;
      arr[i * 3 + 1] = b.y + Math.sin(tt * .5 + 1.7) * b.amp * .55;
      arr[i * 3 + 2] = b.z + Math.cos(tt * .6) * b.amp;
    }
    POLLEN.attr.needsUpdate = true;
  }

  /* ---------- 极坐标网格 ----------
     岛的边界是「随方向起伏的圆」，所以地形不能是方形平面 ——
     俯视看方形平面就是一块绿板，边缘硬邦邦的。
     这里以岛心为心、按角度分段、半径随方向变 → 边界天然是圆的。 */
  var ISLE_SEG = 144;    // 圆周分段
  var ISLE_RING = 56;     // 岛的径向分段
  var BEACH_RING = 12;    // 沙滩的径向分段
  var SEA_RING = 56;      // 海面的径向分段
  function buildPolar(rings, seg, vertFn, hole) {
    var pos = [], col = [], uv = [], idx = [];
    var base = 0;
    // hole=true：不要中心点，做成「环」（沙滩和海都是环，中心要让给岛）
    if (!hole) {
      var c0 = vertFn(0, 0);
      pos.push(c0.x, c0.y, c0.z); col.push(c0.r, c0.g, c0.b); uv.push(c0.u, c0.v);
      base = 1;
    }
    for (var ri = 1; ri <= rings; ri++) {
      for (var si = 0; si < seg; si++) {
        var p = vertFn(ri, si);
        pos.push(p.x, p.y, p.z); col.push(p.r, p.g, p.b); uv.push(p.u, p.v);
      }
    }
    if (!hole) {
      for (var s = 0; s < seg; s++) idx.push(0, base + ((s + 1) % seg), base + s);
    }
    for (var r2 = 1; r2 < rings; r2++) {
      var i0 = base + (r2 - 1) * seg, i1 = i0 + seg;
      for (var s2 = 0; s2 < seg; s2++) {
        var s3 = (s2 + 1) % seg;
        idx.push(i0 + s2, i1 + s2, i1 + s3);
        idx.push(i0 + s2, i1 + s3, i0 + s3);
      }
    }
    var geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('color', new T.BufferAttribute(new Float32Array(col), 3));
    geo.setAttribute('uv', new T.BufferAttribute(new Float32Array(uv), 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // 绕序反了就整体翻面（极坐标网格很容易搞反朝向）
    var nrm = geo.attributes.normal, sum = 0;
    for (var i = 0; i < nrm.count; i++) sum += nrm.getY(i);
    if (sum < 0) {
      var ix = geo.index.array;
      for (var k = 0; k < ix.length; k += 3) { var tt = ix[k]; ix[k] = ix[k + 2]; ix[k + 2] = tt; }
      geo.index.needsUpdate = true;
      geo.computeVertexNormals();
    }
    return geo;
  }

  /* ---------- 岛（草地） ---------- */
  function buildIsland() {
    var geo = buildPolar(ISLE_RING, ISLE_SEG, function (ri, si) {
      var a = si / ISLE_SEG * Math.PI * 2;
      var R = isleR(a) * (ri / ISLE_RING);
      var x = Math.cos(a) * R, z = Math.sin(a) * R;
      var c = grassColor(x, z);
      // UV 按世界尺度铺：草皮贴图密度和样品台一模一样（21 次 / 44m）
      return { x: x, y: stageY(x, z), z: z, r: c[0], g: c[1], b: c[2], u: x / 44 + .5, v: z / 44 + .5 };
    });
    var mesh = new T.Mesh(geo, A.matGrass(21));
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }

  /* ---------- 沙滩（干沙 + 湿沙带，跟着岛形绕一圈） ---------- */
  function buildBeach() {
    var dry = A.srgb(A.PAL.sandDry), wet = A.srgb(A.PAL.sandWet);
    var geo = buildPolar(BEACH_RING, ISLE_SEG, function (ri, si) {
      var a = si / ISLE_SEG * Math.PI * 2;
      var off = ri / BEACH_RING * BEACH_W;          // 离草边的距离
      var R = isleR(a) + off;
      var x = Math.cos(a) * R, z = Math.sin(a) * R;
      // 和样品台同一条过渡：草边上是干沙，往外慢慢变湿
      var t = sstep(0, 2.2, off);
      var c = [lerp(dry.r, wet.r, t), lerp(dry.g, wet.g, t), lerp(dry.b, wet.b, t)];
      var gg = (vnoise(x * 3, z * 3, 1.4, 7) - .5) * .05;   // 沙面颗粒
      return {
        x: x, y: beachY(off), z: z,
        r: c[0] * (1 + gg), g: c[1] * (1 + gg), b: c[2] * (1 + gg),
        u: x / 8, v: z / 8
      };
    }, true);
    var mesh = new T.Mesh(geo, A.mat(0xffffff, { rough: .95, vertexColors: true }));
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }

  /* ---------- 海（从水边铺到 400m）+ 一圈白浪花 ---------- */
  function buildSea() {
    var near = A.srgb(A.PAL.waterNear), far = A.srgb(A.PAL.waterFar);
    var geo = buildPolar(SEA_RING, ISLE_SEG, function (ri, si) {
      var a = si / ISLE_SEG * Math.PI * 2;
      // 近岸密、远处疏：前 16m 的颜色渐变要看得清
      var off = WATER_OFF + 380 * Math.pow(ri / SEA_RING, 2.5);
      var R = isleR(a) + off;
      var t = clamp((off - WATER_OFF) / 16, 0, 1);
      return {
        x: Math.cos(a) * R, y: WATER_Y, z: Math.sin(a) * R,
        r: lerp(near.r, far.r, t), g: lerp(near.g, far.g, t), b: lerp(near.b, far.b, t),
        u: 0, v: 0
      };
    }, true);
    var wm = A.mat(0xffffff, { rough: .34, vertexColors: true, transparent: true, opacity: .93, depthWrite: false });
    var water = new T.Mesh(geo, wm);
    water.renderOrder = 1;
    scene.add(water);

    /* 浪花：绕着岛的一圈白带（宽度不均匀），外面再撒些泡沫小圆点。
       用一条连续的极坐标带（不是一块块小方片）——
       小方片在近处看会连成一圈台阶，台阶很假。 */
    var foamCol = A.srgb(A.PAL.foam);
    var foamGeo = buildPolar(2, 256, function (ri, si) {
      var a = si / 256 * Math.PI * 2;
      var R0 = isleR(a);
      // 低频起伏为主：高频太多就成了锯齿
      var wob = Math.sin(a * 5.3 + .8) * .45 + Math.sin(a * 9.1 + 2.4) * .2;
      var wdt = .55 + (Math.sin(a * 3.7 + 1) * .5 + .5) * .85;   // 宽度不均匀：0.55~1.4m
      var r = R0 + WATER_OFF + wob * .5 + (ri === 1 ? 0 : wdt);
      return {
        x: Math.cos(a) * r, y: WATER_Y + .015, z: Math.sin(a) * r,
        r: foamCol.r, g: foamCol.g, b: foamCol.b, u: 0, v: 0
      };
    }, true);
    var dots = [], RR = A.rng(53);
    for (var f = 0; f < 170; f++) {
      var a2 = RR() * Math.PI * 2;
      var r0 = isleR(a2) + WATER_OFF + (RR() - .3) * 1.2;
      var dg = new T.SphereGeometry(.06 + RR() * .09, 8, 6);
      dg = A.xf(dg, Math.cos(a2) * r0, WATER_Y + .03, Math.sin(a2) * r0, 0, 0, 0, 1, 1, .4);
      A.tintSolid(dg, A.PAL.foam);
      dots.push(dg);
    }
    // 泡沫必须画在水面之后：水面是半透明的，泡沫排在前面会被水盖掉
    var foamMesh = A.merge([foamGeo].concat(dots),
      A.mat(0xffffff, { rough: .7, vertexColors: true, transparent: true, opacity: .85, depthWrite: false }), false);
    foamMesh.renderOrder = 2;
    scene.add(foamMesh);
    return water;
  }

  /* ---------- 摆件 ---------- */
  var PROPS = [];      // 供 probe() 量底面倾角 / 离地高度
  var STATS = {};      // 数量表：交付时逐条核对用户给的数量指标

  /* ================= 第 4 步：整座岛扩大 + 四区规划 =================
     岛心在 (0,0)。四个区按方向分，互不贴着，中间隔草地和树：
       小镇街区  西侧偏北，中心 (-11,-3)
       农田牧场  东侧，x 20~42（以后种地玩法主要在那儿）
       果园      北侧，z -30~-45
       岸边码头  西南
     这一轮只铺小镇；其余三区只留地形 + 连接它们的土路，地面保持平整草地。 */
  var ZONES = {
    town:  { x: -11, z: -3, r: 26, name: '小镇街区' },
    farm:  { x: 30, z: 4, r: 19, name: '农田牧场' },
    orch:  { x: -6, z: -37, r: 15, name: '果园' },
    shore: { x: -31, z: 24, r: 18, name: '岸边码头' }
  };
  // 9 栋房子（数量不变）：主街北排 4 栋、南排 4 栋、北边岔路尽头 1 栋。
  // 相邻两栋中心距 11.2~11.4m，屋檐最宽约 7.5m → 屋顶之间空出 3.7~3.9m
  //（俯视时屋顶不重叠、不互相遮挡）。
  var HOUSES = [
    { x: -31.9, z: -7.0,  rot: .21,      wall: 'wallCream',  roof: 'roofBrick', door: 'doorRed' },     // 红顶房
    { x: -20.9, z: -9.4,  rot: .21,      wall: 'wallButter', roof: 'roofSlate', door: 'doorTeal' },    // 黄顶房
    { x: -2.7,  z: -13.4, rot: .21,      wall: 'wallPink',   roof: 'roofMoss',  door: 'doorMustard' }, // 粉顶房
    { x: 8.4,   z: -15.8, rot: .21,      wall: 'wallMint',   roof: 'roofClay',  door: 'doorBlue' },    // 薄荷房
    { x: -25.8, z: 8.8,   rot: 3.3516,   wall: 'wallWhite',  roof: 'roofChoco', door: 'doorRed' },     // 白顶房
    { x: -14.7, z: 6.4,   rot: 3.3516,   wall: 'wallBlue',   roof: 'roofBrick', door: 'doorMustard' }, // 蓝顶房
    { x: -3.7,  z: 4.0,   rot: 3.3516,   wall: 'wallCream',  roof: 'roofMoss',  door: 'doorTeal' },    // 米黄房
    { x: 7.3,   z: 1.6,   rot: 3.3516,   wall: 'wallPink',   roof: 'roofSlate', door: 'doorBlue' },    // 粉顶房二
    { x: -13.5, z: -26.0, rot: 0,        wall: 'wallButter', roof: 'roofBrick', door: 'doorRed' }      // 黄顶房二（北岔路尽头）
  ];
  // 果园（北侧）：七棵果树，两小丛
  var FRUIT = [
    { x: -18.0, z: -33.0 }, { x: -12.0, z: -37.5 }, { x: -21.5, z: -38.5 },
    { x: -3.0, z: -34.5 }, { x: 2.5, z: -38.5 }, { x: -7.0, z: -42.0 }, { x: 7.0, z: -41.0 }
  ];
  var PINES = [{ x: -24.0, z: -33.0 }, { x: -14.0, z: -41.0 }];
  var PATHS = [
    // —— 主街：贯穿小镇中心，宽 4.4m（比上一版加宽）——
    { x1: -34.0, z1: 2.0, x2: 15.5, z2: -8.8, w: 4.4, main: 1 },
    // —— 北岔路：广场 → 果园，末端的房子 ——
    { x1: -11.9, z1: -6.9, x2: -13.4, z2: -21.6, w: 2.4 }
  ];
  // 区与区之间的土路：这一轮只留路面（两侧是平整草地），
  // 不算进镇上的草丛密度 —— 免得草的预算被空旷的区际路吃掉
  var ZONE_PATHS = [
    { x1: -13.4, z1: -21.6, x2: -18.2, z2: -28.4, w: 2.4 },   // 小镇 → 果园
    { x1: -18.2, z1: -28.4, x2: -13.0, z2: -37.0, w: 2.4 },
    { x1: 15.5, z1: -8.8, x2: 21.5, z2: -11.8, w: 2.8 },     // 小镇 → 农田（到田头）
    { x1: 21.5, z1: -11.8, x2: 33.0, z2: -13.0, w: 2.6 },     // 围着农田绕
    { x1: 33.0, z1: -13.0, x2: 41.0, z2: -5.0, w: 2.6 },
    { x1: 41.0, z1: -5.0, x2: 41.5, z2: 6.0, w: 2.6 },
    { x1: 41.5, z1: 6.0, x2: 34.0, z2: 9.5, w: 2.6 },
    { x1: -31.2, z1: 1.4, x2: -32.0, z2: 10.0, w: 2.4 },      // 小镇 → 码头
    { x1: -32.0, z1: 10.0, x2: -31.0, z2: 22.0, w: 2.4 },
    { x1: -31.0, z1: 22.0, x2: -31.0, z2: 33.0, w: 2.4 },
    { x1: -31.0, z1: 33.0, x2: -33.0, z2: 42.0, w: 2.4 }
  ];
  // 小广场：在街区正中（主街从中间穿过去）
  var PLAZA = { x: -11.0, z: -3.0, w: 9.0, d: 8.0, rot: -.214 };
  // 风车搬到农田那边（它是农具，不是镇上的东西）
  var WINDMILL = { x: 22.0, z: 6.0 };
  var DENSE = [];       // 草丛密度：每个大东西周围加一圈

  function distSeg(x, z, x1, z1, x2, z2) {
    var dx = x2 - x1, dz = z2 - z1;
    var l2 = dx * dx + dz * dz;
    var t = l2 ? clamp(((x - x1) * dx + (z - z1) * dz) / l2, 0, 1) : 0;
    return Math.hypot(x - (x1 + dx * t), z - (z1 + dz * t));
  }
  // 草丛密度：墙根、树下、田边更密，路两边次之
  function grassDensity(x, z) {
    // 开阔草坪几乎不长草（.012 = 真的只是零星点缀）
    // 3000 簇全挤在墙根/栅栏脚/路边/树下/田埂那一圈，开阔草坪留平整草地
    var d = .012;
    for (var i = 0; i < DENSE.length; i++) {
      var s = DENSE[i], dd = Math.hypot(x - s.x, z - s.z);
      if (dd < s.r) d += s.w * (1 - dd / s.r) * 1.6;
    }
    for (var j = 0; j < PATHS.length; j++) {
      var P = PATHS[j], dp = distSeg(x, z, P.x1, P.z1, P.x2, P.z2);
      var edge = P.w / 2;
      if (dp > edge - .1 && dp < edge + 1.6) d += .62 * (1 - (dp - edge) / 1.6);
    }
    return Math.min(1, d);
  }
  // 圆头草团的密度：只长在墙根/栅栏脚/树下/路边这些「贴边」的地方，
  // 开阔草坪一点不长（基准项直接是 0）—— 人眼近景要有草，但草坪仍要平整
  function grassClumpDensity(x, z) {
    var d = 0;
    for (var i = 0; i < DENSE.length; i++) {
      var s = DENSE[i], r = s.r * .62, dd = Math.hypot(x - s.x, z - s.z);
      if (dd < r) d += s.w * (1 - dd / r) * 1.7;
    }
    for (var j = 0; j < PATHS.length; j++) {
      var P = PATHS[j], dp = distSeg(x, z, P.x1, P.z1, P.x2, P.z2);
      var edge = P.w / 2;
      if (dp > edge - .1 && dp < edge + 1.2) d += .58 * (1 - (dp - edge) / 1.2);
    }
    return Math.min(1, d);
  }
  // 农田里、路面正中、房子底下不长草
  function grassAvoid(x, z) {
    for (var i = 0; i < FARMS.length; i++) {
      var F = FARMS[i];
      if (Math.abs(x - F.x) < F.w / 2 + 1.1 && Math.abs(z - F.z) < F.d / 2 + 1.1) return true;
    }
    for (var j = 0; j < PATHS.length; j++) {
      var P = PATHS[j];
      if (distSeg(x, z, P.x1, P.z1, P.x2, P.z2) < P.w / 2 - .12) return true;
    }
    for (var j2 = 0; j2 < ZONE_PATHS.length; j2++) {
      var P2 = ZONE_PATHS[j2];
      if (distSeg(x, z, P2.x1, P2.z1, P2.x2, P2.z2) < P2.w / 2 - .12) return true;
    }
    for (var k = 0; k < HOUSES.length; k++) {
      var H = HOUSES[k], cs = Math.cos(H.rot), sn = Math.sin(H.rot);
      var lx = (x - H.x) * cs + (z - H.z) * sn;
      var lz = -(x - H.x) * sn + (z - H.z) * cs;
      if (Math.abs(lx) < 3.0 && Math.abs(lz) < 2.6) return true;
    }
    return offEdge(x, z) > -.2;      // 到了岸边就不长草了
  }

  var SHADOWS = [];
  function shadowAt(x, z, r, o, rot) {
    var cs = A.contactShadow(r, o); cs.position.set(x, .012, z); if (rot) cs.rotation.y = rot;
    SHADOWS.push(cs); return cs;
  }

  /* ---------- 远处的草用低模（LOD）----------
     近景的圆头草团保持 art-spec 里的原造型（8×6 的球，四个球一簇）；
     远处的换成 6×4 的球、三球一簇：肉眼看不出差别，面数少 60%。
     窄叶草同理：远处从 4~6 片叶子减到 3 片。 */
  function clumpGeoLod(seed, hex) {
    var R = A.rng(seed);
    var geos = [];
    var n = 3 + Math.floor(R() * 2);
    for (var i = 0; i < n; i++) {
      var a = R() * Math.PI * 2, r = R() * .065;
      var s = new T.SphereGeometry(.030 + R() * .016, 6, 4);
      s.scale(1, .82, 1);
      s.translate(Math.cos(a) * r, .030 + R() * .055, Math.sin(a) * r);
      A.tintSolid(s, A.shade(hex, (R() - .5) * .10));
      geos.push(s);
    }
    return T.BufferGeometryUtils.mergeBufferGeometries(geos, false);
  }
  // 一片草叶（和 art-spec 的 leafBlade 一样，只是这里自己留一份给 LOD 用）
  function leafBladeLod(o) {
    o = o || {};
    var len = o.len || .26, wid = o.wid || .062, bend = o.bend || .16;
    var ts = [0, .34, .67, .90], ws = [.40, 1, .90, .58];
    var pos = [], idx = [];
    for (var r = 0; r < ts.length; r++) {
      var t = ts[r], w = wid * ws[r];
      var cx = bend * t * t, cy = len * t;
      for (var s = -1; s <= 1; s++) {
        var fold = (s === 0) ? w * .16 : 0;
        pos.push(cx + s * w, cy + fold, 0);
      }
    }
    pos.push(bend, len, 0);
    var apex = pos.length / 3 - 1;
    for (var r2 = 0; r2 < ts.length - 1; r2++) {
      var a = r2 * 3, b = (r2 + 1) * 3;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
      idx.push(a + 1, a + 2, b + 1, b + 2, b + 2, b);
    }
    var last = (ts.length - 1) * 3;
    idx.push(last, last + 1, apex);
    idx.push(last + 1, last + 2, apex);
    var g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
  function tuftGeoLod(seed, hex) {
    var R = A.rng(seed);
    var geos = [];
    for (var i = 0; i < 3; i++) {
      var a = (i / 3) * Math.PI * 2 + (R() - .5) * .55;
      var len = .12 + R() * .08, wid = .030 + R() * .016;
      var lg = leafBladeLod({ len: len, wid: wid, bend: .05 + R() * .09 });
      lg.rotateY(a);
      lg.rotateZ(.05 + R() * .15);
      lg.translate(Math.cos(a) * .035, 0, Math.sin(a) * .035);
      A.tintSolid(lg, A.shade(hex, (R() - .45) * .13));
      geos.push(lg);
    }
    return T.BufferGeometryUtils.mergeBufferGeometries(geos, false);
  }

  function place() {
    var g = new T.Group(); scene.add(g);
    // 挡脸物单独一组：不参与最后的整场景合并，才能单独半透明
    var gThin = new T.Group(); scene.add(gThin);
    STATS = { houses: 0, fruitTrees: 0, pines: 0, farms: 0, windmill: 0, backTrees: 0,
      bushes: 0, flowerClusters: 0, grassTufts: 0, grassClumps: 0, benches: 0, barrels: 0, crates: 0,
      clotheslines: 0, lampPosts: 0, signposts: 0, hayBales: 0, carts: 0, scarecrows: 0,
      paths: 0, wornSoil: 0, windows: 0, mailboxes: 0 };
    var R = A.rng(7);
    var FL = [A.PAL.flowerWhite, A.PAL.flowerYellow, A.PAL.flowerCoral, A.PAL.flowerBlue, A.PAL.flowerPink];
    var clusters = [];    // 花的团
    var bushPts = [];     // 灌木的位置

    /* ================= 房子（9 栋，同画风不同配色） ================= */
    HOUSES.forEach(function (H, i) {
      var h = A.house({ w: 5.2, d: 4.4, h: 3.2, rise: 1.4, wall: A.PAL[H.wall], roof: A.PAL[H.roof], door: A.PAL[H.door], seed: 5 + i * 11 });
      h.position.set(H.x, 0, H.z); h.rotation.y = H.rot; A.mergeByMaterial(h); g.add(h);
      PROPS.push({ name: 'house' + i, x: H.x, z: H.z, rot: H.rot, w: 5.5, d: 4.7, base: 0 });
      STATS.houses++;
      DENSE.push({ x: H.x, z: H.z, r: 3.8, w: .62 });
      // 接触阴影：屋子陷进草里
      shadowAt(H.x, H.z, 4.4, .40, H.rot);

      var c = Math.cos(H.rot), s = Math.sin(H.rot);
      function L(lx, lz) { return [H.x + lx * c + lz * s, H.z - lx * s + lz * c]; }
      // 门口台阶 + 磨出来的地面
      var d = L(0, 2.5); var door = L(0, 2.2);
      var step = A.add(g, new T.BoxGeometry(1.9, .14, .7), A.matFlat(0xb9b1a2, .95), d[0], .07, d[1]);
      step.rotation.y = H.rot;
      var ws = A.wornSoil({ r: 1.5, n: 4, seed: 200 + i, color: A.PAL.path4 });
      ws.position.set(door[0], .008, door[1]); g.add(ws);
      // 门口盆栽
      var pot = A.add(g, new T.CylinderGeometry(.26, .21, .36, 12), A.matFlat(0xc2704c, .93), 0, .18, 0);
      var p2 = L(-1.9, 3.0);
      pot.position.set(p2[0], .18, p2[1]);

      /* —— 每栋房子有自己的小前院 ——
         1) 一段白色圆头栅栏（沿街方向，偏一边，不挡通街的小路）
         2) 一个花坛 或者 几丛灌木（两种交替，不要九栋一模一样）
         3) 一条通到主街的小石板路 */
      // (1) 白色圆头栅栏
      var fp = L(-2.9, 4.3);
      var fen = A.fence({ len: 4.2, seed: 900 + i * 3 });
      fen.position.set(fp[0], 0, fp[1]); fen.rotation.y = H.rot; g.add(fen);
      DENSE.push({ x: fp[0], z: fp[1], r: 2.4, w: .55 });
      // 栅栏角柱也算挡脸（不然整根横杆横在画面里）
      [[-2.1, 0], [2.1, 0]].forEach(function (o2) {
        var cp = L(-2.9 + o2[0], 4.3 + o2[1]);
        BLOCKERS.push({ x: cp[0], z: cp[1], r: .2, obj: null });
      });
      // (2) 花坛 / 灌木
      if (i % 2 === 0) {
        var bed = L(2.5, 3.9);
        var ws2 = A.wornSoil({ r: 1.35, n: 5, seed: 1800 + i, color: A.PAL.path4 });
        ws2.position.set(bed[0], .008, bed[1]); g.add(ws2);
        DENSE.push({ x: bed[0], z: bed[1], r: 2.2, w: .55 });
        shadowAt(bed[0], bed[1], 1.2, .3);
        for (var bk = 0; bk < 5; bk++) {
          var aa = bk / 5 * 6.283 + i, rr = .18 + (bk % 3) * .42;
          clusters.push({
            x: bed[0] + Math.cos(aa) * rr, z: bed[1] + Math.sin(aa) * rr, n: 4,
            c1: FL[(i + bk) % 5], c2: FL[(i + bk + 2) % 5], seed: 3200 + i * 10 + bk
          });
        }
      } else {
        [[2.2, 3.2], [3.0, 4.1], [2.4, 5.0]].forEach(function (b, k) {
          var w2 = L(b[0], b[1]);
          bushPts.push({ x: w2[0], z: w2[1] });
          DENSE.push({ x: w2[0], z: w2[1], r: 1.5, w: .5 });
        });
      }
      // (3) 通到主街的小石板路
      var ya = L(0, 2.6), yb = L(0, 6.9);
      var yp = A.pathStrip({ x1: ya[0], z1: ya[1], x2: yb[0], z2: yb[1], w: 1.35, seed: 1200 + i });
      A.mergeByMaterial(yp); g.add(yp);
      PATHS.push({ x1: ya[0], z1: ya[1], x2: yb[0], z2: yb[1], w: 1.35, yard: 1 });

      // 墙根：只留两三丛灌木 + 一小撮花（不塞满）
      var wallPts = [[-3.2, 1.4], [1.5, 3.0], [-1.3, 2.9]];
      wallPts.forEach(function (p, k) {
        var w3 = L(p[0], p[1]);
        bushPts.push({ x: w3[0], z: w3[1] });
        DENSE.push({ x: w3[0], z: w3[1], r: 1.2, w: .5 });
        if (k === 1) {
          clusters.push({
            x: w3[0] + (R() - .5) * .7, z: w3[1] + (R() - .5) * .7, n: 3 + Math.floor(R() * 3),
            c1: FL[(i * 2 + k) % 5], c2: FL[(i * 2 + k + 2) % 5], seed: 300 + i * 10 + k
          });
        }
      });
      // 木柴堆（只给三栋，省面数）
      if (i % 3 === 1) {
        var fw = L(-3.6, -2.6);
        var wd = A.mergeByMaterial(A.firewood({ seed: 400 + i }));
        wd.position.set(fw[0], 0, fw[1]); wd.rotation.y = H.rot + .4; g.add(wd);
      }
      // 晾衣绳（只留一条）
      if (i === 1) {
        var cl = A.mergeByMaterial(A.clothesline({ len: 4.6, seed: 77 }));
        var cc = L(-4.6, -4.2);
        cl.position.set(cc[0], 0, cc[1]); cl.rotation.y = H.rot + 1.15; g.add(cl);
        DENSE.push({ x: cc[0], z: cc[1], r: 2.6, w: .4 });
      }
      // 长椅（放在院子角上）
      if (i === 4) {
        var bn = A.mergeByMaterial(A.bench({ len: 2.3 }));
        var bb = L(-3.4, 3.0);
        bn.position.set(bb[0], 0, bb[1]); bn.rotation.y = H.rot + Math.PI / 2; g.add(bn);
        addBlocker(bb[0], bb[1], .62);
      }
    });

    /* ================= 路 ================= */
    PATHS.concat(ZONE_PATHS).forEach(function (P, i) {
      var ps = A.pathStrip({ x1: P.x1, z1: P.z1, x2: P.x2, z2: P.z2, w: P.w, seed: 11 + i * 5 });
      A.mergeByMaterial(ps); g.add(ps);
      ps.traverse(function (o) { if (o.isMesh) o.castShadow = false; });  // 贴地的石板，投影看不出来
      STATS.paths++;
    });
    // 路口的磨土
    var j1 = A.wornSoil({ r: 2.2, n: 5, seed: 501 }); j1.position.set(-11.0, .008, -3.0); g.add(j1);
    var j2 = A.wornSoil({ r: 1.8, n: 4, seed: 502 }); j2.position.set(15.0, .008, -8.4); g.add(j2);
    // 路牌：三个路口各一块（都不做成可淡出的，省 draw call）
    function signpostAt(x, z, rot, hex) {
      var sp = addThin(A.mergeByMaterial(A.signpost({ color: hex || A.PAL.woodLight })), x, z, .22, false);
      sp.rotation.y = rot; g.add(sp);
      STATS.signposts++;
    }
    signpostAt(-12.6, -8.2, .5, A.PAL.woodLight);
    signpostAt(16.6, -11.0, -1.1, A.PAL.fence);
    signpostAt(-30.4, 3.2, 2.4, A.PAL.woodLight);

    /* ================= 小镇街区（第 4 步重排） =================
       主街（4.4m 宽）+ 北岔路 + 街区正中的小广场；
       房子沿街两侧拉开，每栋带自己的小前院；
       路灯只沿主街一侧，隔 9 米一根；岔路口和广场各一根；
       剩下的空地就留平整草地 + 少量花 —— 要有能喘口气的地方。 */

    /* —— 邮箱：木柱 + 圆顶箱 + 小旗（颜色跟着房子走） —— */
    var MVC = A.mat(0xffffff, { rough: .85, vertexColors: true });
    function mailbox(x, z, rot, hex) {
      var g2 = new T.Group();
      var post = new T.BoxGeometry(.13, 1.02, .13);
      A.tintSolid(post, A.PAL.woodDark);
      A.add(g2, post, MVC, 0, .51, 0);
      var box = new T.BoxGeometry(.46, .32, .36);
      A.tintSolid(box, hex || A.PAL.doorRed);
      A.add(g2, box, MVC, 0, 1.16, 0);
      var lid = new T.SphereGeometry(.24, 12, 8);
      lid = A.xf(lid, 0, 1.30, 0, 0, 0, 0, 1, .52, .8);
      A.tintSolid(lid, hex || A.PAL.doorRed);
      A.add(g2, lid, MVC, 0, 0, 0);
      var flag = new T.BoxGeometry(.035, .22, .035);
      A.tintSolid(flag, A.PAL.doorMustard);
      A.add(g2, flag, MVC, .25, 1.30, 0);
      g2.position.set(x, 0, z); g2.rotation.y = rot;
      return g2;
    }
    /* —— 花箱：木箱 + 土 + 一排花 —— */
    function flowerBox(x, z, rot, seed) {
      var g2 = new T.Group();
      var box = new T.BoxGeometry(1.25, .34, .42);
      A.tintSolid(box, A.PAL.woodLight);
      A.add(g2, box, MVC, 0, .17, 0);
      var soil = new T.BoxGeometry(1.10, .06, .30);
      A.tintSolid(soil, A.PAL.soil);
      A.add(g2, soil, MVC, 0, .33, 0);
      var petals = [];
      var RR2 = A.rng(seed || 5);
      for (var i = 0; i < 11; i++) {
        var px = -.48 + (i % 6) * .19, pz = (i < 6 ? -.07 : .08);
        var s = new T.SphereGeometry(.075, 8, 6);
        s = A.xf(s, px, .40 + RR2() * .05, pz, 0, RR2() * 3, 0, 1, .8, 1);
        A.tintSolid(s, A.FLOWERS[i % 5]);
        petals.push(s);
      }
      var pm = A.merge(petals, MVC);
      pm.castShadow = false; pm.receiveShadow = true;
      g2.add(pm);
      g2.position.set(x, 0, z); g2.rotation.y = rot;
      return g2;
    }
    /* —— 小广场的石板地（石缝底 + 一格格圆石） —— */
    function plazaPatch(o) {
      var g2 = new T.Group();
      var RR3 = A.rng(o.seed || 77);
      var cols = [A.PAL.path, A.PAL.path2, A.PAL.path3, A.PAL.path4];
      var cs = Math.cos(o.rot), sn = Math.sin(o.rot);
      function P(lx, lz) { return [o.x + lx * cs + lz * sn, o.z - lx * sn + lz * cs]; }
      var base = new T.PlaneGeometry(o.w, o.d);
      base.rotateX(-Math.PI / 2); base.rotateY(o.rot);
      base.translate(o.x, .015, o.z);
      A.tintSolid(base, A.PAL.pathSeam);
      g2.add(A.merge([base], A.mat(0xffffff, { rough: .94, vertexColors: true }), false));
      var stones = [], step = .64;
      for (var lx = -o.w / 2 + .32; lx < o.w / 2; lx += step) {
        for (var lz = -o.d / 2 + .32; lz < o.d / 2; lz += step) {
          var sw = step * (.40 + RR3() * .14);
          var sg = new T.CylinderGeometry(sw * .62, sw * .58, .2, 8);
          var pp = P(lx + (RR3() - .5) * .14, lz + (RR3() - .5) * .14);
          sg = A.xf(sg, pp[0], -.05 + RR3() * .015, pp[1], 0, RR3() * 3, 0, 1, 1, .72 + RR3() * .45);
          A.tintSolid(sg, cols[Math.floor(RR3() * cols.length)]);
          stones.push(sg);
        }
      }
      g2.add(A.merge(stones, A.mat(0xffffff, { rough: .93, vertexColors: true })));
      return g2;
    }

    /* —— 路灯：主街一侧一根（隔 9 米），岔路口和广场各一根 —— */
    function lampAt(px, pz) {
      var lp = addThin(A.mergeByMaterial(A.lampPost({ h: 2.3 })), px, pz, .24, false);
      g.add(lp);
      DENSE.push({ x: px, z: pz, r: 1.5, w: .5 });
      shadowAt(px, pz, .45, .28);
      STATS.lampPosts++;
    }
    PATHS.forEach(function (P) {
      if (!P.main) return;
      var len = Math.hypot(P.x2 - P.x1, P.z2 - P.z1);
      var ux = (P.x2 - P.x1) / len, uz = (P.z2 - P.z1) / len;
      var nx = -uz, nz = ux;          // 街的北侧
      var n = Math.max(2, Math.round(len / 9.2));
      for (var i = 0; i < n; i++) {
        var t = (i + .5) / n;
        lampAt(P.x1 + (P.x2 - P.x1) * t + nx * (P.w / 2 + .5),
               P.z1 + (P.z2 - P.z1) * t + nz * (P.w / 2 + .5));
      }
    });
    // 岔路口 + 广场角上的路灯
    lampAt(-10.6, -8.4);      // 北岔路口
    lampAt(13.2, -9.8);      // 去农田的路口
    lampAt(-29.9, 1.9);      // 去码头的路口
    lampAt(PLAZA.x - 5.4, PLAZA.z + 3.4);
    lampAt(PLAZA.x + 5.4, PLAZA.z - 3.4);

    /* —— 广场：石板 + 北边一条花坛 + 四张长椅（南边两个角留空 = 预留长椅位） —— */
    var plaza = plazaPatch(PLAZA);
    A.mergeByMaterial(plaza); g.add(plaza);
    STATS.plaza = 1;
    // 花坛放在广场北边的一条，别种在路面上（主街从广场中间穿过）
    var pBed = A.wornSoil({ r: 1.5, n: 8, seed: 903, color: A.PAL.path4 });
    pBed.position.set(PLAZA.x - .66, .01, PLAZA.z - 3.03); pBed.scale.set(1.15, 1, .55); g.add(pBed);
    for (var pbi = 0; pbi < 8; pbi++) {
      var pbx = PLAZA.x - 1.7 + (pbi % 4) * 1.1, pbz = PLAZA.z - 3.3 + (pbi % 2) * .55;
      clusters.push({ x: pbx, z: pbz, n: 4, c1: FL[pbi % 5], c2: FL[(pbi + 2) % 5], seed: 2400 + pbi });
    }
    // 四张长椅：北边两张（花坛两头），南边两张
    [[-3.4, -3.1, Math.PI], [3.4, -3.1, Math.PI], [-2.2, 3.1, 0], [2.2, 3.1, 0]].forEach(function (b, i) {
      var bx = PLAZA.x + b[0] * Math.cos(PLAZA.rot) - b[1] * Math.sin(PLAZA.rot);
      var bz = PLAZA.z + b[0] * Math.sin(PLAZA.rot) + b[1] * Math.cos(PLAZA.rot);
      var bn = A.mergeByMaterial(A.bench({ len: 2.3 }));
      bn.position.set(bx, 0, bz); bn.rotation.y = b[2] + PLAZA.rot; g.add(bn);
      addBlocker(bx, bz, .62);
      DENSE.push({ x: bx, z: bz, r: 1.8, w: .5 });
      shadowAt(bx, bz, 1.0, .3);
    });
    // 广场四角（草地上）的灌木；南边两个角留空 = 以后加长椅不用改布局
    [[-5.2, -4.3], [5.2, -4.3], [-5.2, 4.3], [5.2, 4.3]].forEach(function (b, i) {
      var bx = PLAZA.x + b[0] * Math.cos(PLAZA.rot) - b[1] * Math.sin(PLAZA.rot);
      var bz = PLAZA.z + b[0] * Math.sin(PLAZA.rot) + b[1] * Math.cos(PLAZA.rot);
      bushPts.push({ x: bx, z: bz });
      DENSE.push({ x: bx, z: bz, r: 2.0, w: .5 });
    });

    /* —— 每栋房子门口一个邮箱（颜色跟着房子的门走）+ 窗下花箱 —— */
    HOUSES.forEach(function (H, i) {
      var c = Math.cos(H.rot), s = Math.sin(H.rot);
      function L(lx, lz) { return [H.x + lx * c + lz * s, H.z - lx * s + lz * c]; }
      var mb = L(1.65, 3.1);
      g.add(mailbox(mb[0], mb[1], H.rot + .5, A.PAL[H.door]));
      addBlocker(mb[0], mb[1], .26);
      DENSE.push({ x: mb[0], z: mb[1], r: 1.3, w: .5 });
      shadowAt(mb[0], mb[1], .45, .3);
      STATS.mailboxes++;
      var fb = L(-1.6, 2.55);
      g.add(flowerBox(fb[0], fb[1], H.rot, 800 + i));
      DENSE.push({ x: fb[0], z: fb[1], r: 1.2, w: .5 });
    });

    /* —— 街边的杂物：木桶、木箱（只留三处，放在镇子边上，不堵路） —— */
    [[13.6, -12.4], [-6.2, 12.6], [-27.4, -14.2]].forEach(function (b, i) {
      var bar = A.mergeByMaterial(A.barrel({})); bar.position.set(b[0], 0, b[1]); bar.rotation.y = i; g.add(bar);
      DENSE.push({ x: b[0], z: b[1], r: 1.3, w: .5 });
      shadowAt(b[0], b[1], .5, .3);
      var cr = A.mergeByMaterial(A.crate({ s: .6 })); cr.position.set(b[0] + .7, 0, b[1] - .5); cr.rotation.y = i * .7; g.add(cr);
      addBlocker(b[0] + .7, b[1] - .5, .4);
      STATS.barrels++; STATS.crates++;
    });

    /* —— 街坊之间只留三处花坛，其余留平整草地 —— */
    var BEDS = [
      // 位置都在街坊之间的空当里，不许压在路面上
      { x: -21.9, z: 10.6, r: 1.5 }, { x: -8.7, z: 7.8, r: 1.4 }, { x: -3.0, z: -18.6, r: 1.5 }
    ];
    BEDS.forEach(function (bd, i) {
      var ws = A.wornSoil({ r: bd.r, n: 6, seed: 950 + i, color: A.PAL.path4 });
      ws.position.set(bd.x, .008, bd.z); g.add(ws);
      DENSE.push({ x: bd.x, z: bd.z, r: bd.r + .8, w: .55 });
      shadowAt(bd.x, bd.z, bd.r * .9, .3);
      for (var k = 0; k < 8; k++) {
        var a = k / 8 * 6.283 + i * .7, rr = bd.r * (.12 + (k % 4) * .27);
        clusters.push({
          x: bd.x + Math.cos(a) * rr, z: bd.z + Math.sin(a) * rr, n: 4,
          c1: FL[(i + k) % 5], c2: FL[(i + k + 2) % 5], seed: 2600 + i * 20 + k
        });
      }
    });

    /* —— 街坊之间撒一点点灌木和小花（大部分空地留平整） —— */
    var RT2 = A.rng(8080);
    var filled = 0, tries = 0;
    while (filled < 18 && tries < 900) {
      tries++;
      var fx2 = -34 + RT2() * 46, fz2 = -30 + RT2() * 42;
      if (Math.hypot(fx2, fz2) > 40) continue;
      if (grassAvoid(fx2, fz2)) continue;
      var ok = true;
      for (var hi = 0; hi < HOUSES.length; hi++) {
        if (Math.hypot(fx2 - HOUSES[hi].x, fz2 - HOUSES[hi].z) < 5.6) { ok = false; break; }
      }
      if (!ok) continue;
      filled++;
      if (RT2() > .46) {
        bushPts.push({ x: fx2, z: fz2 });
        DENSE.push({ x: fx2, z: fz2, r: 1.9, w: .55 });
        shadowAt(fx2, fz2, .9, .32);
      } else {
        clusters.push({
          x: fx2, z: fz2, n: 4 + Math.floor(RT2() * 4),
          c1: FL[Math.floor(RT2() * 5)], c2: FL[Math.floor(RT2() * 5)], seed: 2800 + filled
        });
      }
    }
    // 零星小石子
    var peb3 = [], RP3 = A.rng(8180);
    for (var p3 = 0; p3 < 40; p3++) {
      var p3x = -34 + RP3() * 46, p3z = -30 + RP3() * 40;
      if (Math.hypot(p3x, p3z) > 38) continue;
      if (grassAvoid(p3x, p3z)) continue;
      peb3.push(A.pebble(p3x, p3z, .05 + RP3() * .10, 9100 + p3));
    }
    if (peb3.length) g.add(A.merge(peb3, A.matFlat(0xbdb4a4, .95)));

    /* ================= 果树（7 棵，成两丛） ================= */
    FRUIT.forEach(function (T2, i) {
      var t = A.broadTree({ h: 4.3 + (i % 3) * .35, seed: 17 + i * 13, fruit: i % 3 === 0 ? 'orange' : 'red' });
      t.position.set(T2.x, 0, T2.z); t.rotation.y = i * 1.1; A.mergeByMaterial(t); g.add(t);
      STATS.fruitTrees++;
      DENSE.push({ x: T2.x, z: T2.z, r: 2.6, w: .55 });
      shadowAt(T2.x, T2.z, 1.9, .34);
      // 树下落果 + 一小丛灌木或花
      var fr = [];
      for (var k = 0; k < 3; k++) {
        var a = R() * 6.28, r = 1.1 + R() * 1.5;
        var fg = new T.SphereGeometry(.085, 8, 6);
        fg = A.xf(fg, T2.x + Math.cos(a) * r, .09, T2.z + Math.sin(a) * r);
        A.tintSolid(fg, i % 3 === 0 ? A.PAL.fruitOrange : A.PAL.fruitRed);
        fr.push(fg);
      }
      g.add(A.merge(fr, A.matFlat(0xffffff, { rough: .8, vertexColors: true })));
      if (i % 2 === 0) {
        bushPts.push({ x: T2.x + (R() - .5) * 2.4, z: T2.z + (R() - .5) * 2.4 });
      } else {
        clusters.push({ x: T2.x + (R() - .5) * 2.2, z: T2.z + (R() - .5) * 2.2, n: 3 + Math.floor(R() * 3), c1: FL[i % 5], c2: FL[(i + 2) % 5], seed: 600 + i });
      }
    });

    /* ================= 松树 ================= */
    PINES.forEach(function (P, i) {
      var t = A.pineTree({ h: 5.4 + i * .4, seed: 19 + i * 7 });
      t.position.set(P.x, 0, P.z); A.mergeByMaterial(t); g.add(t);
      STATS.pines++;
      DENSE.push({ x: P.x, z: P.z, r: 2.3, w: .5 });
      shadowAt(P.x, P.z, 1.7, .3);
      bushPts.push({ x: P.x + (i ? -1.6 : 1.5), z: P.z + .9 });
      clusters.push({ x: P.x + (i ? -1.3 : 1.2), z: P.z + 1.4, n: 4, c1: FL[(i + 3) % 5], c2: FL[i % 5], seed: 700 + i });
    });

    /* ================= 风车 ================= */
    var wm = A.windmill({ h: 5.8, rot: .4 });
    wm.position.set(WINDMILL.x, 0, WINDMILL.z); A.mergeByMaterial(wm); g.add(wm);
    STATS.windmill++;
    DENSE.push({ x: WINDMILL.x, z: WINDMILL.z, r: 2.8, w: .5 });
    shadowAt(WINDMILL.x, WINDMILL.z, 2.0, .34);
    bushPts.push({ x: WINDMILL.x - 1.8, z: WINDMILL.z + 1.4 });

    /* ================= 农田（2 块） ================= */
    // 农田栅栏：角柱 + 每条边的中点（横杆也得算挡脸，不然整根横杆横在画面里）
    FARMS.forEach(function (F) {
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
        BLOCKERS.push({ x: F.x + s[0] * F.w / 2, z: F.z + s[1] * F.d / 2, r: .22, obj: null });
      });
      [[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(function (s) {
        BLOCKERS.push({ x: F.x + s[0] * F.w / 2, z: F.z + s[1] * F.d / 2, r: .22, obj: null });
      });
    });
    FARMS.forEach(function (F, i) {
      var fp = A.farmPlot({ w: F.w, d: F.d, seed: 41 + i * 17, crop: F.crop });
      fp.position.set(F.x, 0, F.z);
      // 农田作物不投影：这一片是下一轮「农田牧场」要重做的，
      // 麦子的影子又细又长（十几个 draw call），先省下来
      fp.traverse(function (o) { if (o.isMesh) o.castShadow = false; });
      g.add(fp);
      STATS.farms++;
      DENSE.push({ x: F.x, z: F.z, r: Math.max(F.w, F.d) * .45, w: .45 });
      // 稻草人 + 木桶 + 浇水壶 + 小锄头
      var sc = addThin(A.mergeByMaterial(A.scarecrow({ seed: 900 + i })), F.x - F.w * .3, F.z - F.d * .28, .40, true);
      sc.rotation.y = i * .7; gThin.add(sc);
      STATS.scarecrows++;
      shadowAt(sc.position.x, sc.position.z, .7, .3);
      var bar = A.mergeByMaterial(A.barrel({})); bar.position.set(F.x + F.w * .34, 0, F.z + F.d * .3); g.add(bar);
      var can = A.mergeByMaterial(A.wateringCan({})); can.position.set(F.x + F.w * .34 - .8, 0, F.z + F.d * .3 + .3); g.add(can);
      var hoe = A.mergeByMaterial(A.hoe({})); hoe.position.set(F.x + F.w * .34 - .7, 0, F.z + F.d * .3 - .5); hoe.rotation.y = .8; g.add(hoe);
      var cr = A.mergeByMaterial(A.crate({ s: .6 })); cr.position.set(F.x - F.w * .34, 0, F.z + F.d * .32); cr.rotation.y = .4; g.add(cr);
      // 田边长草和花
      clusters.push({ x: F.x - F.w * .52, z: F.z + F.d * .2, n: 4, c1: FL[(i + 1) % 5], c2: FL[(i + 3) % 5], seed: 800 + i });
      clusters.push({ x: F.x + F.w * .52, z: F.z - F.d * .3, n: 3, c1: FL[(i + 4) % 5], c2: FL[i % 5], seed: 810 + i });
    });

    /* ================= 灌木（成片） ================= */
    var bf = A.bushField({
      seed: 91, n: Math.max(12, bushPts.length + 16),
      pick: function (i, RR) {
        if (i < bushPts.length) return bushPts[i];
        // 小镇之外的部分：绕着岛撒，但不能撒到海里
        for (var k = 0; k < 24; k++) {
          var a = RR() * Math.PI * 2;
          var r = 10 + RR() * (isleR(a) - 13);
          if (r < 6) continue;
          var x = Math.cos(a) * r, z = Math.sin(a) * r;
          if (grassAvoid(x, z)) continue;
          return { x: x, z: z };
        }
        return { x: 0, z: 18 };
      }
    });
    // 灌木不投影：脚下本来就有一块接触阴影，远处更看不出来 —— 省下一大笔阴影面数
    bf.traverse(function (o) { if (o.isMesh) o.castShadow = false; });
    g.add(bf);

    /* ================= 花（成团） ================= */
    // 再补一些散在草地上的花团
    var extra = 0;
    while (clusters.length < 14 && extra < 400) {
      extra++;
      var fx = -32 + R() * 44, fz = -26 + R() * 38;
      if (grassAvoid(fx, fz)) continue;
      clusters.push({ x: fx, z: fz, n: 3 + Math.floor(R() * 5), c1: FL[Math.floor(R() * 5)], c2: FL[Math.floor(R() * 5)], seed: 1000 + extra });
    }
    // 岛边上再撒一批（用独立的随机数，不动小镇那串随机序列）
    var RF = A.rng(5050);
    var fextra = 0;
    while (fextra < 26 && fextra < 900) {
      fextra++;
      var fax = Math.cos(RF() * Math.PI * 2) * (12 + RF() * 34);
      var faz = Math.sin(RF() * Math.PI * 2) * (12 + RF() * 34);
      if (!onIsland(fax, faz) || grassAvoid(fax, faz)) continue;
      clusters.push({
        x: fax, z: faz, n: 3 + Math.floor(RF() * 5),
        c1: FL[Math.floor(RF() * 5)], c2: FL[Math.floor(RF() * 5)], seed: 3000 + fextra
      });
    }
    var ff = A.flowerField({ clusters: clusters });
    ff.traverse(function (o) { if (o.isMesh) o.castShadow = false; });   // 花太矮，投影看不出来
    g.add(ff);

    /* ================= 镇子边上的零星东西 =================
       不再往镇中心塞小物件 —— 空地要留出来喘口气。
       干草捆、手推车搬到农田那边；大灌木只放在镇子四角（不挡主街的视线）。 */
    var hb1 = addThin(A.mergeByMaterial(A.hayBale({ r: .74, len: 1.2 })), 23.6, 10.4, .78, true);
    hb1.rotation.y = .35; gThin.add(hb1);
    shadowAt(23.6, 10.4, 1.1, .40);
    var hb2 = addThin(A.mergeByMaterial(A.hayBale({ r: .62, len: 1.0 })), 22.6, 11.3, .66, true);
    hb2.rotation.y = -.5; gThin.add(hb2);
    shadowAt(22.6, 11.3, .95, .38);
    var hc = A.mergeByMaterial(A.handcart({}));
    hc.position.set(20.8, 0, 8.8); hc.rotation.y = -.62; g.add(hc);
    addBlocker(20.8, 8.8, .62);
    shadowAt(20.8, 8.8, 1.0, .38);
    var hcl = A.mergeByMaterial(A.hayBale({ r: .58, len: .95 }));
    hcl.position.set(22.4, 0, 10.2); hcl.rotation.y = .9; g.add(hcl);
    addBlocker(22.4, 10.2, .62);
    DENSE.push({ x: 20.8, z: 8.8, r: 2.0, w: .5 });

    /* ================= 镇子四角的大灌木（压住画面边角） ================= */
    var frameBush = [
      { x: -31.5, z: 13.6, s: 2.2 }, { x: 10.8, z: 9.6, s: 2.0 },
      { x: -19.5, z: -17.8, s: 1.9 }, { x: 14.8, z: -9.2, s: 1.8 }
    ];
    frameBush.forEach(function (b, i) {
      var bs = A.bush({ s: b.s, seed: 1800 + i * 13 });
      bs.position.set(b.x, 0, b.z); bs.rotation.y = i * 1.4; g.add(bs);
      DENSE.push({ x: b.x, z: b.z, r: b.s * 1.05, w: .6 });
      shadowAt(b.x, b.z, b.s * 1.1, .38);
    });

    /* ================= 远景树线：绕着岛一圈 =================
       岛变大之后，原先那条直直的树线会变成岛中央的一道墙。
       改成跟着岛形绕一圈：站在镇上往四面看，
       都是「近处小镇 → 远处一圈林子 → 更远处的海」。
       西边（开场机位看的方向）留一个缺口，让海能露出来。 */
    var RT = A.rng(3131);
    var backTrees = [];
    for (var btI = 0; btI < 56; btI++) {
      var btA = btI / 56 * Math.PI * 2 + (RT() - .5) * .12;
      if (btA > 2.55 && btA < 3.32) continue;      // 看海的缺口
      var btR = isleR(btA) - 2.4 - RT() * 2.6;
      // 别让树长在房子上（小镇靠西边，树线也在那一圈）
      var btx = Math.cos(btA) * btR, btz = Math.sin(btA) * btR;
      var tooClose = false;
      for (var hi2 = 0; hi2 < HOUSES.length; hi2++) {
        if (Math.hypot(btx - HOUSES[hi2].x, btz - HOUSES[hi2].z) < 8.0) { tooClose = true; break; }
      }
      if (tooClose) continue;
      backTrees.push({
        x: Math.cos(btA) * btR, z: Math.sin(btA) * btR,
        h: 4.6 + RT() * 2.3, k: RT() > .58 ? 'p' : 'b'
      });
    }
    backTrees.forEach(function (bt, i) {
      var t2 = bt.k === 'p'
        ? A.pineTree({ h: bt.h, seed: 2100 + i * 7 })
        : A.broadTree({ h: bt.h, seed: 2200 + i * 11 });
      t2.position.set(bt.x, 0, bt.z); t2.rotation.y = i * 1.3;
      A.mergeByMaterial(t2); g.add(t2);
      STATS.backTrees++;
      DENSE.push({ x: bt.x, z: bt.z, r: 2.6, w: .4 });
      shadowAt(bt.x, bt.z, 1.7, .3);
      bushPts.push({ x: bt.x + (i % 2 ? 1.3 : -1.3), z: bt.z + .6 });
    });
    // 树线脚下补一排灌木，别让林子孤零零地立着
    for (var btJ = 0; btJ < 34; btJ++) {
      var bA = (btJ + .5) / 34 * Math.PI * 2 + (RT() - .5) * .1;
      var bR = isleR(bA) - 4.6 - RT() * 2.2;
      bushPts.push({ x: Math.cos(bA) * bR, z: Math.sin(bA) * bR });
    }

    /* ================= 三叶草 / 小石子 ================= */
    var cl = [];
    for (var cc2 = 0; cc2 < 26; cc2++) {
      var px = -32 + R() * 44, pz = -26 + R() * 38;
      if (grassAvoid(px, pz)) continue;
      var cg = A.cloverPatch({ seed: 1100 + cc2, n: 5 + Math.floor(R() * 5) });
      cg.position.set(px, 0, pz); cl.push(cg);
    }
    // 外圈的三叶草（独立随机数）
    var RC = A.rng(6060);
    for (var cc3 = 0; cc3 < 26; cc3++) {
      var cax = Math.cos(RC() * Math.PI * 2) * (11 + RC() * 32);
      var caz = Math.sin(RC() * Math.PI * 2) * (11 + RC() * 32);
      if (!onIsland(cax, caz) || grassAvoid(cax, caz)) continue;
      var cg2 = A.cloverPatch({ seed: 4100 + cc3, n: 5 + Math.floor(RC() * 5) });
      cg2.position.set(cax, 0, caz); cl.push(cg2);
    }
    var clm = new T.Group(); cl.forEach(function (o) { clm.add(o); }); A.mergeByMaterial(clm);
    clm.traverse(function (o) { if (o.isMesh) o.castShadow = false; });
    g.add(clm);
    var ps = A.pebbleScatter({ n: 40, x0: -32, x1: 14, z0: -26, z1: 14, seed: 1200 });
    ps.traverse(function (o) { if (o.isMesh) o.castShadow = false; });
    g.add(ps);
    // 外圈的小石子（贴着岛走，不能撒到海里）
    var RP = A.rng(7070), peb2 = [];
    for (var ppi = 0; ppi < 110; ppi++) {
      var pa = RP() * Math.PI * 2;
      var pr = 9 + RP() * (isleR(pa) - 11);
      if (pr < 7) continue;
      var ppx = Math.cos(pa) * pr, ppz = Math.sin(pa) * pr;
      if (!onIsland(ppx, ppz) || grassAvoid(ppx, ppz)) continue;
      var pg2 = A.pebble(ppx, ppz, .05 + RP() * .09, 7000 + ppi);
      peb2.push(pg2);
    }
    if (peb2.length) g.add(A.merge(peb2, A.matFlat(0xbdb4a4, .95)));

    /* ================= 岸边（围着岛转一圈） ================= */
    // 岸上某个方向、离草边 off 米的位置
    function shorePt(a, off) {
      var R = isleR(a) + off;
      return { x: Math.cos(a) * R, z: Math.sin(a) * R, y: beachY(Math.max(0, off)) };
    }
    var peb = [], R2 = A.rng(61);
    for (var i2 = 0; i2 < 34; i2++) {
      var a2 = R2() * Math.PI * 2, off2 = .2 + R2() * 3.4;
      var sp2 = shorePt(a2, off2);
      var pg = A.pebble(sp2.x, sp2.z, .18 + R2() * .28, 60 + i2);
      pg.translate(0, sp2.y, 0);
      peb.push(pg);
    }
    g.add(A.merge(peb, A.matFlat(0xbdb4a4, .95)));
    // 贝壳 + 浮木
    var shells = [];
    for (var i3 = 0; i3 < 10; i3++) {
      var a3 = R2() * Math.PI * 2, off3 = .1 + R2() * 2.4;
      var sp3 = shorePt(a3, off3);
      var sg = A.shell({ s: .14 + R2() * .1, color: FL[i3 % 5] });
      sg.position.set(sp3.x, sp3.y + .02, sp3.z); sg.rotation.y = R2() * 6.28; shells.push(sg);
    }
    var shellG = new T.Group(); shells.forEach(function (o) { shellG.add(o); }); g.add(shellG);
    for (var i4 = 0; i4 < 5; i4++) {
      var a4 = R2() * Math.PI * 2, off4 = .2 + R2() * 2.0;
      var sp4 = shorePt(a4, off4);
      var dw = A.mergeByMaterial(A.driftwood({ len: 1.2 + R2() * .9, seed: 1300 + i4 }));
      dw.position.set(sp4.x, sp4.y, sp4.z); dw.rotation.y = R2() * 6.28; g.add(dw);
    }
    // 小码头 + 小船 + 长椅：放在岛的西南岸（正对「开阔草坪」那一侧，开场机位能看到海）
    var DOCK_A = 2.25;
    var dkP = shorePt(DOCK_A, .7);
    var dk = A.mergeByMaterial(A.dock({ len: 3.4, w: 1.6 }));
    dk.position.set(dkP.x, dkP.y, dkP.z); dk.rotation.y = Math.PI / 2 - DOCK_A; g.add(dk);
    var btP = shorePt(DOCK_A, WATER_OFF + 1.5);
    var bt = A.mergeByMaterial(A.boat({ len: 2.0, w: .9 }));
    bt.position.set(btP.x, WATER_Y + .06, btP.z); bt.rotation.y = Math.PI / 2 - DOCK_A + .3; g.add(bt);
    var sbP = shorePt(DOCK_A - .22, -1.2);
    var sb = A.mergeByMaterial(A.bench({ len: 2.0 }));
    sb.position.set(sbP.x, 0, sbP.z); sb.rotation.y = Math.PI / 2 - DOCK_A; g.add(sb);

    // 所有接触阴影合成一个网格（省 draw call）
    var shg = new T.Group(); SHADOWS.forEach(function (o) { shg.add(o); });
    A.mergeByMaterial(shg, { allowTransparent: true }); g.add(shg);

    /* ================= 草丛：实例化铺满整个地面 =================
       小镇那片：范围跟着新镇走（x -38~16 / z -32~20）。
       草的密度函数一个数没改 —— 只是岛大了，铺草的地方也大了，
       数量按性能预算给（2800 → 2600，近处一样密）。
       岛边上那一大片：另开一片，用低模（远处的草看不出差别，面数少一半）。 */
    var gf = A.grassField({
      x0: -38, x1: 16, z0: -32, z1: 20,
      count: Q.get('grass') === '0' ? 0 : 2200, seed: 101,
      density: grassDensity, avoid: grassAvoid,
      yOf: function (x, z) { return stageY(x, z); },
      castShadow: false
    });
    // 第二层草：低矮圆头草团，只贴着墙根/栅栏脚/树下/路边（近景用原版造型，一个球都不少）
    var gfc = A.grassField({
      x0: -38, x1: 16, z0: -32, z1: 20,
      count: Q.get('clump') === '0' ? 0 : 520, seed: 202,
      density: grassClumpDensity, avoid: grassAvoid,
      geoFn: A.tuftBallGeo, sMin: .62, sRange: .62,
      yOf: function (x, z) { return stageY(x, z); },
      castShadow: false
    });
    g.add(gfc);
    // 外圈草场：小镇那块归上面那两片，这里只管岛边上
    function outerAvoid(x, z) {
      if (x > -38.6 && x < 16.6 && z > -32.6 && z < 20.6) return true;
      return grassAvoid(x, z);
    }
    var gfo = A.grassField({
      x0: -58, x1: 58, z0: -58, z1: 58,
      count: Q.get('grass') === '0' ? 0 : 1500, seed: 303,
      density: grassDensity, avoid: outerAvoid,
      geoFn: tuftGeoLod,
      yOf: function (x, z) { return stageY(x, z); },
      castShadow: false
    });
    g.add(gfo);
    var gfco = A.grassField({
      x0: -58, x1: 58, z0: -58, z1: 58,
      count: Q.get('clump') === '0' ? 0 : 320, seed: 404,
      density: grassClumpDensity, avoid: outerAvoid,
      geoFn: clumpGeoLod, sMin: .62, sRange: .62,
      yOf: function (x, z) { return stageY(x, z); },
      castShadow: false
    });
    g.add(gfco);
    // 数量表收尾：灌木/花按实际摆放点算，草按实例数算
    STATS.bushes = bushPts.length;
    STATS.flowerClusters = clusters.length;
    STATS.grassTufts = 0;
    STATS.grassClumps = 0;
    [gf, gfo].forEach(function (f2) { f2.traverse(function (o) { if (o.isInstancedMesh) STATS.grassTufts += o.count; }); });
    [gfc, gfco].forEach(function (f2) { f2.traverse(function (o) { if (o.isInstancedMesh) STATS.grassClumps += o.count; }); });
    g.add(gf);
    // 贴地的东西（翻过的土、石板底、接触阴影）不投影：
    // 它们的影子看不出来，但在阴影通道里会再画一遍，白白多一倍面数
    g.traverse(function (o) {
      if (!o.isMesh || o.isInstancedMesh) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      var bb = o.geometry.boundingBox;
      if (bb && (bb.max.y - bb.min.y) < .12 && bb.max.y < 1.2) o.castShadow = false;
    });

    // 整场景按材质合并：几百个网格压成几十个，手机上才跑得动
    A.mergeByMaterial(g);

    return g;
  }

  /* ---------- 灯光（规格：午后） ---------- */
  function buildLights() {
    // 灯光参数允许用网址参数临时改（?sun=1.25&hemi=.45&amb=.3&...），
    // 平时不传就是规格默认值 —— 专门用来搜「投影色相偏移 12–15°」那组数。
    var num = function (k, d) { var v = Q.get(k); return (v === null || v === '') ? d : parseFloat(v); };
    var hex = function (k, d) { var v = Q.get(k); return (v === null || v === '') ? d : parseInt(v.replace('#', ''), 16); };

    // 太阳：#FFF1D6，从左上方斜照，高度角约 45°
    // 规格：太阳 #FFF1D6，左上方斜照，高度角约 45°，强度 = 原来的 1.8 × 1.2
    // 实际用 1.25：规格给的 2.16 配「曝光 1.0」会过曝（草地饱和度 0.56，超出 0.42–0.50）
    var sun = new T.DirectionalLight(A.srgb(hex('suncol', 0xFFE2B0)), num('sun', 1.38));
    // 太阳压低到 ~32°：左前上方。压低后光更金、影子更长更柔。
    // z 正一点是为了让房子正面受光
    sun.position.set(-30, 24, 25);
    // ?noshadow=1 —— 只为了量投影区的色相偏移（差分用），平时不开
    sun.castShadow = Q.get('noshadow') !== '1';
    sun.shadow.mapSize.set(2048, 2048);
    // 太阳矮了影子长，阴影相机要放宽，不然影子会被切掉
    // （岛又大了一圈，范围从 ±48 放宽到 ±72：只是「盖住多大地方」，
    //   太阳的颜色/角度/强度一个数没动。
    //   必须盖到沙滩外面 —— 盖不到的话，岛边的沙滩会吃到阴影贴图边缘的
    //   假阴影，变成一条紫灰色的脏带）
    Object.assign(sun.shadow.camera, { left: -72, right: 72, top: 72, bottom: -72, near: 1, far: 420 });
    sun.shadow.bias = -.0006; sun.shadow.normalBias = .035;
    scene.add(sun); scene.add(sun.target);
    // 半球光：天空淡紫蓝 / 地面暖沙，强度 .50
    // 影子里的颜色 = 半球天空色 + 补光色，所以这两个偏紫，影子就偏淡紫而不是灰黑
    var hemi = new T.HemisphereLight(A.srgb(hex('skycl', 0xBDB4E8)), A.srgb(hex('gndcol', 0xC9A27A)), num('hemi', .46));
    scene.add(hemi);
    // 阴影补光：淡紫，让影子不是灰黑
    var fill = new T.DirectionalLight(A.srgb(hex('fillcol', 0x9086DC)), num('fill', .20));
    fill.position.set(16, 10, -12);
    scene.add(fill);
    // 暖色边缘光：从主光相反的方向来，物体轮廓上镶一道金边（梦幻感的关键）
    var rim = new T.DirectionalLight(A.srgb(hex('rimcol', 0xFFD9A8)), num('rim', .34));
    rim.position.set(30, 13, -26);
    scene.add(rim);
    // 地面反弹光：规格的半球「地面色 #C9A27A」在 three.js 里只照朝下的面，
    // 草地是朝上的面拿不到它 → 影子就只剩蓝天空光，色相偏 30° 以上。
    // 这里用一盏暖色环境光把地面的暖反弹补回来（可调，默认关）。
    // 暖色反弹光 .14：在 1200x800 实测投影色相偏移 +13.0°（规格 12–15° 的正中）
    var amb = new T.AmbientLight(A.srgb(hex('ambcol', 0xC9A27A)), num('amb', .12));
    scene.add(amb);
    LIGHTS = { sun: sun, hemi: hemi, fill: fill, amb: amb, rim: rim };
    return LIGHTS;
  }

  /* ---------- 后处理 ---------- */
  function buildComposer() {
    var gl = renderer.getContext();
    var canHalf = renderer.capabilities.isWebGL2 ||
      (gl.getExtension('OES_texture_half_float') && gl.getExtension('EXT_color_buffer_half_float'));
    var type = canHalf ? T.HalfFloatType : T.UnsignedByteType;
    var rt = new T.WebGLRenderTarget(2, 2, {
      minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, type: type,
      depthBuffer: true, stencilBuffer: true
    });
    composer = new T.EffectComposer(renderer, rt);
    composer.addPass(new T.RenderPass(scene, cam));
    // 柔和环境光遮蔽：东西的底部会陷进草里（?ssao=0 可关，?ao=0~1 调强度）
    // 标定说明（r128 SSAOPass）：
    //   kernelRadius 是「视空间世界单位」——半径 14 时采样能跨 14 米，
    //   房子才 5 米宽，遮蔽全糊成一片整体压暗。要的是接触暗部，半径得压到 1~2 米。
    //   min/maxDistance 是「深度差」（正交深度 0~1，相机 near=0.5 far=1200，
    //   所以 1 米深度差 = 1/1199.5 ≈ 8.34e-4）。原来 maxDistance=0.06 等于
    //   允许 72 米深的遮挡体参与，等于没有阈值。
    // 手机默认关 AO（手机上 AO 是最贵的一块），桌面高画质默认开；?ssao=0/1 可强制
    var ssaoOn = Q.get('ssao');
    if (ssaoOn === null || ssaoOn === '') ssaoOn = isMobileDevice() ? '0' : '1';
    if (ssaoOn !== '0' && T.SSAOPass) {
      ssaoPass = new T.SSAOPass(scene, cam, 2, 2);
      ssaoPass.kernelRadius = 1.7;
      ssaoPass.minDistance = 0.0004;
      ssaoPass.maxDistance = 0.009;
      // r128 没有 AO 强度旋钮（beauty * AO 是硬乘），改着色器输出折算强度
      var aoK = parseFloat(Q.get('ao'));
      if (isNaN(aoK)) aoK = 0.75;
      aoK = clamp(aoK, 0, 1);
      var src = ssaoPass.ssaoMaterial.fragmentShader;
      if (src.indexOf('1.0 - occlusion') >= 0) {
        // 必须固定成浮点字面量：GLSL ES 不做 int→float 隐式转换，"* 0" 会编译失败
        ssaoPass.ssaoMaterial.fragmentShader = src.replace('1.0 - occlusion', '1.0 - occlusion * ' + aoK.toFixed(3));
        ssaoPass.ssaoMaterial.needsUpdate = true;
      }
      // 采样数：r128 默认 32 次/像素，是手机上 AO 开销的大头。
      // 降采样数 + 后面有一道 blur，柔和度基本不受影响。
      // ?aosamples=8（默认）/ 32（要高质量时）
      var aos = parseInt(Q.get('aosamples') || '8', 10);
      if (isNaN(aos)) aos = 8;
      aos = clamp(aos, 4, 32);
      if (aos !== ssaoPass.kernel.length) {
        ssaoPass.kernel.length = aos;                       // 只用前 aos 个采样向量
        ssaoPass.ssaoMaterial.defines.KERNEL_SIZE = aos;
        ssaoPass.ssaoMaterial.needsUpdate = true;
      }
      // 采样数补偿：着色器里 occlusion 是按 KERNEL_SIZE 归一化的，
      // 采样数少 → 命中次数少 → 遮蔽变淡。按 32/aos 折回强度，画面才跟 32 采样一致。
      var comp = Math.min(4, 32 / aos);
      var aoK2 = clamp(aoK * comp, 0, 1);
      var src2 = ssaoPass.ssaoMaterial.fragmentShader;
      if (src2.indexOf('1.0 - occlusion * ') >= 0) {
        ssaoPass.ssaoMaterial.fragmentShader = src2.replace(
          /1\.0 - occlusion \* [0-9.]+/, '1.0 - occlusion * ' + aoK2.toFixed(3));
        ssaoPass.ssaoMaterial.needsUpdate = true;
      }
      composer.addPass(ssaoPass);
    }
    // 泛光：柔和轻量。阈值 0.62 让天空亮部和窗户发光晕一点，强度只有 .11 别抢戏
    bloomPass = new T.UnrealBloomPass(new T.Vector2(256, 256), .10, .38, .72);
    composer.addPass(bloomPass);
    outPass = new T.ShaderPass({
      uniforms: { tDiffuse: { value: null }, exposure: { value: 1 }, sat: { value: 1.15 }, vig: { value: .15 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'uniform sampler2D tDiffuse; uniform float exposure; uniform float sat; uniform float vig; varying vec2 vUv;',
        // Khronos PBR Neutral 色调映射（three.js r128 没有 NeutralToneMapping，这里自己实现一份）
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
        '  vec2 q = vUv - 0.5;',
        '  float v = 1.0 - dot(q,q) * vig * 1.9;',
        '  c *= clamp(v, 0.0, 1.0);',
        '  gl_FragColor = vec4(toSRGB(c), 1.0);',
        '}'
      ].join('\n')
    });
    composer.addPass(outPass);
    // 移轴微缩：画面上下边缘轻微虚化，中间一条实 —— 俯视全景时才有微缩感
    // 人眼高度近景会自动关掉（见 updateCam）
    tiltPass = new T.ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        resolution: { value: new T.Vector2(1, 1) },
        focus: { value: .52 },
        amount: { value: 0 },
        radius: { value: 1.4 }
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'uniform sampler2D tDiffuse; uniform vec2 resolution;',
        'uniform float focus; uniform float amount; uniform float radius; varying vec2 vUv;',
        'void main(){',
        '  vec4 c = texture2D(tDiffuse, vUv);',
        '  float d = abs(vUv.y - focus);',
        '  float k = smoothstep(0.20, 0.50, d) * amount;',
        '  if (k > 0.002) {',
        '    vec2 px = vec2(1.0/resolution.x, 1.0/resolution.y) * radius;',
        '    vec4 sum = c; float wsum = 1.0;',
        '    // 椭圆环形抽样（竖向半径大、横向小 = 移轴方向感），',
        '    // 不要用单方向稀疏采样：会拉出竖条纹，画面看着像糊坏了',
        '    for (int i = 0; i < 8; i++) {',
        '      float a = float(i) * 0.78539816;',
        '      vec2 o = vec2(cos(a) * 0.55, sin(a)) * px * 2.2;',
        '      sum += texture2D(tDiffuse, vUv + o) * 0.9;',
        '      wsum += 0.9;',
        '    }',
        '    c = mix(c, sum / wsum, k);',
        '  }',
        '  gl_FragColor = c;',
        '}'
      ].join('\n')
    });
    composer.addPass(tiltPass);
  }

  /* ---------- 相机：缩放带俯仰 ---------- */
  // 缩放（d）同时决定俯仰（ph）：越近越放平（最近≈人眼高度 1.6m），
  // 越远越抬高（最远俯瞰整座岛）。这条曲线是这轮的核心。
  var ZOOM_NEAR = 17, ZOOM_FAR = 175;
  // 人眼高度：34m 以内俯角 = 0（相机就站在 1.6m 的高度上）；
  // 拉远才把俯角抬起来看全景 ——「缩放带俯仰」的逻辑不变，只是量程跟着大岛变大了
  var PH_NEAR = 0, PH_FAR = .80;
  var D_EYE = 34;      // 34m 以内都是站着的高度
  var EYE = 1.6;       // 人眼高度（相机和目标点的 y）
  // ZOOM_NEAR=17 是「能看整栋房子」的极限：房子（含屋檐）最宽约 7.5m，
  // 竖屏水平视角 38.4°，17m 外整栋入画还留余量，再近就被切。
  // 平移范围：跟着整岛走（岛最大半径 35m，再留一点余量，
  // 这样能站到沙滩上往海里看，而不是被老的小方框卡在镇子里）
  var ISLE = { x0: -64, x1: 64, z0: -64, z1: 64 };
  // 越界不硬弹：还能再拉出去一点（有阻尼，像 iOS 那样「拉得动、但拉不远」），
  // 而且不会自动弹回去 —— 之前一弹回去，用户就以为被「拉住」了
  function softLimit(v, lo, hi) {
    if (v < lo) return lo - (lo - v) * .25;
    if (v > hi) return hi + (v - hi) * .25;
    return v;
  }
  var CAM = { t: [-1.0, EYE, -1.5], d: 28, th: .18, ph: 0, autoPitch: false, dodge: 0 };
  /* —— 开场机位：站在主街上的人眼视角 ——
     相机高 1.6m，站在主街中间，正对北排第一栋（红顶房）：
     房子大约占屏宽 1/3，街道往远处延伸，远处能看到树和一点海。
     距离按屏幕比例反算 —— 竖屏要站远一点（不然房子塞满屏），横屏可以站近点。 */
  function streetShot(dHouse) {
    var H = HOUSES[1], P = PATHS[0];   // 北排第二栋（黄墙蓝顶那栋）—— 前面没有别的房子挡着
    var ux = P.x2 - P.x1, uz = P.z2 - P.z1, ul = Math.hypot(ux, uz); ux /= ul; uz /= ul;
    var t = (H.x - P.x1) * ux + (H.z - P.z1) * uz;
    var fx = P.x1 + ux * t, fz = P.z1 + uz * t;      // 房子在街上的「脚下点」
    var off = Math.hypot(H.x - fx, H.z - fz);        // 房子离街心多远
    var L = Math.sqrt(Math.max(1, dHouse * dHouse - off * off));
    var cx = fx + ux * L, cz = fz + uz * L;          // 相机站在街心
    CAM.t = [H.x, EYE, H.z];
    CAM.d = dHouse;
    CAM.th = Math.atan2(cx - H.x, cz - H.z);
    CAM.ph = 0; CAM.autoPitch = false;
    CAM.dodge = 0; dodgeWant = 0;
    updateCam();
  }
  function openShot() {
    var aspect = cam ? cam.aspect : 1.5;
    var halfH = Math.atan(Math.tan((cam ? cam.fov : 46) * Math.PI / 360) * aspect);
    streetShot(7.6 / (0.33 * 2 * Math.tan(halfH)));   // 房子 ≈ 屏宽的 1/3
  }
  function zoomOf(d) { return clamp((d - ZOOM_NEAR) / (ZOOM_FAR - ZOOM_NEAR), 0, 1); }
  function pitchOf(d) {
    // z^0.45：靠近时俯角变化快（一下子压到人眼高度），远端变化慢
    var z = clamp((d - D_EYE) / (ZOOM_FAR - D_EYE), 0, 1);
    return PH_NEAR + (PH_FAR - PH_NEAR) * Math.pow(z, .45);
  }
  // 竖屏放宽视角：竖屏横向只有 22° 的话什么都装不下
  function fovFor(aspect) {
    if (aspect >= 1) return 46;
    return clamp(46 / Math.max(.60, aspect), 46, 74);
  }
  function updateCam() {
    if (CAM.autoPitch) CAM.ph = pitchOf(CAM.d);
    var cp = Math.cos(CAM.ph), sp = Math.sin(CAM.ph);
    // dodge 只是把相机挪开一点，不改用户的旋转角（拖动时手不会跟错）
    var th = CAM.th + (CAM.dodge || 0);
    cam.position.set(
      CAM.t[0] + Math.sin(th) * cp * CAM.d,
      CAM.t[1] + sp * CAM.d,
      CAM.t[2] + Math.cos(th) * cp * CAM.d);
    cam.lookAt(CAM.t[0], CAM.t[1], CAM.t[2]);
    // 移轴只在俯视全景时开：相机越平（人眼高度）越关掉
    if (tiltPass) {
      var q = Q.get('tilt');
      if (q === '0' || CAM.noTilt) tiltPass.uniforms.amount.value = 0;
      else if (q === '1') tiltPass.uniforms.amount.value = .20;
      else tiltPass.uniforms.amount.value = CAM.ph > .22 ? .20 * clamp((CAM.ph - .22) / .12, 0, 1) : 0;
    }
  }

  /* ---------- 挡脸自动避开 ----------
     镜头和目标之间被路灯 / 栅栏角柱 / 稻草人挡住时：
     先换几个方位角找一个没被挡的站位；都挡不住就把挡脸的那几个半透明。
     用「点-线段距离」这种纯几何判断，不用射线扫 —— 每一帧都算也不卡。 */
  var THIN = [];        // 能单独半透明的挡脸物（不参与整场景合并）
  var BLOCKERS = [];    // 挡脸物的世界坐标 + 半径
  function addBlocker(x, z, r) { BLOCKERS.push({ x: x, z: z, r: r, obj: null }); }
  function addThin(obj, x, z, r, fadeable) {
    obj.position.set(x, 0, z);
    if (fadeable) {
      obj.traverse(function (o) {
        if (!o.material) return;
        o.material = o.material.clone();   // 每个挡脸物一份独立材质，才能单独淡
        THIN.push(o);
      });
    }
    BLOCKERS.push({ x: x, z: z, r: r, obj: fadeable ? obj : null });
    return obj;
  }
  // 画面水平半视角（竖屏 38.4°/2，横屏 64.7°/2）
  function halfFovH() {
    var aspect = cam ? cam.aspect : 1.5;
    var v = cam ? cam.fov : 46;
    return Math.atan(Math.tan(v * Math.PI / 360) * aspect);
  }
  // 镜头前 NEAR_ZONE 米内、而且有一部分进了画面的挡脸物
  var NEAR_ZONE = 6.0;
  function blockersInView(px, pz, tx, tz) {
    var half = halfFovH(), fx = tx - px, fz = tz - pz;
    var fl = Math.hypot(fx, fz);
    var out = [];
    if (!fl) return out;
    for (var i = 0; i < BLOCKERS.length; i++) {
      var b = BLOCKERS[i];
      var dx = b.x - px, dz = b.z - pz, dist = Math.hypot(dx, dz);
      if (dist > NEAR_ZONE || dist < .05) continue;
      var ang = Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / (dist * fl))));
      var angR = Math.atan2(b.r, dist);          // 物体的角半径
      // 只有「正好挡在画面中间」或者「本身很大」才值得挪相机。
      // 画面最边上的一根栅栏柱、十几米外的一根路灯，不值得把镜头挪偏 19°
      //（原来那样一挪，开场那套「房子占屏宽 1/3」的构图就废了）
      var inCenter = ang < half * .6 && angR > .02;
      var bigOne = ang < half * .92 && angR > .07;
      if (inCenter || bigOne) out.push(b);
    }
    return out;
  }
  function clearFades() {
    for (var i = 0; i < THIN.length; i++) {
      var m = THIN[i].material;
      if (m.opacity !== 1) { m.opacity = 1; m.transparent = false; m.depthWrite = true; m.needsUpdate = true; }
    }
  }
  function fadeObj(obj) {
    obj.traverse(function (o) {
      if (!o.material) return;
      o.material.opacity = .22; o.material.transparent = true; o.material.depthWrite = false;
      o.material.needsUpdate = true;
    });
  }
  var DODGE_CAND = [0, .10, -.10, .21, -.21, .33, -.33, .46, -.46];
  var dodgeWant = 0;     // 想要挪开多少（updateDodge 算），挪的过程要平滑
  function updateDodge() {
    if (!scene || !BLOCKERS.length) return;
    // 只有「人眼高度」才需要躲挡脸物：镜头一旦抬起来（俯视/全景），
    // 挡脸物离镜头几十米、根本不在画面中间，躲它只会把方位硬拧掉半圈
    if (CAM.ph > .15) { dodgeWant = 0; clearFades(); return; }
    var cp = Math.cos(CAM.ph), sp = Math.sin(CAM.ph);
    var bestList = null, bestTh = CAM.th, bestCount = 1e9;
    for (var i = 0; i < DODGE_CAND.length; i++) {
      var th = CAM.th + DODGE_CAND[i];
      var px = CAM.t[0] + Math.sin(th) * cp * CAM.d;
      var pz = CAM.t[2] + Math.cos(th) * cp * CAM.d;
      var list = blockersInView(px, pz, CAM.t[0], CAM.t[2]);
      if (!list.length) { dodgeWant = DODGE_CAND[i]; clearFades(); return; }
      if (list.length < bestCount) { bestCount = list.length; bestTh = th; bestList = list; }
    }
    // 每个方位角都有挡脸的：站到最不挡的那边，并把能淡的那几个淡掉
    dodgeWant = bestTh - CAM.th;
    clearFades();
    if (bestList) for (var j = 0; j < bestList.length; j++) if (bestList[j].obj) fadeObj(bestList[j].obj);
  }
  // 挪动要一帧一帧地过去：一步跳 26°，在手机上看着就是「抖」
  function smoothDodge(dt) {
    var dd = dodgeWant - CAM.dodge;
    if (Math.abs(dd) < .0006) { CAM.dodge = dodgeWant; return false; }
    CAM.dodge += dd * Math.min(1, dt * 7);
    return true;
  }

  function resize() {
    var w = renderer.domElement.clientWidth || window.innerWidth;
    var h = renderer.domElement.clientHeight || window.innerHeight;
    VW = w; VH = h;
    renderer.setSize(w, h, false);
    if (cam) { cam.aspect = w / h; cam.fov = fovFor(w / h); cam.updateProjectionMatrix(); }
    if (composer) composer.setSize(w, h);
  }

  function start(canvas) {
    renderer = new T.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.toneMapping = T.NoToneMapping;      // 色调映射放在末端 ShaderPass 里做
    renderer.outputEncoding = T.LinearEncoding;
    renderer.setClearColor(0x9fc6e8, 1);

    scene = new T.Scene();
    // 空气透视：远处的东西淡掉、偏蓝紫。雾色 = 地平线色，所以远树远海会往紫里走
    // 雾只吃掉很远的地方：海面在 z < -18.6，雾若在 105 就收，海会整片消失
    // 空气透视只吃远处：40m 以外才开始褪色，近景中景必须清楚鲜亮
    // 空气透视：远处的东西淡掉、偏蓝紫。雾色 = 地平线色，所以远树远海会往紫里走
    // 雾只吃掉很远的地方（岛大了 2.6 倍，雾的起点也跟着往后挪）
    // 远端放宽到 480m：岛大了 2.6 倍以后，最远机位站在 175m 外看整座岛，
    // 雾若在 340 就收，整座岛会被洗成灰紫色；海面铺到 438m，远端仍然会褪色
    FOG = new T.Fog(A.srgb(A.PAL.haze), 45, 480);
    scene.fog = FOG;

    cam = new T.PerspectiveCamera(46, 1, .5, 4000);
    buildSky();
    buildClouds();
    buildPollen();
    buildIsland();
    buildBeach();
    buildSea();
    buildLights();
    place();
    buildComposer();
    updateCam();
    updateDodge();
    updateCam();
    resize();
    openShot();          // 开场就是站在主街上的人眼视角（手机、电脑都一样）
    window.addEventListener('resize', resize);

    window.__bench = { scene: scene, cam: cam, renderer: renderer, composer: composer };
    clock = new T.Clock();
    setupGestures();
    var lastT = performance.now();
    var lastDodge = 0;
    function loop() {
      requestAnimationFrame(loop);
      var now = performance.now();
      var dt = Math.min(.05, (now - lastT) / 1000);
      lastT = now;
      updateInertia(dt);
      // 挡脸检测：每 240ms 一次，纯几何计算（几十个数），不卡
      if (now - lastDodge > 240) { lastDodge = now; updateDodge(); }
      // 挪动位置平滑过渡（一下跳过去会看成抖动）
      if (smoothDodge(dt)) updateCam();
      updatePollen(clock.getElapsedTime());
      composer.render();
      frameNo++;
    }
    loop();
    ready = true;
  }

  /* ---------- 手势：一指旋转（360° + 惯性）、双指缩放/平移 ----------
     手机上「滑动有问题」的三条根因，这里逐条改掉：
     1) 事件挂在 window 上：手指滑出画布，手势也不断。
        （原来挂在 canvas 上，手指一滑到边上 pointerleave 就把手势判成结束，
          用户感觉是「滑到一半卡住了」）
     2) 单指上下不再改缩放：竖着一划画面就拉飞，是最招骂的一条。
        竖滑改成平移；缩放只留给双指捏合（桌面还有滚轮）。
     3) 手指抬起一定清干净：pointerup / pointercancel / 切后台 / 窗口失焦，
        都把残留的点清掉，不然下一次触摸会被当成「双指」而卡住。 */
  var GEST = { pts: {}, velTh: 0, velD: 0, velPx: 0, velPy: 0, last: null, pinch0: 0, mid0: null, button: 0 };
  function gList() { var a = []; for (var k in GEST.pts) a.push(GEST.pts[k]); return a; }
  function gDist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function gMid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  function gestureCount() { var n = 0; for (var k in GEST.pts) n++; return n; }

  // 平移：按相机朝向走。越界有阻尼，但不会自动弹回去
  function panStep(dxPx, dyPx) {
    var fwX = -Math.sin(CAM.th), fwZ = -Math.cos(CAM.th);   // 相机前方
    var rtX = Math.cos(CAM.th), rtZ = -Math.sin(CAM.th);    // 相机右方
    var k = CAM.d * .0016;
    var nx = CAM.t[0] - (dxPx * rtX + dyPx * fwX) * k;
    var nz = CAM.t[2] - (dxPx * rtZ + dyPx * fwZ) * k;
    CAM.t[0] = softLimit(nx, ISLE.x0, ISLE.x1);
    CAM.t[2] = softLimit(nz, ISLE.z0, ISLE.z1);
  }

  function setupGestures() {
    var el = renderer.domElement;
    el.style.touchAction = 'none';
    // 页面本身别滚、别橡皮筋：iOS 上页面一弹，整个画面就跟着晃
    document.documentElement.style.overscrollBehavior = 'none';

    function onDown(e) {
      try { el.setPointerCapture(e.pointerId); } catch (err) { }
      GEST.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      GEST.velTh = 0; GEST.velD = 0; GEST.velPx = 0; GEST.velPy = 0;
      GEST.button = e.button || 0;
      var a = gList();
      if (a.length === 1) GEST.last = a[0];
      else if (a.length === 2) {
        GEST.pinch0 = gDist(a[0], a[1]);
        GEST.mid0 = gMid(a[0], a[1]);
      }
    }

    function onMove(e) {
      if (!GEST.pts[e.pointerId]) return;
      GEST.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var a = gList();
      if (a.length === 1 && GEST.last) {
        var dx = e.clientX - GEST.last.x, dy = e.clientY - GEST.last.y;
        if (GEST.button === 2) {
          panStep(dx, dy);                     // 右键：只平移
        } else {
          // 单指左右：方位角自由旋转（不限 ±30°，能转一整圈）
          CAM.th -= dx * .006;
          // 转速封顶：原来不封顶，一次快滑松手后还能自己再转 105°，
          // 用户看着就是「手都松了画面还在转，停不下来」
          GEST.velTh = clamp(-dx * .006 * 60, -2.6, 2.6);
          // 单指上下：平移（不再改缩放）。
          // 左右只转、上下只移 —— 混在一起的话，转着转着画面就飘走了
          panStep(0, dy);
          GEST.velPy = clamp(dy * 60, -600, 600);
        }
        GEST.last = { x: e.clientX, y: e.clientY };
        updateCam();
      } else if (a.length === 2 && GEST.pinch0 > 0) {
        var dd = gDist(a[0], a[1]);
        var prev = CAM.d;
        // 双指捏合：缩放
        CAM.d = clamp(CAM.d * (GEST.pinch0 / Math.max(24, dd)), ZOOM_NEAR, ZOOM_FAR);
        CAM.autoPitch = true;
        // 捏合速度：松手后继续一点（和拖动同向，符号别搞反，
        // 不然松手会往回弹）。封个顶，免得一捏甩飞
        GEST.velD = clamp((CAM.d - prev) * 60, -12, 12);
        // 双指中点平移
        var m = gMid(a[0], a[1]);
        panStep(m.x - GEST.mid0.x, m.y - GEST.mid0.y);
        GEST.mid0 = m;                         // 每帧重设，否则平移会越拖越快
        updateCam();
      }
    }

    function onUp(e) {
      if (e && e.pointerId != null) delete GEST.pts[e.pointerId];
      else GEST.pts = {};
      var a = gList();
      GEST.last = a.length === 1 ? a[0] : null;
      GEST.pinch0 = a.length === 2 ? GEST.pinch0 : 0;
      if (!a.length) GEST.mid0 = null;
    }
    // 切后台 / 窗口失焦：手指状态要清干净，否则回来一碰就「卡住」
    function resetAll() {
      GEST.pts = {}; GEST.last = null; GEST.pinch0 = 0; GEST.mid0 = null;
      GEST.velTh = 0; GEST.velD = 0; GEST.velPx = 0; GEST.velPy = 0;
    }

    el.addEventListener('pointerdown', onDown, { passive: false });
    // 挂在 window 上：手指滑出画布手势也不断
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    // 右键拖动不要弹系统菜单
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    // 桌面：滚轮缩放
    el.addEventListener('wheel', function (e) {
      e.preventDefault();
      var k = e.deltaMode === 1 ? 18 : 1;
      CAM.d = clamp(CAM.d * (1 + e.deltaY * k * .0012), ZOOM_NEAR, ZOOM_FAR);
      CAM.autoPitch = true;
      GEST.velD = 0;
      updateCam();
    }, { passive: false });
    // iOS 旧版本还会自己滚页面，掐掉
    window.addEventListener('touchmove', function (e) {
      if (e.target === el) e.preventDefault();
    }, { passive: false });
    window.addEventListener('blur', resetAll);
    document.addEventListener('visibilitychange', function () { if (document.hidden) resetAll(); });
  }

  // 惯性：松手后继续转 / 继续平移，转速带阻尼衰减
  function updateInertia(dt) {
    if (gestureCount() > 0) {
      GEST.velTh *= .85; GEST.velD *= .85; GEST.velPx *= .85; GEST.velPy *= .85;
      return;
    }
    if (Math.abs(GEST.velTh) > .0004) {
      CAM.th += GEST.velTh * dt;
      GEST.velTh *= Math.pow(.93, dt * 60);
    } else GEST.velTh = 0;
    if (Math.abs(GEST.velD) > .05) {
      CAM.d = clamp(CAM.d + GEST.velD * dt, ZOOM_NEAR, ZOOM_FAR);
      CAM.autoPitch = true;
      GEST.velD *= Math.pow(.90, dt * 60);
      updateCam();
    } else GEST.velD = 0;
    if (Math.abs(GEST.velPx) > .5 || Math.abs(GEST.velPy) > .5) {
      panStep(GEST.velPx * dt, GEST.velPy * dt);
      GEST.velPx *= Math.pow(.90, dt * 60);
      GEST.velPy *= Math.pow(.90, dt * 60);
      updateCam();
    } else { GEST.velPx = 0; GEST.velPy = 0; }
  }

  /* ---------- 自测：底面倾角 / 离地缝 ---------- */
  // 最小二乘拟合平面 y = a·x + b·z + c
  function fitPlane(pts) {
    var n = pts.length, Sx = 0, Sz = 0, Sy = 0, Sxx = 0, Szz = 0, Sxz = 0, Sxy = 0, Szy = 0;
    for (var i = 0; i < n; i++) {
      var p = pts[i];
      Sx += p[0]; Sz += p[1]; Sy += p[2];
      Sxx += p[0] * p[0]; Szz += p[1] * p[1]; Sxz += p[0] * p[1];
      Sxy += p[0] * p[2]; Szy += p[1] * p[2];
    }
    var M = [[Sxx, Sxz, Sx], [Sxz, Szz, Sz], [Sx, Sz, n]], V = [Sxy, Szy, Sy];
    for (var c = 0; c < 3; c++) {
      var piv = c;
      for (var r2 = c + 1; r2 < 3; r2++) if (Math.abs(M[r2][c]) > Math.abs(M[piv][c])) piv = r2;
      var tm = M[c]; M[c] = M[piv]; M[piv] = tm;
      var tv = V[c]; V[c] = V[piv]; V[piv] = tv;
      if (Math.abs(M[c][c]) < 1e-9) return null;
      for (var r3 = 0; r3 < 3; r3++) {
        if (r3 === c) continue;
        var f = M[r3][c] / M[c][c];
        for (var k2 = c; k2 < 3; k2++) M[r3][k2] -= f * M[c][k2];
        V[r3] -= f * V[c];
      }
    }
    var a = V[0] / M[0][0], b = V[1] / M[1][1], c0 = V[2] / M[2][2];
    var gap = 0;
    for (var j = 0; j < n; j++) {
      var q = pts[j], d = Math.abs(q[2] - (a * q[0] + b * q[1] + c0));
      if (d > gap) gap = d;
    }
    return { a: a, b: b, c: c0, tiltDeg: Math.atan(Math.sqrt(a * a + b * b)) * 180 / Math.PI, gap: gap };
  }

  function probe() {
    var out = [];
    PROPS.forEach(function (p) {
      var cs = Math.cos(p.rot), sn = Math.sin(p.rot);
      var hw = p.w / 2, hd = p.d / 2, pts = [];
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (k) {
        var lx = k[0] * hw, lz = k[1] * hd;
        var wx = p.x + lx * cs - lz * sn, wz = p.z + lx * sn + lz * cs;
        pts.push([wx, wz, stageY(wx, wz)]);
      });
      var fit = fitPlane(pts);
      var ys = pts.map(function (q) { return q[2]; });
      out.push({
        name: p.name,
        corners: pts.map(function (q) { return [round3(q[0]), round3(q[1]), round3(q[2])]; }),
        groundY: round3(stageY(p.x, p.z)),
        baseY: p.base,
        maxCornerDiff: round3(Math.max.apply(null, ys) - Math.min.apply(null, ys)),
        tiltDeg: fit ? round3(fit.tiltDeg) : null,
        fitGap: fit ? round3(fit.gap) : null,
        plane: fit ? { a: round3(fit.a), b: round3(fit.b), c: round3(fit.c) } : null
      });
    });
    return out;
  }
  function round3(v) { return Math.round(v * 1000) / 1000; }

  return {
    start: start,
    probe: probe,
    frames: function () { return frameNo; },
    ready: function () { return ready; },
    cam: function () {
      return { pos: [cam.position.x, cam.position.y, cam.position.z], tgt: CAM.t.slice(), dist: CAM.d, theta: CAM.th, phi: CAM.ph };
    },
    look: function (t, d, th, ph) {
      if (t) CAM.t = [t[0], t[1], t[2]];
      if (d) CAM.d = d;
      if (th != null) CAM.th = th;
      if (ph != null) { CAM.ph = ph; CAM.autoPitch = false; }
      CAM.dodge = 0; dodgeWant = 0;
      updateCam();
    },
    // 缩放（带俯仰）：d 变化时俯角自动跟着走
    zoomTo: function (d) {
      CAM.d = clamp(d, ZOOM_NEAR, ZOOM_FAR);
      CAM.autoPitch = true;
      CAM.dodge = 0; dodgeWant = 0;
      updateCam();
    },
    // 三个定妆机位：开场 / 最近 / 最远
    setShot: function (which) {
      CAM.noTilt = false;
      // 平面图关雾：站在 140m 高处看，雾会把整座岛洗成灰紫色
      scene.fog = (which === 'plan') ? null : FOG;
      if (which === 'open') { openShot(); return; }
      // 「最近」：同一栋红顶房，相机退到街心，最近的能看整栋房子的距离
      else if (which === 'near') { streetShot(ZOOM_NEAR); return; }
      // 「最远」：整座岛 + 四周的海
      else if (which === 'far') { CAM.t = [0, EYE, 0]; CAM.d = ZOOM_FAR; CAM.th = .18; CAM.autoPitch = true; }
      // 「俯视平面图」：给分区示意图用
      else if (which === 'plan') { CAM.t = [0, EYE, 0]; CAM.d = 140; CAM.th = 0; CAM.ph = Math.PI / 2 - .002; CAM.autoPitch = false; CAM.noTilt = true; }
      CAM.dodge = 0; dodgeWant = 0;
      updateCam();
    },
    zoom: function () {
      return {
        d: CAM.d, z: zoomOf(CAM.d), ph: CAM.ph, th: CAM.th, dodge: CAM.dodge || 0,
        camY: cam ? cam.position.y : 0, tgt: CAM.t.slice(),
        cam: cam ? [cam.position.x, cam.position.y, cam.position.z] : null,
        fov: cam ? cam.fov : 0, tilt: tiltPass ? tiltPass.uniforms.amount.value : 0
      };
    },
    // 挡脸物清单（调试用）：看是谁挡了镜头
    blockers: function () {
      var cam = null, out = [];
      for (var i = 0; i < BLOCKERS.length; i++) {
        var b = BLOCKERS[i];
        out.push({ x: Math.round(b.x * 100) / 100, z: Math.round(b.z * 100) / 100, r: b.r });
      }
      return out;
    },
    // 数量表：交付时逐条核对用户给的「数量与规模」
    stats: function () {
      var s = {};
      for (var k2 in A.COUNT) s[k2] = A.COUNT[k2];
      // 场景自己数的优先（A.COUNT 里有些项是 null，别把邮箱数吃掉了）
      for (var k in STATS) if (s[k] === undefined || s[k] === null) s[k] = STATS[k];
      return s;
    },
    // 四个区的世界坐标和半径（分区示意图脚本直接读这份，不猜）
    zones: function () { return ZONES; },
    // 示意图要用的全部真实坐标：房子 / 农田 / 果树 / 码头 / 风车
    layout: function () {
      return {
        zones: ZONES,
        houses: HOUSES.map(function (h) { return { x: h.x, z: h.z, rot: h.rot, roof: h.roof }; }),
        farms: FARMS.map(function (f) { return { x: f.x, z: f.z, w: f.w, d: f.d }; }),
        fruit: FRUIT.map(function (f) { return { x: f.x, z: f.z }; }),
        windmill: { x: WINDMILL.x, z: WINDMILL.z },
        // 码头：跟 buildBeach 里同一个角度（2.25 rad，西南岸）
        dock: (function () { var R = isleR(2.25) + .7; return { x: Math.cos(2.25) * R, z: Math.sin(2.25) * R }; })()
      };
    },
    // 画面里量到的颜色种类（截图脚本用来核对「300 种以上」）
    setQuality: function () { },
    // 灯光句柄：量投影色相偏移时用来临时开关投影
    lights: function () { return LIGHTS; }
  };
})();
if (typeof window !== 'undefined') window.IslandV2 = IslandV2;
