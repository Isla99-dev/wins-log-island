/*
 * 新岛 v3 —— 区域世界（第 1 步：区域框架 + 小镇搬进去 + 一块空的相邻区）
 *
 * 和 v2 的区别：
 *  - 岛变成了「大陆」：一整块连续的陆地，区域之间是草地和土路，没有海、没有桥。
 *  - 内容按区域拆开：js/world/regions.js 是配置表，js/world/content/*.js 是各区内容。
 *  - 只渲染看得见的：当前区全细节，相邻区中配，再远的卸掉；加载分帧做，不卡。
 *  - 每个区域/地点有固定编号(id)和落脚点(anchor)：js/world/anchors.js。
 *
 * 画风还是样品台那一套：js/scene/art-spec.js 一个数都没改。
 * 手势和镜头操作这一轮没动（留给后面专门处理）。
 *
 * 全局：window.IslandV3
 */
var IslandV3 = (function () {
  'use strict';
  var T = THREE;
  var A = window.ArtSpec;

  var renderer, scene, cam, composer, bloomPass, outPass, ssaoPass, tiltPass, FOG;
  // 不参与环境光遮蔽（SSAO）的物体：立牌（小猫）。SSAO 的深度 / 法线预渲染不认 alphaTest，
  // 会把整张透明长方形都当成实体 → 猫周围出现一个淡淡的方框 + 两边竖条纹。
  // 把它们在预渲染那一步藏起来；主画面里照常画（注册：IslandV3.aoSkip(物体)）。
  var aoSkipList = [];
  var GEST_API = null;   // 室外的手势参数表（M5：进屋时室内接管手势，出屋再要回来）
  var Q = new URLSearchParams(location.search);
  var DBG = Q.get('t') === '1';        // ?t=1 打开构建耗时日志（平时全关）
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
  /* 世界的陆地边界（大陆）：正西是码头方向，海在那儿；
     其它方向一直伸到雾外，看不见边。 */
  function landR(a) {
    var west = Math.cos(a + Math.PI);        // 正西 = 1
    var t = sstep(-.45, .85, west);
    return lerp(320, 155, t);
  }
  function edgeR(x, z) { return landR(Math.atan2(z, x)); }        // 该方向上的陆地边界
  function onIsland(x, z) { return Math.hypot(x, z) <= edgeR(x, z); }
  function offEdge(x, z) { return Math.hypot(x, z) - edgeR(x, z); } // 离草边的距离（负 = 在陆地上）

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
  /* ---------- 陆地（大陆）：一整块连续的地面 ----------
     小镇那块（半径 41~58m）的采样密度和第 4 步一模一样（还是 56 圈），
     外面再往外铺 68 圈到世界的边界 —— 区域之间没有缝，
     因为整块地面就是一张网格、一个高度函数、一种草色，接缝天然连续。 */
  var LAND_IN = 56, LAND_OUT = 68;
  function buildLand() {
    var geo = buildPolar(LAND_IN + LAND_OUT, ISLE_SEG, function (ri, si) {
      var a = si / ISLE_SEG * Math.PI * 2;
      var R;
      if (ri <= LAND_IN) {
        R = isleR(a) * (ri / LAND_IN);                    // 小镇那块：一个数都没变
      } else {
        var u = (ri - LAND_IN) / LAND_OUT;
        var inner = isleR(a), outer = landR(a);
        R = inner + (outer - inner) * u;
      }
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
      var R = landR(a) + off;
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
      var R0 = landR(a);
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

  /* 区域配置在 js/world/regions.js，各区内容在 js/world/content/*.js。
     下面这几个数组是「全世界合起来」的：草密度要避开所有区的路和房子，
     农田要下沉地面，所以由区域管理器在建区之后刷新。 */
  var PATHS = [];        // 全世界的路
  var ZONE_PATHS = [];   // 区际土路
  var HOUSES = [];       // 全世界的房子
  var FARMS = [];        // 农田（地面要下沉 0.22）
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

  /* ---------- 区域系统：构建 / 卸载 / 分档 ---------- */
  var REGCFG = null;

  function freshStats() {
    return { houses: 0, fruitTrees: 0, pines: 0, farms: 0, windmill: 0, backTrees: 0,
      bushes: 0, flowerClusters: 0, grassTufts: 0, grassClumps: 0, benches: 0, barrels: 0, crates: 0,
      clotheslines: 0, lampPosts: 0, signposts: 0, hayBales: 0, carts: 0, scarecrows: 0,
      paths: 0, wornSoil: 0, windows: 0, mailboxes: 0 };
  }

  // 给一个区域造一份上下文：所有「这个区自己的」数据都在这里，
  // 区域之间不互相污染（草密度用的是全世界合起来的那几份）
  function newRegionCtx(b) {
    var data = (window.WorldContent[b.cfg.content] || {}).data || {};
    var rc = {
      T: T, A: A, Q: Q,
      g: b.main, gMain: b.main, gDetail: b.detail, gThin: b.thin,
      DENSE: [], STATS: freshStats(), BLOCKERS: [], PROPS: [], SHADOWS: [],
      clusters: [], bushPts: [], R: A.rng(7),
      FL: [A.PAL.flowerWhite, A.PAL.flowerYellow, A.PAL.flowerCoral, A.PAL.flowerBlue, A.PAL.flowerPink],
      PATHS: [], ZONE_PATHS: [], HOUSES: [], FARMS: [],
      shadowAt: shadowAt, addBlocker: addBlocker, addThin: addThin,
      addHouse: function (x, z, mats) { addHouseObj(x, z, mats); },
      stageY: stageY, grassDensity: grassDensity, grassClumpDensity: grassClumpDensity,
      grassAvoid: grassAvoid, tuftGeoLod: tuftGeoLod, clumpGeoLod: clumpGeoLod,
      // 地形/边界助手：内容模块自己撒草、撒石子时得知道哪儿是陆地、哪儿是镇子核心
      isleR: isleR, landR: landR, edgeR: edgeR,
      onIsland: onIsland, offEdge: offEdge,
      signpostAt: function (g2, x, z, rot, hex) {
        var sp = addThin(A.mergeByMaterial(A.signpost({ color: hex || A.PAL.woodLight })), x, z, .22, false);
        sp.rotation.y = rot; g2.add(sp);
        rc.STATS.signposts++;
        rc.DENSE.push({ x: x, z: z, r: 1.4, w: .4 });
      }
    };
    for (var k in data) rc[k] = data[k];
    return rc;
  }
  // 全世界的路/房子/农田/草丛密度点：草密度、地面下沉都要用
  function refreshWorldData() {
    var c = WorldRegionsMgr.collect();
    PATHS = c.paths; ZONE_PATHS = c.zonePaths; HOUSES = c.houses; FARMS = c.farms;
    DENSE = c.dense; PROPS = c.props;
  }

  function startWorld() {
    REGCFG = window.World ? window.World.Regions : [];
    // 边界：先算出「哪些边要挡、哪些门要留口」，再交给 WorldBoundary 建
    if (window.WorldBoundary) {
      WorldBoundary.setContext({ scene: scene, T: T, A: A });
      WorldBoundary.compute(REGCFG);
    }
    WorldRegionsMgr.setContext({
      scene: scene, T: T, A: A, Q: Q, newRegionCtx: newRegionCtx, refreshPaths: refreshWorldData
    });
    WorldRegionsMgr.init(REGCFG);
    // 开场所在的小镇区先建
    var t = World.regionById('town');
    if (t) {
      WorldRegionsMgr.requestPublic(t);
      // 先把数据取出来：地面高度（农田下沉 0.22）要用得到
      WorldRegionsMgr.prepareData();
      refreshWorldData();
    }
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
      // SSAOPass 在预渲染前后会调 overrideVisibility / restoreVisibility（restore 按缓存还原，不用管我们藏的）
      var ssaoOV = ssaoPass.overrideVisibility;
      ssaoPass.overrideVisibility = function () {
        ssaoOV.call(this);
        for (var i = 0; i < aoSkipList.length; i++) aoSkipList[i].visible = false;
      };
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
  /* 镜头状态（M5 这一轮拆开了三件事）：
       d    = 用户要的缩放值（手势改的就是它，**谁都不许改写**）
       rd   = 渲染距离（防穿模算出来的那个）：镜头真钻进模型里才收，松开了平滑长回去
       away = 镜头已经离开小人（平移走过之后不再自动跟回，除非小人走出屏幕边缘）
       push = 镜头被模型挤开的那点位移（平滑，不跳） */
  var CAM = { t: [-1.0, EYE, -1.5], d: 28, rd: 28, th: .18, ph: 0, autoPitch: false, dodge: 0, away: false, push: { x: 0, z: 0 } };
  /* 这一帧的时间步（updateCam 里要用来做平滑，用真实墙钟，不受分帧动画的 dt 影响） */
  var FRAME_DT = 1 / 60;
  /* —— 手势模式：?gesture=old 用原来的手势，?gesture=new（默认）用第 7 步的新手势 —— */
  var GESTURE_MODE = (function () {
    var m = 'new';
    try {
      var q = new URLSearchParams(location.search).get('gesture');
      if (q === 'old' || q === 'new') m = q;
    } catch (e) { }
    return m;
  })();
  /* —— 防穿模开关：?collide=0 关掉（方便单独对比手势）—— */
  var COLLIDE_ON = (function () {
    try {
      var q = new URLSearchParams(location.search).get('collide');
      return !(q === '0' || q === 'off');
    } catch (e) { return true; }
  })();
  /* —— 目标值：手指改的是它，真实镜头每帧平滑追它 —— */
  var TGT = { th: CAM.th, x: CAM.t[0], z: CAM.t[2], d: CAM.d, y: CAM.t[1] };
  function syncTarget() {
    TGT.th = CAM.th; TGT.x = CAM.t[0]; TGT.z = CAM.t[2]; TGT.d = CAM.d; TGT.y = CAM.t[1];
    if (window.WorldGesture) WorldGesture.setState({ th: CAM.th, ph: CAM.ph, d: CAM.d, x: CAM.t[0], z: CAM.t[2], y: CAM.t[1] });
  }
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
    CAM.d = dHouse; CAM.rd = dHouse;
    CAM.th = Math.atan2(cx - H.x, cz - H.z);
    CAM.ph = 0; CAM.autoPitch = false;
    CAM.dodge = 0; dodgeWant = 0;
    updateCam();
    syncTarget();
  }
  /* ---------- 镜头跟着小人（fix/camera-chars）----------
     CAM.t = 小人身上 focusY 高的那一点，每帧平滑追过去。
     别的代码（开场、农田飞镜头）用 IslandV3.look() 把镜头对到离小人很远的地方时，暂停跟随（CAM.free），
     小人一走起来、或者双击小人，就回到跟随。 */
  function focusPoint() {
    if (!window.CharsV3 || !CharsV3.personPos) return null;
    var p = CharsV3.personPos();
    if (!p) return null;
    return [p.x, stageY(p.x, p.z) + (window.CAMCFG ? CAMCFG.focusY : 1.1), p.z];
  }
  var lastPP = null;
  /* 小人还在不在画面里（走出屏幕边缘了才需要镜头跟一下） */
  function personOnScreen(f) {
    if (!cam || !f) return true;
    var v = new T.Vector3(f[0], f[1], f[2]).project(cam);
    if (v.z > 1) return false;                                  // 在相机背后
    return v.x > -1.08 && v.x < 1.08 && v.y > -1.08 && v.y < 1.08;
  }
  function followPerson(dt) {
    if (GESTURE_MODE === 'old' || !window.CAMCFG) return;
    var f = focusPoint();
    if (!f) return;
    var moved = lastPP && Math.hypot(f[0] - lastPP[0], f[2] - lastPP[2]) > .02;
    lastPP = f;
    if (CAM.free) { if (moved) CAM.free = false; else return; }
    var k = 1 - Math.exp(-CAMCFG.followRate * dt);
    /* 镜头已经离开小人（用户平移走过）：
       小人走路时**不自动拉回**；只有小人走出屏幕边缘了，才平滑跟一下。 */
    if (CAM.away && personOnScreen(f)) return;
    CAM.t[0] += (f[0] - CAM.t[0]) * k;
    CAM.t[1] += (f[1] - CAM.t[1]) * k;
    CAM.t[2] += (f[2] - CAM.t[2]) * k;
  }
  /* 回到小人：镜头平滑回到小人身上（方向和距离都不变，镜头不跳）。
     平滑是 followPerson 每帧追（速率 CAMCFG.followRate），不是一下瞬移。 */
  function focusPerson() {
    CAM.away = false;
    CAM.free = false;
    var f = focusPoint();
    if (f) lastPP = f;
  }
  /* 镜头是不是已经离开小人了（右下角「回到我」按钮据此出现） */
  function camAway() {
    var f = focusPoint();
    if (!f) return false;
    return Math.hypot(f[0] - CAM.t[0], f[2] - CAM.t[2]) > (window.CAMCFG && CAMCFG.awayDist || 2.5);
  }
  function hitPerson(cx, cy) {
    if (!cam || !window.CharsV3 || !CharsV3.personRoot) return false;
    var root = CharsV3.personRoot();
    if (!root) return false;
    var r = renderer.domElement.getBoundingClientRect();
    var ndc = new T.Vector2((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    var rc = new T.Raycaster();
    rc.setFromCamera(ndc, cam);
    if (rc.intersectObject(root, true).length) return true;
    // 没点中模型也算：离她屏幕上的身体中心 48 像素以内
    var p = CharsV3.personPos();
    var v = new T.Vector3(p.x, stageY(p.x, p.z) + .8, p.z).project(cam);
    var sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
    return Math.hypot(sx - cx, sy - cy) < 48;
  }
  function openShot() {
    var aspect = cam ? cam.aspect : 1.5;
    var halfH = Math.atan(Math.tan((cam ? cam.fov : 46) * Math.PI / 360) * aspect);
    /* M3.5：开场机位改成「小人家门口」。
       小人出生在 HOME 门口（js/world/home.js 的 HOME.door），
       开场还站在主街上往北排房子看的话，小人根本不在画面里 —— 
       用户反馈的「点小人没反应」有一半就是这个。开场就对着家门口，
       小人站在门口，点得到、也点得中。 */
    var home = (window.WorldHome && window.WorldHome.HOME) || null;
    /* fix/camera-chars：镜头永远绕着小人转 —— 开场就站在小人身后上方 25°（CAMCFG） */
    if (GESTURE_MODE !== 'old' && window.CAMCFG) {
      var f = focusPoint();
      if (f || (home && home.door)) {
        if (!f) f = [home.door.x, stageY(home.door.x, home.door.z) + CAMCFG.focusY, home.door.z];
        CAM.t = f; CAM.free = false;
        CAM.d = CAMCFG.distDefault; CAM.rd = CAM.d; CAM.ph = CAMCFG.pitchDefault * Math.PI / 180;
        CAM.th = home && home.cam ? home.cam.th : 0;
        CAM.autoPitch = false; CAM.dodge = 0; dodgeWant = 0;
        updateCam(); syncTarget();
        return;
      }
    }
    if (home && home.cam) {
      CAM.t = [home.cam.t[0], home.cam.t[1], home.cam.t[2]];
      CAM.d = home.cam.d; CAM.rd = home.cam.d; CAM.th = home.cam.th; CAM.ph = home.cam.ph;
      CAM.autoPitch = false; CAM.dodge = 0; dodgeWant = 0;
      updateCam(); syncTarget();
      return;
    }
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
  /* ---------- 防穿模 v2（M5 这一轮改的）----------
     旧版：房子挡路就把镜头拉近（PULL），拉得太近还会把镜头顶到小人头顶（PULL.UP）——
           用户反馈「镜头莫名跳到小人头顶」「绕着房子转一圈就跳」，就是这两条干的。
     新版：
       1) CAM.d  = 用户要的缩放值（手势改它，谁都不许改写）
          CAM.rd = 渲染距离（防穿模算出来的那个）：只有镜头真钻进模型里才收，松开了平滑长回去
       2) 房子挡在中间 → 镜头**一点都不动**，改成让那栋房子半透明（seethrough 镂空）
       3) 镜头真在模型里 → 把它推开（平滑，不跳）；实在推不动才收渲染距离 */
  var CLIP = {
    goal: Infinity,             // 这一帧算出来的「不撞模型的渲染距离」
    hit: null,                  // 挡在中间的那栋房子（交给 seethrough 镂空）
    pushWant: { x: 0, z: 0 },   // 要把镜头推开多少
    inRate: 7,                  // 收得快（≈0.15 秒）
    outRate: 2.2,               // 放得慢（≈0.45 秒）：慢慢长回去
    pushRate: 6,                // 推开模型的速度（1/秒）
    pushFade: 2.5,              // 推完 / 出来了以后，把推开的位移慢慢收回
    MIN: .8, MARGIN: .6
  };
  // 某个点是不是在这个盒子里（镜头是不是钻进去了）
  function insideBox(it, x, z) {
    var dx = x - it.x, dz = z - it.z;
    var lx = dx * it.c - dz * it.s, lz = dx * it.s + dz * it.c;
    return Math.abs(lx) < it.hw && Math.abs(lz) < it.hd;
  }
  /* 镜头钻进房子里 → 推出去：沿那栋房子**最浅的那面墙**推。
     推的方向是固定的（不是每帧重算），所以不会来回摆、不会跳。 */
  function pushOutOfBuilding(px, pz, py, camR) {
    if (!window.WorldCollide || !WorldCollide.near) return null;
    var near = WorldCollide.near(px, pz, 2.5);
    for (var i = 0; i < near.length; i++) {
      var c = near[i];
      if (!c.box) continue;
      if (c.tag !== 'house' && c.tag !== 'windmill') continue;
      if (c.top <= py - camR) continue;                    // 比镜头矮 → 从上面飞过去
      var dx = px - c.x, dz = pz - c.z;
      var lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
      if (Math.abs(lx) >= c.hw || Math.abs(lz) >= c.hd) continue;   // 不在里面
      var ox = c.hw - Math.abs(lx), oz = c.hd - Math.abs(lz);
      var tx, tz;
      if (ox < oz) { tx = (lx >= 0 ? 1 : -1) * (c.hw + camR); tz = lz; }
      else { tz = (lz >= 0 ? 1 : -1) * (c.hd + camR); tx = lx; }
      return { x: (c.x + tx * c.c + tz * c.s) - px, z: (c.z - tx * c.s + tz * c.c) - pz };
    }
    return null;
  }
  // 渲染距离平滑追目标（用户缩放值不动；遮挡没了再平滑长回去）
  function updateClip(dt) {
    if (!isFinite(CAM.rd)) CAM.rd = CAM.d;
    var goal = Math.min(CAM.d, CLIP.goal);
    var rate = goal < CAM.rd ? CLIP.inRate : CLIP.outRate;
    CAM.rd += (goal - CAM.rd) * (1 - Math.exp(-rate * dt));
    if (Math.abs(goal - CAM.rd) < .01) CAM.rd = goal;
  }
  function updateCam() {
    if (CAM.autoPitch) CAM.ph = pitchOf(CAM.d);
    var cp = Math.cos(CAM.ph), sp = Math.sin(CAM.ph);
    // dodge 只是把相机挪开一点，不改用户的旋转角（拖动时手不会跟错）
    var th = CAM.th + (CAM.dodge || 0);
    // 相机别跑到未开放区里去：目标点靠着边的时候把相机拉近（至少 MINCAM 米）
    var d = CAM.rd;
    if (window.WorldBoundary && WorldBoundary.rects().length) {
      d = Math.min(d, WorldBoundary.cameraDist(CAM.t, th, d, CAM.ph));
    }
    var px = CAM.t[0] + Math.sin(th) * cp * d;
    var py = CAM.t[1] + sp * d;
    var pz = CAM.t[2] + Math.cos(th) * cp * d;
    /* 防穿模：镜头当成一个小球，撞到东西就贴着表面滑过去（不穿进去、不弹回）。
       推开是**平滑**的：算出「要推开多少」，每帧只挪一点，镜头不会跳。 */
    var col = null;
    CLIP.goal = CAM.d;
    CLIP.hit = null;
    if (COLLIDE_ON && window.WorldCollide) {
      var camR = window.WorldGesture ? WorldGesture.P.camRadius : .65;
      /* 镜头钻进房子里 → 平滑推出去（方向固定，不会来回摆） */
      var po = pushOutOfBuilding(px, pz, py, camR);
      var pk = 1 - Math.exp(-(po ? CLIP.pushRate : CLIP.pushFade) * FRAME_DT);
      CAM.push.x += ((po ? po.x : 0) - CAM.push.x) * pk;
      CAM.push.z += ((po ? po.z : 0) - CAM.push.z) * pk;
      px += CAM.push.x; pz += CAM.push.z;
      /* 小物件（树干 / 栅栏 / 邮筒）：照旧直接推开（最多 0.45m，小到看不出来） */
      var rr = WorldCollide.resolve(px, pz, py, camR);
      if (rr.hit && rr.hit.tag !== 'house' && rr.hit.tag !== 'windmill') { px = rr.x; pz = rr.z; }
      if (rr.hit) col = { tag: rr.hit.tag, n: rr.n };
      /* 从看的那个点往镜头拉一条线：
         · 房子挡在中间 → 记下来交给 seethrough 镂空（镜头一点都不动）
         · 镜头自己钻在那栋房子里 → 渲染距离收到「刚好在外面」（用户的缩放值不动） */
      var seg = WorldCollide.segment(CAM.t[0], CAM.t[1], CAM.t[2], px, py, pz, 0);
      if (seg && seg.it && seg.it.box) {
        CLIP.hit = seg.it;
        /* 关键：**比高度**。
           镜头从房子「头顶上方」飞过去（比屋顶还高）时，脚下那个房子的影子范围里有它，
           但镜头根本没进房子 —— 这时候把渲染距离收短，镜头就会被硬拽下去贴屋顶，
           绕房子转一圈就变成「忽上忽下」（用户说的「镜头会跳」）。
           只有镜头真的比屋顶低（掉进房子的体积里）才算钻进去了。 */
        var inVol = seg.it.top > py - camR;     // 镜头底部比屋顶低 → 才算在房子里
        if (inVol && insideBox(seg.it, px, pz)) {
          var full = Math.hypot(px - CAM.t[0], py - CAM.t[1], pz - CAM.t[2]) || 1;
          var dExit = Math.max(CLIP.MIN, seg.t * full - CLIP.MARGIN);
          if (dExit < CLIP.goal) CLIP.goal = dExit;
        }
      }
    }
    /* 镜头不能低于地面 */
    var clear = window.WorldGesture ? WorldGesture.P.groundClear : .45;
    var gy = stageY(px, pz) + clear;
    if (py < gy) py = gy;
    cam.position.set(px, py, pz);
    cam.lookAt(CAM.t[0], CAM.t[1], CAM.t[2]);
    if (window.WorldGesture) WorldGesture.setCollide(col);
    // 移轴只在俯视全景时开：相机越平（人眼高度）越关掉
    if (tiltPass) {
      var q = Q.get('tilt');
      if (q === '0' || CAM.noTilt) tiltPass.uniforms.amount.value = 0;
      else if (q === '1') tiltPass.uniforms.amount.value = .20;
      else tiltPass.uniforms.amount.value = CAM.ph > .22 ? .20 * clamp((CAM.ph - .22) / .12, 0, 1) : 0;
    }
  }

  /* ---------- 房子挡在中间 → 整栋半透明（不打洞） ----------
     上一版是「让 seethrough 在房子身上打一根锥形的洞」—— 结果那个洞又大又噪，
     手机上看着就像房子被穿模了（用户实测：屏幕中间一个白白的洞，能透视一大堆东西）。
     改成：挡在中间的那栋房子**整栋变成半透明的玻璃壳** —— 没有洞、没有噪点，
     镜头依然一点都不动、不拉近（用户的缩放值一个字都不改）。

     实现要点：**不能按「房子那个对象」淡**——
     分区建完之后，区里的网格会再按材质合并一次（房子组会被清空，网格并进区的组里），
     到那时候已经找不到「这栋房子」这个对象了。
     能按材质淡：每栋房子的**墙 / 屋顶 / 烟囱 / 玻璃**都是当场新建的材质（全局唯一），
     合并之后还是那一份材质对象 → 把它的 opacity 调低，就是这一栋房子在变透明。
     门框 / 台阶 / 花这种全局共享的材质**不能动**（淡一栋会连别的房子一起淡），
     所以建区的时候先统计一遍「哪些材质是这栋独有的」，只登记独有的那些。 */
  var HOFADE = [];      // { x, z, mats: [材质], a }
  function addHouseObj(x, z, mats) {
    HOFADE.push({ x: x, z: z, mats: mats || [], a: 0 });
  }
  function applyHouseFade(f, a) {
    var op = 1 - .68 * a;               // 1 → 0.32
    for (var i = 0; i < f.mats.length; i++) {
      var m = f.mats[i];
      var wantT = op < .999;
      if (m.transparent !== wantT) {
        m.transparent = wantT;
        m.depthWrite = !wantT;
        m.needsUpdate = true;
      }
      m.opacity = op;
    }
  }
  function updateHouseFade(dt) {
    if (!HOFADE.length) return;
    var H = CLIP.hit;
    var k = 1 - Math.exp(-6 * Math.min(.5, dt || .016));   // 淡入淡出各约 0.17 秒
    for (var i = 0; i < HOFADE.length; i++) {
      var f = HOFADE[i];
      var want = (H && H.box && Math.abs(H.x - f.x) < .8 && Math.abs(H.z - f.z) < .8) ? 1 : 0;
      if (want === 0 && f.a < .002) { applyHouseFade(f, 0); continue; }
      f.a += (want - f.a) * k;
      applyHouseFade(f, f.a);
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
    /* 防穿模：能挡脸的物件自动登记成碰撞体（高度按实际高度量，
       比镜头矮的（长椅、木桶）到上面去就没事） */
    if (window.WorldCollide && obj) {
      var top = 0;
      obj.traverse(function (o) {
        if (!o.isMesh || !o.geometry) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        var bb = o.geometry.boundingBox;
        if (bb && bb.max.y > top) top = bb.max.y;
      });
      WorldCollide.addCyl(x, z, Math.min(r, .30), top || 1.6, 'prop');
    }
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
  var CURBLOCKERS = [];   // 当前区自己的挡脸物（每个区一份）
  function blockersInView(px, pz, tx, tz) {
    var half = halfFovH(), fx = tx - px, fz = tz - pz;
    var fl = Math.hypot(fx, fz);
    var out = [];
    if (!fl) return out;
    var BL = CURBLOCKERS.concat(BLOCKERS);
    for (var i = 0; i < BL.length; i++) {
      var b = BL[i];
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
  var dodgeWant = 0;
  var lastSeeScan = 0;     // 想要挪开多少（updateDodge 算），挪的过程要平滑
  function updateDodge() {
    if (!scene || !BLOCKERS.length) return;
    // 只有「人眼高度」才需要躲挡脸物：镜头一旦抬起来（俯视/全景），
    // 挡脸物离镜头几十米、根本不在画面中间，躲它只会把方位硬拧掉半圈
    if (CAM.ph > .15) { dodgeWant = 0; clearFades(); return; }
    /* fix/camera-chars：不再自动转镜头（用户要求不要自动旋转），只把当前方位上挡脸的路灯 / 稻草人淡掉 */
    dodgeWant = 0;
    clearFades();
    var cp0 = Math.cos(CAM.ph);
    var lst = blockersInView(CAM.t[0] + Math.sin(CAM.th) * cp0 * CAM.rd, CAM.t[2] + Math.cos(CAM.th) * cp0 * CAM.rd, CAM.t[0], CAM.t[2]);
    for (var q = 0; q < lst.length; q++) if (lst[q].obj) fadeObj(lst[q].obj);
    if (CAM.ph > -1) return;
    var cp = Math.cos(CAM.ph), sp = Math.sin(CAM.ph);
    var bestList = null, bestTh = CAM.th, bestCount = 1e9;
    for (var i = 0; i < DODGE_CAND.length; i++) {
      var th = CAM.th + DODGE_CAND[i];
      var px = CAM.t[0] + Math.sin(th) * cp * CAM.rd;
      var pz = CAM.t[2] + Math.cos(th) * cp * CAM.rd;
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
    // 大陆了：远端收到 260m（陆地的边界在 320m，雾外看不见边；
    // 正西的海岸在 155m，雾里能看见一点点海）
    FOG = new T.Fog(A.srgb(A.PAL.haze), 45, 260);
    scene.fog = FOG;

    cam = new T.PerspectiveCamera(46, 1, .1, 1200);
    if (window.WorldSeeThrough) WorldSeeThrough.setGround(stageY);   // near .1：镜头贴近东西时不被近平面切掉；far 1200 够得着天空球（半径 600）
    if (DBG) console.log('T: sky'); buildSky();
    if (DBG) console.log('T: clouds'); buildClouds();
    if (DBG) console.log('T: pollen'); buildPollen();
    if (DBG) console.log('T: world'); startWorld();
    if (DBG) console.log('T: land'); buildLand();
    if (DBG) console.log('T: sea'); buildSea();
    // 边界（树墙 + 栅栏 + 木牌）和远景（草丘 + 树带 + 远山）
    if (window.WorldBoundary) { if (DBG) console.log('T: boundary'); WorldBoundary.build(); }
    if (window.WorldFar) {
      if (DBG) console.log('T: far');
      WorldFar.setContext({
        scene: scene, T: T, A: A,
        ctx: { landR: landR, stageY: stageY }
      });
      WorldFar.build();
    }
    if (DBG) console.log('T: lights'); buildLights();
    buildComposer();
    updateCam();
    updateDodge();
    updateCam();
    resize();
    openShot();          // 开场就是站在主街上的人眼视角（手机、电脑都一样）
    window.addEventListener('resize', resize);

    window.__bench = { scene: scene, cam: cam, renderer: renderer, composer: composer };
    clock = new T.Clock();
    /* 防穿模：碰撞体从布局数据生成（房子、树干、灯柱、栅栏、农田围栏……） */
    if (window.WorldCollide) { try { WorldCollide.fromLayout(); } catch (e) { } }
    if (GESTURE_MODE === 'old') setupGesturesOld();
    else setupGesturesNew();
    var lastT = performance.now();
    var lastDodge = 0;
    function loop() {
      requestAnimationFrame(loop);
      var now = performance.now();
      var raw = (now - lastT) / 1000;
      var dt = Math.min(.05, raw);            // 动画用的 dt（钳住，防大跳）
      /* 相机平滑用**真实墙钟**：掉帧的时候（手机上后台切回来、低端机），
         用钳过的 0.05 秒算，镜头会「慢半拍」—— 点了「回到我」之后，
         镜头要好几秒才挪得到小人身上。0.5 秒是上限，防止卡了一分钟后一下跳到位。 */
      FRAME_DT = Math.min(.5, raw);
      lastT = now;
      // 防穿模：渲染距离平滑追目标（用户的缩放值一个字都不动，遮挡没了再平滑长回去）
      if (window.WorldGesture) { updateClip(FRAME_DT); updateCam(); }
      // 房子挡在中间 → 整栋淡成半透明（不打洞，见 updateHouseFade）
      updateHouseFade(FRAME_DT);
      // M5：屋里是另一个场景 —— 这一帧只画室内，室外那套逻辑一行都不跑
      if (window.IndoorV3 && IndoorV3.active()) {
        IndoorV3.render(dt);
        frameNo++;
        return;
      }
      if (GESTURE_MODE === 'old') {
        updateInertiaOld(dt);
        legacyFeed(dt);
      } else if (window.WorldGesture) { followPerson(FRAME_DT); WorldGesture.update(dt); }
      // 区域：相机中心在哪个区，哪个区就是当前区（全细节）
      var curId = WorldRegionsMgr.update(CAM.t[0], CAM.t[2]);
      // 分帧加载：一帧只建一段
      WorldRegionsMgr.step(CAM.t[0], CAM.t[2]);
      // 阴影跟着当前区走（走到哪个区，那边才有影子）
      if (curId) {
        var cc = World.regionById(curId);
        if (cc) {
          var cp = WorldRegionsMgr.centerOf(cc);
          if (LIGHTS) {
            LIGHTS.sun.target.position.set(cp.x, 0, cp.z);
            LIGHTS.sun.target.updateMatrixWorld();
            LIGHTS.sun.position.set(cp.x - 30, 24, cp.z + 25);
          }
        }
      }
      // 挡脸物用当前区自己的那份
      var curCtx = WorldRegionsMgr.currentCtx();
      CURBLOCKERS = curCtx ? (curCtx.BLOCKERS || []) : [];
      // 镜头活动范围 = 已开放区域的总范围
      var ob = WorldRegionsMgr.openedBounds();
      if (ob) {
        ISLE.x0 = ob.x0 - 12; ISLE.x1 = ob.x1 + 12;
        ISLE.z0 = ob.z0 - 12; ISLE.z1 = ob.z1 + 12;
      }
      // 挡脸检测：每 240ms 一次，纯几何计算（几十个数），不卡
      if (now - lastDodge > 240) { lastDodge = now; updateDodge(); }
      // 挪动位置平滑过渡（一下跳过去会看成抖动）
      if (smoothDodge(dt)) updateCam();
      if (window.WorldSeeThrough) {
        if (now - lastSeeScan > 1000) { lastSeeScan = now; WorldSeeThrough.scan(scene); }
        var prot = [];
        if (window.CharsV3) {
          var pp = CharsV3.personPos && CharsV3.personPos(); if (pp) prot.push({ x: pp.x, y: stageY(pp.x, pp.z), z: pp.z, r: .8, h: 1.9 });
          var cpos = CharsV3.catPos && CharsV3.catPos(); if (cpos) prot.push({ x: cpos.x, y: cpos.y, z: cpos.z, r: .7, h: 1.05 });
        }
        /* 房子挡在中间 → 整栋淡成半透明（updateHouseFade 管），**不再在房子身上打洞**。
           上一版是把房子塞进 seethrough 的镂空管子，结果管子在房子身上戳出一个又大又噪的洞，
           手机上看着就像房子被穿模了。现在房子是整栋的玻璃壳，没有洞，镜头照样不拉近、不动。 */
        // 最后一个参数 = 镂空管子的起点（看的那个点）：平移走开之后管子跟着目标点走，不是跟着小人
        WorldSeeThrough.update(CAM.t, cam.position, dt, prot, null, CAM.t);
      }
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
    // 边界是软的：越靠近未开放区走得越慢，到边界停住（不是硬弹回去）
    if (window.WorldBoundary && WorldBoundary.rects().length) {
      var lim = WorldBoundary.limitStep(CAM.t[0], CAM.t[2], nx, nz);
      CAM.t[0] = lim.x; CAM.t[2] = lim.z;
    } else {
      CAM.t[0] = softLimit(nx, ISLE.x0, ISLE.x1);
      CAM.t[2] = softLimit(nz, ISLE.z0, ISLE.z1);
    }
  }

  /* ---------- 旧手势（原样保留，?gesture=old 用它对比）---------- */
  function setupGesturesOld() {
    var el = renderer.domElement;
    if (window.WorldGesture) WorldGesture.setMode('old');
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

  /* ---------- 新手势（第 7 步）----------
     手指只改「目标值」，真实镜头每帧用按时间归一化的指数平滑追目标；
     每帧转角/位移/缩放都有上限；松手有惯性（末几帧平均 + 限幅 + 固定衰减），
     再次按下立刻打断。灵敏度按屏幕尺寸归一化。
     逻辑全在 js/world/gesture.js 里，这里只把「镜头」和「边界」接给它。 */
  /* ---------- 平移：手指按住的地面点 1:1 跟手 ----------
     手指按下去的那一刻，记下手指底下的地面点；之后每一帧都把镜头挪
     「锚点 → 当前手指底下」这一段位移 —— 手指按住的那块地面就一直跟着手指走。
     打不到地面（手指指着天）时退回按屏幕位移平移。 */
  var _ray = null, _ndc = null;
  function groundPoint(cx, cy) {
    if (!cam || !renderer) return null;
    if (!_ray) { _ray = new T.Raycaster(); _ndc = new T.Vector2(); }
    var rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    _ndc.x = (cx - rect.left) / rect.width * 2 - 1;
    _ndc.y = -((cy - rect.top) / rect.height) * 2 + 1;
    // 镜头这一帧可能刚被平移过：矩阵不刷新的话，射线算的是**上一次渲染**的镜头
    // → 平移的锚点就错了（手指底下的地面点会飘）
    cam.updateMatrixWorld();
    _ray.setFromCamera(_ndc, cam);
    var o = _ray.ray.origin, d = _ray.ray.direction;
    if (d.y > -1e-4) return null;                 // 手指指着天 → 没有地面交点
    var t = -o.y / d.y;
    if (t <= 0) return null;
    return { x: o.x + d.x * t, z: o.z + d.z * t };
  }
  /* 橡皮筋：越界时还能再拉出去一点点（最多 1.2m），越拉越沉；
     松手不弹回（镜头不自己跳），回到里面了橡皮筋自己慢慢收回去。 */
  var RB = { x: 0, z: 0, MAX: 1.2 };
  function panLimit(x0, z0, nx, nz) {
    var lim = GEST_API.limit(x0, z0, nx, nz);
    var inside = !(window.WorldBoundary && WorldBoundary.insideOpen) || WorldBoundary.insideOpen(x0, z0);
    if (inside) {
      var rx = nx - lim.x, rz = nz - lim.z, L = Math.hypot(rx, rz);
      if (L > 1e-4) {
        var room = Math.max(0, RB.MAX - Math.hypot(RB.x, RB.z));
        var add = Math.min(L * .3, room);
        if (add > 0) { RB.x += rx / L * add; RB.z += rz / L * add; }
      }
    } else {
      RB.x *= .85; RB.z *= .85;                  // 回到里面了：橡皮筋慢慢收回去
    }
    return { x: lim.x + RB.x, z: lim.z + RB.z };
  }
  /* 平移（世界坐标）：镜头挪过去；边界是软阻力 */
  function panBy(dx, dz) {
    if (!dx && !dz) return;
    var lim = panLimit(CAM.t[0], CAM.t[2], CAM.t[0] + dx, CAM.t[2] + dz);
    var moved = Math.hypot(lim.x - CAM.t[0], lim.z - CAM.t[2]);
    CAM.t[0] = lim.x; CAM.t[2] = lim.z;
    if (moved > CAMCFG.panAwayDist) CAM.away = true;   // 镜头离开小人了 → 之后不自动跟回
    else if (CAM.away && !camAway()) CAM.away = false; // 又走回小人身边了 → 恢复跟随
    updateCam();
  }
  /* 平移（屏幕像素）：手指指着天时的兜底 */
  function panScreen(dx, dy) {
    var fwX = -Math.sin(CAM.th), fwZ = -Math.cos(CAM.th);   // 相机前方
    var rtX = Math.cos(CAM.th), rtZ = -Math.sin(CAM.th);    // 相机右方
    var k = CAM.d * .0016;
    panBy(-(dx * rtX + dy * fwX) * k, -(dx * rtZ + dy * fwZ) * k);
  }
  /* 缩放（带锚点）：以屏幕某点为中心缩放，那个点底下的世界位置不变 */
  function zoomToAt(nd, sx, sy) {
    nd = clamp(nd, CAMCFG.distMin, CAMCFG.distMax);
    var off = zoomAnchor({ th: CAM.th, x: CAM.t[0], y: CAM.t[1], z: CAM.t[2], d: CAM.d }, nd, sx, sy);
    if (off) {
      var lim = panLimit(CAM.t[0], CAM.t[2], CAM.t[0] + off.dx, CAM.t[2] + off.dz);
      var moved = Math.hypot(lim.x - CAM.t[0], lim.z - CAM.t[2]);
      CAM.t[0] = lim.x; CAM.t[2] = lim.z;
      if (moved > .05) CAM.away = true;      // 缩放把目标点挪走了 → 镜头不再锁小人
    }
    CAM.d = nd; CAM.rd = nd;
    CAM.autoPitch = false;
    updateCam();
  }
  function setupGesturesNew() {
    if (!window.WorldGesture) return;
    var el = renderer.domElement;
    GEST_API = {
      /* 真实镜头的状态 */
      state: function () { return { th: CAM.th, x: CAM.t[0], z: CAM.t[2], d: CAM.d }; },
      /* 把真实镜头写到新位置 */
      apply: function (R, T) {
        // 镜头绕小人转：方向、俯仰、距离三样，没有平移（CAM.t 由 followPerson 管）
        CAM.th = R.th; CAM.ph = R.ph; CAM.d = R.d;
        CAM.autoPitch = false;
        if (T) { TGT.th = T.th; TGT.d = T.d; }
        updateCam();
      },
      /* 未开放区的软边界：离边 14m 减速、到边停住、不弹回 */
      limit: function (x0, z0, nx, nz) {
        if (window.WorldBoundary && WorldBoundary.rects().length) {
          return WorldBoundary.limitStep(x0, z0, nx, nz);
        }
        return { x: softLimit(nx, ISLE.x0, ISLE.x1), z: softLimit(nz, ISLE.z0, ISLE.z1) };
      },
      /* 缩放锚点：捏合中心（或屏幕中心）下面的世界位置，缩放前后不变 */
      anchor: zoomAnchor,
      /* 手指底下的地面点（平移 1:1 跟手用） */
      groundAt: function (cx, cy) { return groundPoint(cx, cy); },
      /* 平移（世界坐标位移） */
      panBy: function (dx, dz) { panBy(dx, dz); },
      /* 平移（屏幕像素，手指指着天时的兜底） */
      panScreen: function (dx, dy) { panScreen(dx, dy); },
      /* 缩放（带锚点，以两指中点 / 光标为中心） */
      zoomTo: function (nd, sx, sy) { zoomToAt(nd, sx, sy); },
      minD: function () { return CAMCFG.distMin; },
      maxD: function () { return CAMCFG.distMax; },
      size: function () { return { w: VW, h: VH }; }
    };
    WorldGesture.bind(GEST_API);
    WorldGesture.setMode('new');
    WorldGesture.setState({ th: CAM.th, ph: CAM.ph, d: CAM.d });
    WorldGesture.attach(el);
    // 双击小人 → 回到小人（镜头平滑回去，方向和距离都不变）
    el.addEventListener('dblclick', function (e) {
      if (window.IndoorV3 && IndoorV3.active && IndoorV3.active()) return;
      if (hitPerson(e.clientX, e.clientY)) focusPerson();
    });
  }

  /* 缩放锚点：以屏幕上的某一点（捏合中心/屏幕中心）为基准缩放 ——
     缩放前后，那个点下面的世界位置不变，所以画面不会「跳一下」。
     做法：算出那个点的世界位置 W，再把目标点挪一点，让 W 在新距离下还落在同一个屏幕位置。 */
  function zoomAnchor(T, dNew, sx, sy) {
    if (!cam || !window.WorldCamMath) return null;
    /* 几何算法在 js/world/cammath.js（自动测试脚本用同一份） */
    return WorldCamMath.anchor({
      th: T.th, x: T.x, y: T.y, z: T.z, d: T.d, dNew: dNew,
      ph: CAM.ph, fov: cam.fov, vw: VW, vh: VH, sx: sx, sy: sy
    });
  }

  /* 旧手势的状态喂给调试面板（?gesture=old&gdbg=1 时能看到旧手势的速度） */
  var LEGACY_TH = 0;
  function legacyFeed(dt) {
    if (!window.WorldGesture) return;
    var sp = Math.abs(CAM.th - LEGACY_TH) / Math.max(.001, dt);
    LEGACY_TH = CAM.th;
    WorldGesture.setLegacy({ th: CAM.th, x: CAM.t[0], z: CAM.t[2], d: CAM.d, rotSpeed: sp });
  }

  // 惯性：松手后继续转 / 继续平移，转速带阻尼衰减（旧手势）
  function updateInertiaOld(dt) {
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
    // M5 室内用：把室外的手势参数表原样交回去（室内进屋时抢了手势，出屋还回来）
    gestureApi: function () { return GEST_API; },
    // 镜头是不是已经离开小人了（右下角「回到我」按钮据此出现）
    camAway: camAway,
    // 屏幕坐标 → 地面点（平移 1:1 跟手用；自动测试脚本也用它核对跟手）
    groundAt: function (cx, cy) { return groundPoint(cx, cy); },
    // 回到小人：镜头平滑回到小人身上（方向和距离都不变）
    focusPerson: focusPerson,
    aoSkip: function (o) { if (o && aoSkipList.indexOf(o) < 0) aoSkipList.push(o); },
    cam: function () {
      return { pos: [cam.position.x, cam.position.y, cam.position.z], tgt: CAM.t.slice(), dist: CAM.d, theta: CAM.th, phi: CAM.ph };
    },
    look: function (t, d, th, ph) {
      if (t) {
        CAM.t = [t[0], t[1], t[2]];
        // 对到离小人很远的地方（农田飞镜头、调试机位）→ 暂停跟随；对着小人 → 照常跟
        var fp = focusPoint();
        CAM.free = !fp || Math.hypot(t[0] - fp[0], t[2] - fp[2]) > 2.5;
        lastPP = fp;
      }
      if (d) { CAM.d = d; CAM.rd = d; }
      if (th != null) CAM.th = th;
      if (ph != null) { CAM.ph = ph; CAM.autoPitch = false; }
      CAM.dodge = 0; dodgeWant = 0;
      updateCam();
      syncTarget();
    },
    // 缩放（带俯仰）：d 变化时俯角自动跟着走
    zoomTo: function (d) {
      CAM.d = clamp(d, ZOOM_NEAR, ZOOM_FAR);
      CAM.rd = CAM.d;
      CAM.autoPitch = true;
      CAM.dodge = 0; dodgeWant = 0;
      updateCam();
      syncTarget();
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
      // 开发用：正上方俯视当前区（玩家看不到，出分区图、核对布局用）
      else if (which === 'planAll') {
        var ob = WorldRegionsMgr.openedBounds();
        var ox = ob ? (ob.x0 + ob.x1) / 2 : 0, oz = ob ? (ob.z0 + ob.z1) / 2 : 0;
        var ow = ob ? Math.max(ob.x1 - ob.x0, ob.z1 - ob.z0) : 96;
        scene.fog = null;
        CAM.t = [ox, EYE, oz]; CAM.d = ow * 1.30; CAM.th = 0; CAM.ph = Math.PI / 2 - .002;
        CAM.autoPitch = false; CAM.noTilt = true;
      }
      else if (which === 'plan') {
        var cid = WorldRegionsMgr.current();
        var cp2 = cid ? WorldRegionsMgr.centerOf(World.regionById(cid)) : { x: 0, z: 0 };
        CAM.t = [cp2.x, EYE, cp2.z]; CAM.d = 118; CAM.th = 0; CAM.ph = Math.PI / 2 - .002;
        CAM.autoPitch = false; CAM.noTilt = true;
      }
      CAM.dodge = 0; dodgeWant = 0;
      CAM.rd = CAM.d;
      updateCam();
      syncTarget();
    },
    zoom: function () {
      return {
        d: CAM.d, rd: CAM.rd, away: !!CAM.away, z: zoomOf(CAM.d), ph: CAM.ph, th: CAM.th, dodge: CAM.dodge || 0,
        camY: cam ? cam.position.y : 0, tgt: CAM.t.slice(),
        cam: cam ? [cam.position.x, cam.position.y, cam.position.z] : null,
        fov: cam ? cam.fov : 0, tilt: tiltPass ? tiltPass.uniforms.amount.value : 0
      };
    },
    // 房子淡出状态（调试用）
    houseFade: function () {
      var out = [];
      for (var i = 0; i < HOFADE.length; i++) {
        var f = HOFADE[i];
        out.push({ x: f.x, z: f.z, a: Math.round(f.a * 100) / 100, mats: f.mats.length });
      }
      return { list: out, hit: CLIP.hit ? { x: CLIP.hit.x, z: CLIP.hit.z } : null };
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
    // 手势调试信息：当前速度 / 目标与真实镜头的差 / 是否碰撞 / 帧间隔
    gesture: function () { return window.WorldGesture ? WorldGesture.info() : null; },
    // 碰撞体统计（防穿模用）
    colliders: function () { return window.WorldCollide ? WorldCollide.stats() : null; },
    // 区域系统的调试口
    regions: function () { return WorldRegionsMgr.info(); },
    anchors: function () { return window.WorldAnchors ? window.WorldAnchors.list() : []; },
    // 跳到某个编号的落脚点（开发用：以后接传送就长这样）
    gotoAnchor: function (id) {
      var a = window.WorldAnchors ? window.WorldAnchors.get(id) : null;
      if (!a || !a.cam) return null;
      CAM.t = [a.cam.t[0], a.cam.t[1], a.cam.t[2]];
      CAM.d = a.cam.d; CAM.rd = a.cam.d; CAM.th = a.cam.th; CAM.ph = a.cam.ph;
      CAM.autoPitch = false; CAM.dodge = 0; dodgeWant = 0;
      updateCam();
      syncTarget();
      return a;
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
        regions: REGCFG,
        houses: HOUSES.map(function (h) { return { id: h.id, x: h.x, z: h.z, rot: h.rot, roof: h.roof }; }),
        farms: FARMS.map(function (f) { return { x: f.x, z: f.z, w: f.w, d: f.d }; })
      };
    },
    // 画面里量到的颜色种类（截图脚本用来核对「300 种以上」）
    setQuality: function () { },
    // 灯光句柄：量投影色相偏移时用来临时开关投影
    lights: function () { return LIGHTS; }
  };
})();
if (typeof window !== 'undefined') window.IslandV3 = IslandV3;
