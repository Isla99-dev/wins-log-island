/*
 * 美术规格 v1 —— 实现层
 *
 * 这一份是「按规格重做」的物体库：色板、材质、造型。
 * 现在只给样品台（?sample=1）用；用户审过之后再铺到全场。
 *
 * 规格要点（实现时逐条对得上）：
 *   1. 圆：边缘倒角半径 = 最短边的 6–10%
 *   2. 胖：杆 / 框 / 檐 / 栅栏统一加粗
 *   3. 平涂 + 轻笔触：明度起伏 ±5%，不写实反光、不要金属感、不要法线凹凸
 *   4. 冷暖分开：受光面偏暖，阴影偏冷蓝紫
 *   5. 不描边：没有卡通黑线
 *
 * 全局：window.ArtSpec
 */
var ArtSpec = (function () {
  'use strict';
  var T = THREE;

  /* ==================== 色板（规格原值，别擅自改） ==================== */
  var PAL = {
    grassBright: 0xA8C860, grass: 0x7EAB50, grassShade: 0x6E9E62, grassDry: 0xBDB866,
    path: 0xD9C29A, path2: 0xCDB48A, path3: 0xE3D3B0, path4: 0xC9B08E, pathSeam: 0x8E7A5E,
    soilTop: 0xA4704C, soil: 0x8B5A3C, soilFurrow: 0x6B4330,
    wheat: 0xE8C15A, wheat2: 0xD4A43A, cotton: 0xFFFFFF,
    woodLight: 0xC98E5A, woodDark: 0x8A5A3A,
    fence: 0xFFF8EC,
    roofBrick: 0xC0573E, roofClay: 0xD27A4A, roofSlate: 0x5E7A9A, roofMoss: 0x6F8F5A, roofChoco: 0x7A4E3A,
    wallCream: 0xF3E6C8, wallButter: 0xF2D98A, wallBlue: 0xBFD7E6, wallMint: 0xCDE6C8, wallPink: 0xF2C7BE, wallWhite: 0xFAF6EE,
    doorRed: 0xC8463A, doorTeal: 0x3E8C8A, doorMustard: 0xE0A93A, doorBlue: 0x4A6FA5,
    glassDay: 0x9CC3D6, glassNight: 0xFFD98A,
    leafTop: 0xB5D35C, leafMid: 0x7FB04C, leafBot: 0x4E8A5A, bark: 0x8A5A3A,
    fruitRed: 0xE04A3A, fruitOrange: 0xF29A2E,
    flowerWhite: 0xFFFFFF, flowerYellow: 0xFFD84A, flowerCoral: 0xFF7A7A, flowerBlue: 0x7AA7FF, flowerPink: 0xE89BD0,
    skyTop: 0x4C9BE4, skyHorizon: 0xAEDCF7, haze: 0xF2DCCB,   // haze = 地平线/雾色，暖粉（只在地平线一条），远处往暖粉里淡
    waterNear: 0x7FD6D0, waterFar: 0x2F7FB8, foam: 0xFFFFFF,
    sandDry: 0xEED9B0, sandWet: 0xD4BC90
  };
  var ROOFS = [PAL.roofBrick, PAL.roofClay, PAL.roofSlate, PAL.roofMoss, PAL.roofChoco];
  var WALLS = [PAL.wallCream, PAL.wallButter, PAL.wallBlue, PAL.wallMint, PAL.wallPink, PAL.wallWhite];
  var DOORS = [PAL.doorRed, PAL.doorTeal, PAL.doorMustard, PAL.doorBlue];
  var FLOWERS = [PAL.flowerWhite, PAL.flowerYellow, PAL.flowerCoral, PAL.flowerBlue, PAL.flowerPink];

  // 零件产量计数：交付时逐条核对「数量与规模」用，测出来的不是手写的
  var CNT = {};

  /* ==================== 小工具 ==================== */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function srgb(hex) { return new T.Color(hex).convertSRGBToLinear(); }
  function css(c) {
    if (typeof c === 'string') return c;
    var n = new T.Color(c);
    return '#' + [n.r, n.g, n.b].map(function (v) { return Math.round(v * 255).toString(16).padStart(2, '0'); }).join('');
  }
  // 明度 ±amt（sRGB 空间的十六进制加减）
  function shade(hex, amt) {
    var c = new T.Color(hex), r = clamp(c.r + amt, 0, 1), g = clamp(c.g + amt, 0, 1), b = clamp(c.b + amt, 0, 1);
    return '#' + [r, g, b].map(function (v) { return Math.round(v * 255).toString(16).padStart(2, '0'); }).join('');
  }
  function mixHex(a, b, t) {
    var x = new T.Color(a), y = new T.Color(b);
    return '#' + [x.r + (y.r - x.r) * t, x.g + (y.g - x.g) * t, x.b + (y.b - x.b) * t]
      .map(function (v) { return Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0'); }).join('');
  }
  function cvs(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function mkTex(canvas, rx, ry) {
    var t = new T.CanvasTexture(canvas);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(rx || 1, ry || 1);
    // mipmap 必须显式开：近看贴图发花/出马赛克，一半是没走 mipmap 的锅
    t.generateMipmaps = true;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.magFilter = T.LinearFilter;
    t.anisotropy = 16;
    t.encoding = T.sRGBEncoding;
    t.__id = _texSeq++;
    return t;
  }
  // 固定种子，方便同一张图反复对照
  function rng(seed) {
    var s = seed || 1;
    return function () { s = (s * 16807) % 2147483647; return s / 2147483647; };
  }
  function xf(geo, x, y, z, rx, ry, rz, sx, sy, sz) {
    var m = new T.Matrix4().compose(
      new T.Vector3(x || 0, y || 0, z || 0),
      new T.Quaternion().setFromEuler(new T.Euler(rx || 0, ry || 0, rz || 0)),
      new T.Vector3(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz));
    geo.applyMatrix4(m);
    return geo;
  }
  function merge(geos, material, cast) {
    var g = T.BufferGeometryUtils.mergeBufferGeometries(geos, false);
    for (var i = 0; i < geos.length; i++) geos[i].dispose();
    var m = new T.Mesh(g, material);
    m.castShadow = cast !== false;
    m.receiveShadow = true;
    return m;
  }
  function add(parent, geo, material, x, y, z, cast) {
    var m = new T.Mesh(geo, material);
    m.position.set(x || 0, y || 0, z || 0);
    m.castShadow = cast !== false;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /* ==================== 手绘笔触贴图 ====================
     规格：程序生成、可平铺、明度起伏 ±5%、笔触方向随机；
     草地 / 路面 / 木头 / 屋顶各一张。
     尺寸：1–2 个世界单位重复一次（由调用方设 repeat）。
     注意：贴图只负责「亮度起伏 ±5%」，颜色由材质色 / 顶点色给。
     两边都带颜色会相乘 → 饱和度翻倍（草地从 0.41 变成 0.81）。
     ==================================================== */
  function texStroke(base, kind, seed) {
    var S = 256, c = cvs(S, S), g = c.getContext('2d');
    var R = rng(seed || 7);
    base = css(base);
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    var strokes = kind === 'grass' ? 900 : (kind === 'wood' ? 260 : 420);
    for (var i = 0; i < strokes; i++) {
      // ±5% 明度
      var amt = (R() * 2 - 1) * .05;
      g.globalAlpha = .35 + R() * .4;
      g.strokeStyle = shade(base, amt);
      g.lineWidth = kind === 'grass' ? 1 + R() * 1.6 : 1.4 + R() * 2.4;
      g.lineCap = 'round';
      var x = R() * S, y = R() * S, len = kind === 'grass' ? 4 + R() * 7 : 6 + R() * 16;
      var ang = R() * Math.PI * 2;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      g.stroke();
    }
    g.globalAlpha = 1;
    return c;
  }
  // 屋顶：一排排瓦片，每排瓦颜色 ±4%
  function texRoofTiles(base, seed) {
    // 512 而不是 256：屋顶板很大，256 拉上去近看就是马赛克
    var S = 512, c = cvs(S, S), g = c.getContext('2d');
    var R = rng(seed || 13);
    base = css(base);
    // 砖缝别压太深：太深近看就是硬边马赛克
    var dark = shade(base, -.07);
    g.fillStyle = dark; g.fillRect(0, 0, S, S);
    var rows = 7, rh = S / rows, w = S / 6;
    // 整张轻微糊一下，砖与砖的交界就不是硬切了
    g.filter = 'blur(1.1px)';
    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * w / 2;
      for (var i = -1; i < 7; i++) {
        var x = i * w + off, y = r * rh;
        g.fillStyle = shade(base, (R() * 2 - 1) * .025);   // 明暗差收小
        g.beginPath();
        g.moveTo(x + 2.5, y);
        g.lineTo(x + w - 2.5, y);
        g.lineTo(x + w - 2.5, y + rh * 1.45);
        g.quadraticCurveTo(x + w / 2, y + rh * 1.8, x + 2.5, y + rh * 1.45);
        g.closePath(); g.fill();
        g.globalAlpha = .10; g.strokeStyle = dark; g.lineWidth = 2; g.stroke(); g.globalAlpha = 1;
      }
    }
    g.filter = 'none';
    return c;
  }

  /* ==================== 材质 ====================
     规格：metalness 0，roughness 0.85–0.95，不用环境反射贴图。
     ================================================== */
  var _matCache2 = {}, _texSeq = 1;
  function mat(hex, o) {
    o = o || {};
    // 同参数共用一个材质实例：整场景按材质合并的前提
    var key = hex + '|' + (o.map ? 'm' + o.map.__id : '-') + '|' + (o.rough == null ? .9 : o.rough) + '|' +
      (o.emissive == null ? '' : o.emissive) + '|' + (o.ei == null ? '' : o.ei) + '|' +
      (o.transparent ? 1 : 0) + '|' + (o.opacity == null ? 1 : o.opacity) + '|' +
      (o.vertexColors ? 1 : 0) + '|' + (o.side || 0) + '|' + (o.depthWrite === false ? 1 : 0);
    if (_matCache2[key]) return _matCache2[key];
    var m = new T.MeshStandardMaterial({
      color: hex == null ? colWhite() : srgb(hex),
      roughness: o.rough == null ? .9 : o.rough,
      metalness: 0
    });
    if (o.map) m.map = o.map;
    if (o.emissive != null) { m.emissive = srgb(o.emissive); m.emissiveIntensity = o.ei == null ? 1 : o.ei; }
    if (o.transparent) { m.transparent = true; m.opacity = o.opacity == null ? 1 : o.opacity; }
    if (o.side) m.side = o.side;
    if (o.vertexColors) m.vertexColors = true;
    if (o.depthWrite === false) m.depthWrite = false;
    _matCache2[key] = m;
    return m;
  }
  function colWhite() { return srgb(0xffffff); }
  // 草：中性笔触贴图（只给 ±5% 明度）+ 顶点色（给颜色）
  function matGrass(repeat) {
    var m = mat(0xffffff, { rough: .93, map: mkTex(texStroke('#ffffff', 'grass', 21), repeat || 21, repeat || 12), vertexColors: true });
    return m;
  }
  function matPath(repeat) { return mat(0xffffff, { rough: .93, map: mkTex(texStroke('#ffffff', 'path', 33), repeat || 12, repeat || 12), vertexColors: true }); }
  function matWood(repeat, dark) {
    return mat(0xffffff, { rough: .89, map: mkTex(texStroke(dark ? PAL.woodDark : PAL.woodLight, 'wood', 45), repeat || 3, repeat || 3), vertexColors: false });
  }
  function matRoof(hex, repeat) { return mat(0xffffff, { rough: .88, map: mkTex(texRoofTiles(hex, 51), repeat || 3, repeat || 3) }); }
  // 材质缓存：同样的颜色/粗糙度共用一个材质实例，才能整场景按材质合并成几十个网格
  var _matCache = {};
  function matFlat(hex, rough) {
    var r = rough == null ? .9 : rough;
    var key = hex + '|' + r;
    if (!_matCache[key]) _matCache[key] = mat(hex, { rough: r });
    return _matCache[key];
  }

  /* ==================== 顶点色工具 ==================== */
  // 按世界高度在三个颜色之间过渡（顶部亮 → 中部 → 底部冷）
  function tintByHeight(geo, y0, y1, cLow, cMid, cHigh) {
    var pos = geo.attributes.position;
    var arr = new Float32Array(pos.count * 3);
    var lo = srgb(cLow), mid = srgb(cMid), hi = srgb(cHigh);
    for (var i = 0; i < pos.count; i++) {
      var y = pos.getY(i);
      var t = clamp((y - y0) / Math.max(.0001, y1 - y0), 0, 1);
      var r, g, b;
      if (t < .5) { var u = t / .5; r = lerp(lo.r, mid.r, u); g = lerp(lo.g, mid.g, u); b = lerp(lo.b, mid.b, u); }
      else { var u2 = (t - .5) / .5; r = lerp(mid.r, hi.r, u2); g = lerp(mid.g, hi.g, u2); b = lerp(mid.b, hi.b, u2); }
      arr[i * 3] = r; arr[i * 3 + 1] = g; arr[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
    return geo;
  }
  function tintSolid(geo, hex) {
    var c = srgb(hex), pos = geo.attributes.position;
    var arr = new Float32Array(pos.count * 3);
    for (var i = 0; i < pos.count; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
    return geo;
  }

  /* ==================== 房子 ====================
     规格：
       屋顶厚度 = 房子宽度的 12%
       屋檐向外伸出 = 房子宽度的 15%（每一侧），檐口边缘倒圆
       烟囱 1.5 倍，顶部一圈略宽的帽沿
       窗框厚度 = 窗宽的 10%，窗台向外突出，每扇窗配木百叶（门色）
       门框厚度 = 门宽的 12%，门上方小雨棚
       墙角竖向木条，颜色比墙深 15%
       至少 2 个装饰
     ============================================== */
  function house(o) {
    o = o || {};
    var g = new T.Group();
    var W = o.w || 5.2, D = o.d || 4.4, H = o.h || 3.2, RISE = o.rise || 1.4;
    var wallHex = o.wall || PAL.wallCream;
    var roofHex = o.roof || PAL.roofBrick;
    var doorHex = o.door || PAL.doorRed;
    var R = rng(o.seed || 3);

    var roofT = W * 0.12;                 // 屋顶厚度 = 宽的 12%
    var eave = W * 0.15;                  // 屋檐伸出 = 宽的 15%
    var wallDark = mixHex(wallHex, '#3a2f26', .15);   // 墙角木条：比墙深 15%

    var mWall = mat(0xffffff, { rough: .9, map: mkTex(texStroke(wallHex, 'plaster', 61), 3, 2) });
    var mWood = matFlat(wallDark, .9);
    var mRoof = matRoof(roofHex, 3);
    var mDoor = matFlat(doorHex, .82);
    var mTrim = matFlat(PAL.fence, .86);
    var mGlass = mat(PAL.glassDay, { rough: .35, ei: .12, emissive: 0x6d8fa4 });
    var mShutter = matFlat(doorHex, .88);

    // 地基
    add(g, new T.BoxGeometry(W + .3, .34, D + .3), matFlat(0xb9b1a2, .95), 0, .17, 0);
    // 墙
    add(g, new T.BoxGeometry(W, H, D), mWall, 0, .34 + H / 2, 0);
    // 墙角的竖向木条（比墙深 15%）
    var posts = [];
    [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function (s) {
      posts.push(xf(new T.BoxGeometry(.17, H, .17), s[0] * (W / 2 - .04), .34 + H / 2, s[1] * (D / 2 - .04)));
    });
    g.add(merge(posts, mWood));

    // 屋顶：两块斜板 + 圆边檐口 + 圆脊
    var slope = Math.atan2(RISE, D / 2), len = Math.hypot(RISE, D / 2) + eave;
    var RW = W + eave * 2;
    [1, -1].forEach(function (s) {
      var slab = add(g, new T.BoxGeometry(RW, roofT, len), mRoof, 0, .34 + H + RISE / 2 + .04, s * (D / 4 + .05));
      slab.rotation.x = s * slope;
      // 檐口倒圆：半圆挂在屋面板自己的下沿（跟着一起转，不用手算坐标）
      // 檐口倒圆：这根半圆柱的轴要沿着房宽方向(X)。
      // 原来写的是 rotation.y = PI/2 —— 绕 Y 转会把轴转到 Z，
      // 整根管子就斜着戳穿屋顶，看上去像根烟囱管。
      // 改成绕自身轴(X)翻转让圆弧朝下，才是正常的檐口圆边。
      var edge = new T.Mesh(new T.CylinderGeometry(roofT / 2, roofT / 2, RW, 12, 1, false, 0, Math.PI), mRoof);
      edge.rotation.z = Math.PI / 2;
      edge.rotation.x = Math.PI / 2;
      edge.position.set(0, 0, -len / 2);
      edge.castShadow = true;
      slab.add(edge);
    });
    // 屋脊：半圆压顶
    var ridge = add(g, new T.CylinderGeometry(roofT * .62, roofT * .62, RW, 10, 1, false, 0, Math.PI), mRoof, 0, .34 + H + RISE + roofT * .3, 0);
    ridge.rotation.z = Math.PI / 2;

    // 山墙
    [-1, 1].forEach(function (s) {
      var sh = new T.Shape();
      sh.moveTo(-D / 2 - .05, 0); sh.lineTo(D / 2 + .05, 0); sh.lineTo(0, RISE); sh.closePath();
      var gg = new T.ExtrudeGeometry(sh, { depth: .12, bevelEnabled: false });
      var gm = add(g, gg, mWall, s * (W / 2 - .06), .34 + H, 0);
      gm.rotation.y = Math.PI / 2;
    });

    // 烟囱：直立的方形砖烟囱 + 顶部帽沿（方管，不是圆管）
    var chW = .66, chH = 2.1;
    var cx = W / 2 - .85, cz = -.45;
    var mChim = mat(0xffffff, { rough: .93, map: mkTex(texBrick('#9a5b3e', 71), 1, 1.6) });
    add(g, new T.BoxGeometry(chW, chH, chW), mChim, cx, .34 + H + RISE * .45 + chH / 2 - .5, cz);
    // 帽沿：比烟囱宽一圈的厚板
    add(g, new T.BoxGeometry(chW + .26, .17, chW + .26), matFlat(0xb5714e, .9), cx, .34 + H + RISE * .45 + chH - .5 + .085, cz);
    // 帽沿下压一道深色线，砖身和帽沿才分得开
    add(g, new T.BoxGeometry(chW + .1, .07, chW + .1), matFlat(0x7d452f, .92), cx, .34 + H + RISE * .45 + chH - .5 - .02, cz);

    // 门
    var dw = .95, dh = 2.0, dfr = dw * 0.12;    // 门框厚度 = 门宽的 12%
    var dgrp = new T.Group(); dgrp.position.set(0, .34, D / 2 + .04); g.add(dgrp);
    add(dgrp, new T.BoxGeometry(dw, dh, .12), mDoor, 0, dh / 2, 0);
    var dparts = [];
    [-1, 1].forEach(function (s) { dparts.push(xf(new T.BoxGeometry(dfr, dh + dfr * 2, .18), s * (dw / 2 + dfr / 2), dh / 2 + dfr / 2, .01)); });
    dparts.push(xf(new T.BoxGeometry(dw + dfr * 2, dfr, .18), 0, dh + dfr, .01));
    dgrp.add(merge(dparts, mTrim));
    add(dgrp, new T.SphereGeometry(.055, 10, 8), matFlat(0xd9b25c, .6), dw * .3, dh * .48, .1);
    // 门上的小雨棚
    var aw = new T.Group(); aw.position.set(0, dh + dfr + .38, D / 2 + .04); g.add(aw);
    var stripes = 6, sw = (dw + .5) / stripes;
    for (var k = 0; k < stripes; k++) {
      var st = add(aw, new T.BoxGeometry(sw, .1, 1.05), k % 2 ? mTrim : mRoof, -((dw + .5) / 2) + sw * (k + .5), 0, .48);
      st.rotation.x = .26;
    }
    // 两根撑杆连回墙上（不然雨棚像浮在空中）
    [-1, 1].forEach(function (sx) {
      var br = add(aw, new T.BoxGeometry(.06, .06, .78), mWood, sx * (dw / 2 + .16), -.14, .3, false);
      br.rotation.x = -.72;
    });
    // 门垫
    add(g, new T.BoxGeometry(dw + .1, .05, .6), matFlat(PAL.path4, .95), 0, .38, D / 2 + .45, false);

    // 窗（每扇配百叶 + 窗台）
    function windowUnit(x, y, z, w, h, rotY) {
      var wg = new T.Group(); wg.position.set(x, y, z); if (rotY) wg.rotation.y = rotY; g.add(wg);
      var fr = w * 0.1;                        // 窗框厚度 = 窗宽的 10%
      var fr2 = [];
      fr2.push(xf(new T.BoxGeometry(w + fr * 2, fr, .12), 0, h / 2 + fr / 2, 0));
      fr2.push(xf(new T.BoxGeometry(w + fr * 2, fr, .16), 0, -h / 2 - fr / 2, .02));
      fr2.push(xf(new T.BoxGeometry(fr, h + fr * 2, .12), -w / 2 - fr / 2, 0, 0));
      fr2.push(xf(new T.BoxGeometry(fr, h + fr * 2, .12), w / 2 + fr / 2, 0, 0));
      fr2.push(xf(new T.BoxGeometry(.05, h, .06), 0, 0, .04));
      wg.add(merge(fr2, mTrim));
      add(wg, new T.PlaneGeometry(w, h), mGlass, 0, 0, .02, false);
      // 窗台：向外突出
      add(wg, new T.BoxGeometry(w + fr * 3.4, .09, .26), mTrim, 0, -h / 2 - fr, .09);
      // 木百叶（门色）
      var sh = [];
      [-1, 1].forEach(function (s) {
        sh.push(xf(new T.BoxGeometry(w * .48, h * .94, .06), s * (w / 2 + w * .26), 0, -.02));
      });
      wg.add(merge(sh, mShutter));
      return wg;
    }
    var wy = .34 + H * .58;
    [-1.35, 1.35].forEach(function (x) { windowUnit(x, wy, D / 2 + .04, .86, 1.0); });
    windowUnit(W / 2 + .04, wy, -.4, .82, .96, Math.PI / 2);

    // —— 装饰 1：门口盆栽 ——
    var pot = new T.Group(); pot.position.set(-1.25, .34, D / 2 + .55); g.add(pot);
    add(pot, new T.CylinderGeometry(.24, .19, .34, 12), matFlat(0xc2704c, .93), 0, .17, 0);
    add(pot, new T.CylinderGeometry(.26, .26, .08, 12), matFlat(0xa85c3e, .93), 0, .32, 0);
    var shrub = [];
    for (var sb = 0; sb < 3; sb++) {
      shrub.push(xf(new T.SphereGeometry(.22 - sb * .03, 10, 8), (sb - 1) * .16, .48 + sb * .07, (sb % 2) * .08));
    }
    pot.add(merge(shrub, matFlat(PAL.leafMid, .92)));

    // —— 装饰 2：信箱 ——
    var mb = new T.Group(); mb.position.set(W / 2 + 1.1, 0, D / 2 + .4); g.add(mb);
    add(mb, new T.BoxGeometry(.13, .95, .13), matFlat(PAL.woodDark, .92), 0, .47, 0);
    add(mb, new T.BoxGeometry(.46, .34, .36), matFlat(0x4a6fa5, .84), 0, 1.12, 0);
    add(mb, new T.CylinderGeometry(.23, .23, .46, 12, 1, false, 0, Math.PI), matFlat(0x4a6fa5, .84), 0, 1.29, 0);

    // —— 装饰 3：窗下花箱 ——
    var bx = new T.Group(); bx.position.set(1.35, wy - .5 - .12, D / 2 + .18); g.add(bx);
    add(bx, new T.BoxGeometry(.95, .24, .26), matFlat(PAL.woodDark, .92), 0, 0, 0);
    var fl = [];
    for (var fq = 0; fq < 9; fq++) {
      var col = FLOWERS[Math.floor(R() * FLOWERS.length)];
      fl.push({ g: xf(new T.SphereGeometry(.085, 8, 6), (fq / 8 - .5) * .78, .16 + R() * .05, (R() - .5) * .1), c: col });
    }
    var byMat = {};
    fl.forEach(function (f) { if (!byMat[f.c]) byMat[f.c] = []; byMat[f.c].push(f.g); });
    for (var key in byMat) bx.add(merge(byMat[key], matFlat(parseInt(key, 10), .88)));

    // —— 装饰 4：门边的小灯串 ——
    var lg = new T.Group(); lg.position.set(dw / 2 + .42, dh + .5, D / 2 + .3); g.add(lg);
    add(lg, new T.BoxGeometry(.07, .07, .07), matFlat(PAL.woodDark, .9), 0, 0, 0);
    var bulb = mat(PAL.glassNight, { rough: .4, emissive: PAL.glassNight, ei: 1.5 });
    add(lg, new T.SphereGeometry(.085, 10, 8), bulb, 0, -.18, 0, false);
    return g;
  }

  /* ==================== 栅栏 ====================
     规格：立柱截面 2 倍（现 .08 → .16），柱顶圆头；横杆 1.8 倍（现 .045×.085 → .081×.153）；
     底部一圈小草丛和零星的花。
     ========================================== */
  function fence(o) {
    o = o || {};
    var g = new T.Group();
    var len = o.len || 7.5, n = o.n || Math.max(3, Math.round(len / 1.5));
    var mPost = matFlat(PAL.fence, .88);
    var R = rng(o.seed || 9);
    var posts = [], caps = [], rails = [];
    for (var i = 0; i <= n; i++) {
      var t = i / n, x = -len / 2 + len * t;
      posts.push(xf(new T.BoxGeometry(.16, .92, .16), x, .46, 0));
      caps.push(xf(new T.SphereGeometry(.085, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), x, .92, 0));
      if (i < n) {
        var mx = -len / 2 + len * (t + .5 / n), l = len / n;
        rails.push(xf(new T.BoxGeometry(l, .153, .081), mx, .68, 0));
        rails.push(xf(new T.BoxGeometry(l, .153, .081), mx, .34, 0));
      }
    }
    g.add(merge(posts, mPost));
    g.add(merge(caps, mPost));
    g.add(merge(rails, mPost));
    // 底部的草丛和零星的花
    var tufts = [], petals = [];
    for (var k = 0; k < Math.round(len * 2.4); k++) {
      var px = -len / 2 + R() * len, pz = (R() - .5) * .9;
      for (var b = 0; b < 3; b++) {
        tufts.push(xf(new T.SphereGeometry(.05, 6, 5), px + (R() - .5) * .22, .07 + R() * .05, pz + (R() - .5) * .22, 0, 0, 0, 1, 1, 1.6));
      }
    }
    g.add(merge(tufts, matFlat(PAL.grassBright, .93)));
    for (var p = 0; p < Math.round(len * .7); p++) {
      var fx = -len / 2 + R() * len, fz = (R() - .5) * .8;
      petals.push(xf(new T.SphereGeometry(.06, 8, 6), fx, .17, fz, 0, 0, 0, 1, 1, .55));
    }
    g.add(merge(petals, matFlat(FLOWERS[Math.floor(R() * FLOWERS.length)], .88)));
    return g;
  }

  /* ==================== 阔叶树 ====================
     规格：树冠 3–5 个重叠圆球（光滑法线）；树冠宽度 = 树高 0.7–0.9 倍；
     按高度上色（顶 #B5D35C / 中 #7FB04C / 底 #4E8A5A）；树干短粗、根部张开；
     30% 挂果（直径 = 树冠宽 6%）；树下 3–6 片落叶。
     ============================================== */
  function broadTree(o) {
    o = o || {};
    var g = new T.Group();
    var H = o.h || 4.4, R = rng(o.seed || 17);
    var trunkH = H * .42, trunkR = H * .085;
    var crownR = H * .38 * (o.wide || 1);       // 树冠半径 ≈ 树高 0.38 → 宽度 0.76 倍
    var mBark = matFlat(PAL.bark, .95);
    var mLeaf = mat(0xffffff, { rough: .92, vertexColors: true });

    // 树干：短而粗，根部张开
    var bark = [];
    bark.push(xf(new T.CylinderGeometry(trunkR * .78, trunkR * 1.25, trunkH, 10), 0, trunkH / 2, 0));
    for (var rb = 0; rb < 4; rb++) {
      var a = rb / 4 * Math.PI * 2 + .4;
      bark.push(xf(new T.CylinderGeometry(trunkR * .3, trunkR * .55, trunkH * .5, 7),
        Math.cos(a) * trunkR * 1.15, trunkH * .16, Math.sin(a) * trunkR * 1.15, .35 * Math.sin(a), 0, -.35 * Math.cos(a)));
    }
    g.add(merge(bark, mBark));

    // 树冠：3–5 个互相重叠的圆球（光滑法线），要能看出是几颗球拼的
    var n = 3 + Math.floor(R() * 3);
    var spheres = [], spheresInfo = [];
    var crownY = trunkH + crownR * .5;
    for (var i = 0; i < n; i++) {
      var ang = i / n * Math.PI * 2 + R() * .6;
      var rad = i === 0 ? 0 : crownR * (.52 + R() * .22);
      var rr = crownR * (i === 0 ? .78 : .54 + R() * .24);
      var yy = crownY + (i === 0 ? crownR * .22 : (R() - .35) * crownR * .85);
      spheres.push(xf(new T.SphereGeometry(rr, 18, 14),
        Math.cos(ang) * rad, yy, Math.sin(ang) * rad));
      spheresInfo.push({ x: Math.cos(ang) * rad, y: yy, z: Math.sin(ang) * rad, r: rr });
    }
    // 按高度上色：顶部 #B5D35C，中部 #7FB04C，底部 #4E8A5A
    var y0 = crownY - crownR * .95, y1 = crownY + crownR * 1.05;
    for (var s2 = 0; s2 < spheres.length; s2++) tintByHeight(spheres[s2], y0, y1, PAL.leafBot, PAL.leafMid, PAL.leafTop);
    g.add(merge(spheres, mLeaf));

    // 果子：30% 的树 —— 必须贴在某颗树冠球的表面上，不能浮在树冠外面
    if (o.fruit) {
      var fcol = o.fruit === 'orange' ? PAL.fruitOrange : PAL.fruitRed;
      var fr = [];
      for (var f = 0; f < 6; f++) {
        var si = 1 + Math.floor(R() * (spheresInfo.length - 1));    // 挂在哪颗树上
        var sp = spheresInfo[si];
        var fa = R() * Math.PI * 2, ph2 = Math.acos(2 * R() - 1);
        var dx = Math.sin(ph2) * Math.cos(fa), dy = Math.cos(ph2), dz = Math.sin(ph2) * Math.sin(fa);
        var frr = sp.r;                    // 中心正好落在球面上 → 露出半个果子
        fr.push(xf(new T.SphereGeometry(crownR * .06, 10, 8),
          sp.x + dx * frr, sp.y + dy * frr, sp.z + dz * frr));
      }
      g.add(merge(fr, matFlat(fcol, .8)));
    }
    // 落叶
    var leaves = [];
    for (var lf = 0; lf < 3 + Math.floor(R() * 4); lf++) {
      var la = R() * Math.PI * 2, lr = crownR * (.5 + R() * .9);
      leaves.push(xf(new T.CircleGeometry(.13, 7), Math.cos(la) * lr, .03, Math.sin(la) * lr, -Math.PI / 2 + (R() - .5) * .3, 0, R() * 3));
    }
    var lm = mat(0xffffff, { rough: .93, vertexColors: true, side: T.DoubleSide });
    for (var l2 = 0; l2 < leaves.length; l2++) tintSolid(leaves[l2], R() > .5 ? PAL.leafMid : PAL.grassDry);
    g.add(merge(leaves, lm));
    return g;
  }

  /* ==================== 松树 ====================
     规格：3 层叠起的圆润锥体，每层底边向外微翘，层与层之间有明显阴影分界。
     ============================================== */
  function pineTree(o) {
    o = o || {};
    var g = new T.Group();
    var H = o.h || 5.0;
    var trunkH = H * .16;
    var mBark = matFlat(PAL.bark, .95);
    var mLeaf = mat(0xffffff, { rough: .93, vertexColors: true });
    g.add(merge([xf(new T.CylinderGeometry(H * .035, H * .055, trunkH, 9), 0, trunkH / 2, 0)], mBark));
    var tiers = 3;
    var tierGeos = [];
    for (var i = 0; i < tiers; i++) {
      var t = i / tiers;
      var h = H * (.32 - t * .045), r = H * (.30 - t * .075);
      var y0 = trunkH + t * H * .27;
      // 圆润的锥：顶端圆、底边向外微翘（翘出来的裙边是层与层之间的分界）
      // 轮廓必须「从下往上」给：Lathe 的法线是按点的顺序推的，
      // 顺序反了法线就朝里，整棵树会黑掉（只有背面被照到）
      // 轮廓不能有「裙边台阶」：原来底边多一个外扩点，Lathe 转出来就是一圈凸起的环纹。
      // 现在底边平滑收到檐口，只留一条柔和的暗边。
      var pts = [];
      pts.push(new T.Vector2(r * .94, -h * .17));
      pts.push(new T.Vector2(r * 1.02, -h * .09));
      pts.push(new T.Vector2(r * .99, h * .06));
      pts.push(new T.Vector2(r * .86, h * .24));
      pts.push(new T.Vector2(r * .6, h * .54));
      pts.push(new T.Vector2(r * .3, h * .84));
      pts.push(new T.Vector2(.02, h));
      var geo = new T.LatheGeometry(pts, 16);
      geo = xf(geo, 0, y0, 0);
      // 每层自己一段高度范围：底缘压暗（层与层之间的阴影分界），
      // 大部分面积是中档绿到亮绿，整棵才不会发黑
      tintByHeight(geo, y0 - h * .26, y0 + h * .92, PAL.leafBot, PAL.leafMid, PAL.leafTop);
      tierGeos.push(geo);
    }
    g.add(merge(tierGeos, mLeaf));
    return g;
  }

  /* ==================== 灌木 ====================
     规格：2–3 个压扁的圆球，颜色同树叶三档。
     ============================================== */
  function bush(o) {
    o = o || {};
    var g = new T.Group();
    var s = o.s || 1, R = rng(o.seed || 23);
    var n = 2 + Math.floor(R() * 2);
    var geos = [];
    for (var i = 0; i < n; i++) {
      var r = (.34 + R() * .18) * s;
      var a = i / n * Math.PI * 2 + R();
      var geo = xf(new T.SphereGeometry(r, 14, 10), Math.cos(a) * .28 * s, r * .72, Math.sin(a) * .28 * s, 0, 0, 0, 1, .72, 1);
      tintByHeight(geo, 0, r * 1.5, PAL.leafBot, PAL.leafMid, PAL.leafTop);
      geos.push(geo);
    }
    g.add(merge(geos, mat(0xffffff, { rough: .93, vertexColors: true })));
    return g;
  }

  /* ==================== 花 ====================
     规格：成团，每团 3–7 朵，同一团最多 2 种颜色；花茎短，花头是圆片或小球。
     ============================================== */
  function flowerCluster(o) {
    o = o || {};
    var g = new T.Group();
    var R = rng(o.seed || 29);
    var n = o.n || 3 + Math.floor(R() * 5);
    var c1 = o.c1 || FLOWERS[Math.floor(R() * FLOWERS.length)];
    var c2 = o.c2 || FLOWERS[Math.floor(R() * FLOWERS.length)];
    var stems = [], heads = {}, centers = [];
    for (var i = 0; i < n; i++) {
      var a = R() * Math.PI * 2, r = R() * (o.spread || .55);
      var x = Math.cos(a) * r, z = Math.sin(a) * r;
      var h = .13 + R() * .09;
      stems.push(xf(new T.CylinderGeometry(.014, .02, h, 5), x, h / 2, z));
      var pr = .030 + R() * .016;
      flowerHead(x, z, h, pr, .38 + R() * .24, R, [c1, c2], heads, centers);
    }
    g.add(merge(stems, matFlat(PAL.leafMid, .93)));
    for (var k in heads) g.add(merge(heads[k], matFlat(parseInt(k, 10), .88)));
    g.add(merge(centers, matFlat(PAL.flowerYellow, .82)));
    return g;
  }

  /* ==================== 小草丛 ====================
     规格：每簇 5–8 片圆头叶片，颜色比所在草地亮 10%。
     ============================================== */
  function grassTuft(o) {
    o = o || {};
    var g = new T.Group();
    var R = rng(o.seed || 31);
    var n = 5 + Math.floor(R() * 4);
    var geos = [];
    for (var i = 0; i < n; i++) {
      var a = R() * Math.PI * 2, r = R() * .12;
      geos.push(xf(new T.SphereGeometry(.045, 6, 5), Math.cos(a) * r, .07 + R() * .07, Math.sin(a) * r,
        0, 0, 0, 1, 1, 2.4));
    }
    g.add(merge(geos, matFlat(shade(PAL.grassBright, .1), .93)));
    return g;
  }

  /* ==================== 路 ====================
     规格：不规则圆角石块铺成，每块石头在 4 个石块色里随机，石缝 #8E7A5E；
     边缘不是直线（轻微波浪），边缘长小草；路比草地亮约 15%。
     ============================================== */
  function pathStrip(o) {
    o = o || {};
    var g = new T.Group();
    var x1 = o.x1, z1 = o.z1, x2 = o.x2, z2 = o.z2, w = o.w || 2.6;
    var R = rng(o.seed || 37);
    var len = Math.hypot(x2 - x1, z2 - z1), ang = Math.atan2(x2 - x1, z2 - z1);
    var cols = [PAL.path, PAL.path2, PAL.path3, PAL.path4];
    // 石缝底（比石块暗），做得比石头范围小一点，别露出方角
    var strip = new T.PlaneGeometry(w - 1.0, len - .3);
    strip.rotateX(-Math.PI / 2);
    strip = xf(strip, (x1 + x2) / 2, .015, (z1 + z2) / 2, 0, ang, 0);
    tintSolid(strip, PAL.pathSeam);
    g.add(merge([strip], mat(0xffffff, { rough: .94, vertexColors: true }), false));
    // 石块：圆角、不规则、盖住石缝
    var stones = [];
    var step = .42;
    var n = Math.max(2, Math.round(len / step));
    for (var i = 0; i <= n; i++) {
      var t = i / n, px = lerp(x1, x2, t), pz = lerp(z1, z2, t);
      var wob = Math.sin(t * Math.PI * 3.1 + 1.2) * .34 + Math.sin(t * Math.PI * 6.7) * .14;
      var hw = w / 2 + wob;
      // 一排 2–3 块，横着铺
      var per = 2 + Math.floor(R() * 2);
      for (var q = 0; q < per; q++) {
        var off = (q + .5) / per - .5;
        var sw = w / per * .52 + R() * .16;
        // 石块要嵌进地里：圆柱高 .2，中心压到 -.05，只露出顶面 .05
        var sg = new T.CylinderGeometry(sw * .62, sw * .58, .2, 8);
        sg = xf(sg, px + Math.cos(ang) * off * hw + (R() - .5) * .12, -.05 + R() * .015,
          pz - Math.sin(ang) * off * hw + (R() - .5) * .12, 0, R() * 3, 0, 1, 1, .72 + R() * .45);
        tintSolid(sg, cols[Math.floor(R() * cols.length)]);
        stones.push(sg);
      }
    }
    g.add(merge(stones, mat(0xffffff, { rough: .93, vertexColors: true })));
    // 边缘的小草
    var tufts = [];
    for (var e = 0; e < Math.round(len * 1.4); e++) {
      var te = R(), tx = lerp(x1, x2, te), tz = lerp(z1, z2, te);
      var wob2 = Math.sin(te * Math.PI * 3.1 + 1.2) * .34 + Math.sin(te * Math.PI * 6.7) * .14;
      var side = R() > .5 ? 1 : -1;
      var hw2 = w / 2 + wob2 + .12;
      tufts.push(xf(new T.SphereGeometry(.05, 6, 5),
        tx + Math.cos(ang) * hw2 * side, .07, tz - Math.sin(ang) * hw2 * side, 0, 0, 0, 1, 1, 1.8));
    }
    g.add(merge(tufts, matFlat(shade(PAL.grassBright, .08), .93)));
    return g;
  }

  /* ==================== 农田 ====================
     规格：保留现在的下沉和木框；木框改成粗圆木，角上有木桩；
     土垄要有明暗（垄顶 #A4704C，垄沟 #6B4330）；麦子顶部加一点亮黄高光；
     田边放一个稻草人或一个木桶。
     ============================================== */
  function farmPlot(o) {
    o = o || {};
    var g = new T.Group();
    var W = o.w || 9, D = o.d || 6.5, R = rng(o.seed || 41);
    var mLog = mat(0xffffff, { rough: .9, map: mkTex(texStroke(PAL.woodLight, 'wood', 71), 2, 1) });
    var mSoil = matFlat(PAL.soil, .96);
    var mRidge = matFlat(PAL.soilTop, .96);
    var mFurrow = matFlat(PAL.soilFurrow, .96);

    // 下沉：田面比四周草地低 0.10（草皮在田底下沉过 0.22）
    var TOP = -.10;
    // 田底（垄沟色）
    var bed = new T.BoxGeometry(W, .1, D);
    bed = xf(bed, 0, TOP - .05, 0);
    g.add(add(g, bed, mFurrow));
    // 土垄：几道，垄顶亮、垄沟暗
    var rows = 4;
    for (var i = 0; i < rows; i++) {
      var z = -D / 2 + D / rows * (i + .5);
      var rg = new T.BoxGeometry(W - .3, .16, D / rows * .52);
      rg = xf(rg, 0, TOP + .04, z);
      g.add(add(g, rg, mRidge));
    }
    // 木框：粗圆木 + 角上的木桩
    var logs = [], posts = [];
    var lr = .17;
    [[0, -D / 2 - lr], [0, D / 2 + lr]].forEach(function (p) {
      logs.push(xf(new T.CylinderGeometry(lr, lr, W + lr * 2 + .3, 10), 0, TOP + .06, p[1], 0, 0, Math.PI / 2));
    });
    [[-W / 2 - lr, 0], [W / 2 + lr, 0]].forEach(function (p) {
      logs.push(xf(new T.CylinderGeometry(lr, lr, D + lr * 2 + .3, 10), p[0], TOP + .06, 0, Math.PI / 2, 0, 0));
    });
    [[-W / 2 - lr, -D / 2 - lr], [W / 2 + lr, -D / 2 - lr], [-W / 2 - lr, D / 2 + lr], [W / 2 + lr, D / 2 + lr]].forEach(function (p) {
      posts.push(xf(new T.CylinderGeometry(lr * 1.35, lr * 1.5, .8, 10), p[0], TOP + .28, p[1]));
      posts.push(xf(new T.SphereGeometry(lr * 1.35, 10, 8), p[0], TOP + .68, p[1]));
    });
    g.add(merge(logs, mLog));
    g.add(merge(posts, matFlat(PAL.woodDark, .92)));
    // 麦子（顶部一点亮黄高光）
    var mWheat = mat(0xffffff, { rough: .88, vertexColors: true, side: T.DoubleSide });
    var blades = [], tips = [];
    var band = D / rows * .78;         // 每垄散开的宽度
    if (o.crop === 'veg') {
      // 菜地：一垄垄圆滚滚的菜球 + 几根插杆的番茄（跟前两块麦田拉开区别）
      var heads = [], pods = [], stakes = [];
      for (var vr = 0; vr < rows; vr++) {
        var zv = -D / 2 + D / rows * (vr + .5);
        var cnt = Math.max(8, Math.round((W - .8) / .42));
        for (var vb = 0; vb < cnt; vb++) {
          var vx = -W / 2 + .4 + (W - .8) * (vb / Math.max(1, cnt - 1)) + (R() - .5) * .16;
          var hd = new T.SphereGeometry(.19 + R() * .07, 8, 6);
          hd = xf(hd, vx, TOP + .12, zv + (R() - .5) * band * .7, 0, R() * 3, 0, 1, .82, 1);
          tintSolid(hd, R() > .55 ? PAL.leafMid : mixHex(PAL.leafMid, PAL.leafTop, .45));
          heads.push(hd);
          if (R() > .74) {
            var stk = new T.CylinderGeometry(.022, .03, .78, 5);
            stakes.push(xf(stk, vx + .17, TOP + .44, zv + (R() - .5) * band * .5));
            var pod = new T.SphereGeometry(.075, 7, 5);
            pods.push(xf(pod, vx + .17, TOP + .74, zv, 0, 0, 0, 1, 1, .92));
          }
        }
      }
      g.add(merge(heads, mat(0xffffff, { rough: .9, vertexColors: true })));
      g.add(merge(pods, matFlat(0xd94a35, .78)));
      g.add(merge(stakes, matFlat(PAL.woodLight, .9)));
    } else {
    // 一根麦秆 = 两片交叉的锥形叶（正面背面都有一片，不会一半黑一半亮）
    function bladeGeo(h, w) {
      var g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(new Float32Array([
        -w / 2, 0, 0, w / 2, 0, 0, 0, h, 0
      ]), 3));
      g.setAttribute('uv', new T.BufferAttribute(new Float32Array([0, 0, 1, 0, .5, 1]), 2));
      g.setAttribute('normal', new T.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
      return g;
    }
    for (var rr2 = 0; rr2 < rows; rr2++) {
      var z2 = -D / 2 + D / rows * (rr2 + .5);
      for (var b = 0; b < 90; b++) {
        var bx = -W / 2 + .3 + (W - .6) * (b / 89) + (R() - .5) * .2;
        var bz = z2 + (R() - .5) * band;
        var h = .46 + R() * .26;
        var w = .075 + R() * .02;
        var rot = R() * 3;
        var c = R() > .5 ? PAL.wheat : PAL.wheat2;
        var b1 = xf(bladeGeo(h, w), bx, TOP + .07, bz, 0, rot, 0);
        var b2 = xf(bladeGeo(h, w), bx, TOP + .07, bz, 0, rot + Math.PI / 2, 0);
        tintSolid(b1, c); tintSolid(b2, c);
        blades.push(b1, b2);
        // 麦穗：长在叶尖上（不是浮在空中）
        if (R() > .45) {
          var tp = new T.SphereGeometry(.028, 6, 5);
          tp = xf(tp, bx, TOP + .07 + h * .93, bz, 0, 0, 0, .85, 1, 2.1);
          tintSolid(tp, 0xf4dd8e);
          tips.push(tp);
        }
      }
    }
    g.add(merge(blades, mWheat));
    g.add(merge(tips, mat(0xffffff, { rough: .86, vertexColors: true })));
    // 每垄脚下一条矮矮的麦色底：整块地看过去是金色的面，不是一排棍子
    var mats = [];
    for (var rm = 0; rm < rows; rm++) {
      var zm = -D / 2 + D / rows * (rm + .5);
      var mg = new T.BoxGeometry(W - .35, .2, band * .95);
      mg = xf(mg, 0, TOP + .02, zm);
      tintSolid(mg, PAL.wheat2);
      mats.push(mg);
    }
    g.add(merge(mats, mat(0xffffff, { rough: .92, vertexColors: true })));
    }
    // 田边的木桶
    var bar = new T.Group(); bar.position.set(W / 2 + .9, TOP + .05, D / 2 + .4); g.add(bar);
    add(bar, new T.CylinderGeometry(.3, .27, .58, 14), matFlat(PAL.woodDark, .9), 0, .29, 0);
    add(bar, new T.TorusGeometry(.305, .03, 6, 16), matFlat(0x6b533a, .9), 0, .12, 0).rotation.x = Math.PI / 2;
    add(bar, new T.TorusGeometry(.305, .03, 6, 16), matFlat(0x6b533a, .9), 0, .46, 0).rotation.x = Math.PI / 2;
    return g;
  }

  /* ==================== 水和岸边 ====================
     规格：水面近岸 #7FD6D0 → 远处 #2F7FB8；岸边一圈白色浪花（宽度不均匀 + 泡沫小圆点）；
     沙滩近水一条宽 2–3 单位的湿沙带；石头是圆润的鹅卵石。
     ============================================== */
  function shore(o) {
    o = o || {};
    var g = new T.Group();
    var R = rng(o.seed || 53);
    var zA = o.z0 == null ? 14.4 : o.z0, zB = o.z1 == null ? 46 : o.z1;
    var zEdge = Math.max(zA, zB);                    // 水边（离草地近的那条）
    var x0 = o.x0 == null ? -40 : o.x0, x1 = o.x1 == null ? 40 : o.x1;
    var waterY = o.waterY == null ? -.42 : o.waterY;

    // 水面：近岸浅青 → 远处深蓝
    // 注意：平面几何的高必须是正数，z1 给负数（往远处）时要用绝对值
    var seg = 26;
    var cz = (zA + zB) / 2, dz = Math.abs(zB - zA);
    var wgeo = new T.PlaneGeometry(x1 - x0, dz, 18, seg);
    wgeo.rotateX(-Math.PI / 2);
    var pos = wgeo.attributes.position, arr = new Float32Array(pos.count * 3);
    var near = srgb(PAL.waterNear), far = srgb(PAL.waterFar);
    for (var i = 0; i < pos.count; i++) {
      var wz = pos.getZ(i) + cz;          // 平面本身是居中的，要加回中心偏移
      var t = clamp(Math.abs(wz - zEdge) / 16, 0, 1);   // 离水边越远越深
      arr[i * 3] = lerp(near.r, far.r, t);
      arr[i * 3 + 1] = lerp(near.g, far.g, t);
      arr[i * 3 + 2] = lerp(near.b, far.b, t);
    }
    wgeo.setAttribute('color', new T.BufferAttribute(arr, 3));
    var wm = mat(0xffffff, { rough: .34, vertexColors: true, transparent: true, opacity: .93, depthWrite: false });
    var water = add(g, wgeo, wm, (x0 + x1) / 2, waterY, cz, false);
    water.renderOrder = 1;

    // 浪花：一圈宽度不均匀的白带 + 泡沫小圆点
    var foam = [], dots = [];
    var fn = 90;
    for (var f = 0; f < fn; f++) {
      var t2 = f / fn;
      var px = lerp(x0, x1, t2);
      var wob = Math.sin(t2 * Math.PI * 7.3) * .5 + Math.sin(t2 * Math.PI * 15.1) * .22;
      var wdt = 1.05 + (Math.sin(t2 * Math.PI * 5.7 + 1) * .5 + .5) * 1.35;   // 宽度不均匀（斜视下太窄会看不见）
      var fg = new T.PlaneGeometry((x1 - x0) / fn * 1.25, wdt);
      fg.rotateX(-Math.PI / 2);
      fg = xf(fg, px, waterY + .015, zEdge + wob + wdt * .2);
      tintSolid(fg, PAL.foam);
      foam.push(fg);
      if (R() > .2) {
        var dg = new T.SphereGeometry(.07 + R() * .1, 8, 6);
        dg = xf(dg, px + (R() - .5) * .6, waterY + .03, zEdge + wob + (R() - .5) * 1.1, 0, 0, 0, 1, 1, .4);
        tintSolid(dg, PAL.foam);
        dots.push(dg);
      }
    }
    // 浪花必须画在水面之后：水面 renderOrder=1 是半透明的，
    // 泡沫若排在前面会被水盖掉（只剩 7% 可见，等于没有）
    // 注意：merge() 返回的是 Mesh，不能再套一层 add()（add() 第一个参数要几何体）
    var foamMesh = merge(foam.concat(dots),
      mat(0xffffff, { rough: .7, vertexColors: true, transparent: true, opacity: .88, depthWrite: false }), false);
    foamMesh.renderOrder = 2;
    g.add(foamMesh);
    return g;
  }

  /* ==================== 鹅卵石 ==================== */
  function pebble(x, z, r, seed) {
    var R = rng(seed || 5);
    var geo = new T.SphereGeometry(r, 12, 9);
    geo = xf(geo, 0, 0, 0, R(), R(), R(), 1, .55 + R() * .2, .8 + R() * .3);
    return xf(geo, x, r * .42, z);
  }


  /* ==================== 砖墙贴图（烟囱用） ==================== */
  function texBrick(base, seed) {
    var S = 128, c = cvs(S, S), g = c.getContext('2d');
    var R = rng(seed || 71);
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    var rows = 5, rh = S / rows, cols = 3;
    for (var r = 0; r < rows; r++) {
      var y = r * rh;
      g.fillStyle = 'rgba(0,0,0,.16)';
      g.fillRect(0, y + rh - 2.5, S, 2.5);
      var off = (r % 2) * .5;
      for (var ci = -1; ci <= cols; ci++) {
        g.fillRect((ci + off) * (S / cols), y, 2.5, rh);
      }
    }
    for (var i = 0; i < 300; i++) {
      g.fillStyle = 'rgba(255,255,255,' + (R() * .06).toFixed(3) + ')';
      g.fillRect(R() * S, R() * S, 3 + R() * 9, 2 + R() * 5);
    }
    return c;
  }

  /* ==================== 风车 ==================== */
  function windmill(o) {
    o = o || {};
    var g = new T.Group();
    var h = o.h || 5.6;
    var mWall = mat(0xffffff, { rough: .9, map: mkTex(texStroke(PAL.wallCream, 'plaster', 61), 2, 2) });
    var mWood = matFlat(PAL.woodDark, .9);
    var mRoof = matRoof(PAL.roofBrick, 2);
    var mSail = matFlat(PAL.fence, .92);
    // 塔身：下粗上细
    add(g, new T.CylinderGeometry(h * .12, h * .19, h * .8, 14), mWall, 0, h * .4, 0);
    // 顶部锥帽
    add(g, new T.ConeGeometry(h * .16, h * .2, 14), mRoof, 0, h * .9, 0);
    // 门 + 窗
    add(g, new T.BoxGeometry(.52, .88, .14), matFlat(PAL.doorTeal, .85), 0, .44, h * .185);
    add(g, new T.SphereGeometry(.17, 10, 8), matFlat(PAL.glassDay, .4), h * .1, h * .58, h * .1);
    add(g, new T.SphereGeometry(.15, 10, 8), matFlat(PAL.glassDay, .4), -h * .1, h * .5, h * .1);
    // 风叶：十字骨架 + 扇形叶片
    var bl = new T.Group(); bl.position.set(0, h * .66, h * .16); bl.rotation.y = o.rot == null ? .35 : o.rot; g.add(bl);
    var hub = add(bl, new T.CylinderGeometry(.15, .15, .34, 10), mWood, 0, 0, 0);
    hub.rotation.x = Math.PI / 2;
    for (var i = 0; i < 4; i++) {
      var arm = new T.Group(); arm.rotation.z = i * Math.PI / 2; bl.add(arm);
      add(arm, new T.BoxGeometry(.09, h * .4, .07), mWood, 0, h * .18, 0);
      var sh = new T.Shape();
      sh.moveTo(.04, h * .04); sh.lineTo(.42, h * .1); sh.lineTo(.42, h * .32); sh.lineTo(.04, h * .26); sh.closePath();
      var sg = new T.ExtrudeGeometry(sh, { depth: .05, bevelEnabled: false });
      add(arm, sg, mSail, 0, 0, .02);
    }
    return g;
  }

  /* ==================== 长椅 ==================== */
  function bench(o) {
    CNT.bench = (CNT.bench || 0) + 1;
    o = o || {};
    var g = new T.Group();
    var L = o.len || 2.2;
    var mWood = matFlat(PAL.woodLight, .88);
    var mDark = matFlat(PAL.woodDark, .9);
    var seats = [], backs = [], legs = [];
    for (var i = 0; i < 3; i++) seats.push(xf(new T.BoxGeometry(L, .07, .15), 0, .46, -.17 + i * .17));
    for (var j = 0; j < 2; j++) backs.push(xf(new T.BoxGeometry(L, .13, .06), 0, .7 + j * .16, -.25));
    [-1, 1].forEach(function (s) {
      legs.push(xf(new T.BoxGeometry(.09, .46, .09), s * (L / 2 - .17), .23, -.19));
      legs.push(xf(new T.BoxGeometry(.09, .46, .09), s * (L / 2 - .17), .23, .15));
      legs.push(xf(new T.BoxGeometry(.09, .48, .09), s * (L / 2 - .17), .64, -.26));
    });
    g.add(merge(seats, mWood));
    g.add(merge(backs, mWood));
    g.add(merge(legs, mDark));
    return g;
  }

  /* ==================== 木桶 / 木箱 ==================== */
  function barrel(o) {
    CNT.barrel = (CNT.barrel || 0) + 1;
    o = o || {};
    var g = new T.Group();
    var r = o.r || .3, hh = o.h || .58;
    add(g, new T.CylinderGeometry(r, r * .9, hh, 14), matFlat(PAL.woodLight, .9), 0, hh / 2, 0);
    var hoops = [];
    [.12, .46].forEach(function (t) {
      var tg = new T.TorusGeometry(r * (t < .3 ? 1.02 : .93), .028, 6, 16);
      hoops.push(xf(tg, 0, hh * t, 0, Math.PI / 2, 0, 0));
    });
    g.add(merge(hoops, matFlat(0x6b533a, .9)));
    add(g, new T.CylinderGeometry(r * .94, r * .94, .05, 14), matFlat(PAL.woodDark, .9), 0, hh - .01, 0);
    return g;
  }
  function crate(o) {
    CNT.crate = (CNT.crate || 0) + 1;
    o = o || {};
    var g = new T.Group();
    var s = o.s || .62;
    var mWood = matFlat(PAL.woodLight, .9);
    var mDark = matFlat(PAL.woodDark, .92);
    add(g, new T.BoxGeometry(s, s * .86, s), mWood, 0, s * .43, 0);
    var edges = [];
    [[0, s * .43, s * .44], [0, s * .43, -s * .44]].forEach(function (p) {
      edges.push(xf(new T.BoxGeometry(s * 1.04, .07, .07), p[0], p[1], p[2]));
    });
    [[s * .46, 0], [-s * .46, 0]].forEach(function (p) {
      edges.push(xf(new T.BoxGeometry(.07, .07, s * 1.04), p[0], s * .43, p[1]));
    });
    g.add(merge(edges, mDark));
    return g;
  }

  /* ==================== 晾衣绳 ==================== */
  function clothesline(o) {
    CNT.clothesline = (CNT.clothesline || 0) + 1;
    o = o || {};
    var g = new T.Group();
    var L = o.len || 4.2;
    var mWood = matFlat(PAL.woodDark, .9);
    var mRope = matFlat(0xd9c7a4, .95);
    [-1, 1].forEach(function (s) {
      add(g, new T.CylinderGeometry(.07, .09, 1.75, 8), mWood, s * L / 2, .87, 0);
    });
    add(g, new T.CylinderGeometry(.022, .022, L, 6), mRope, 0, 1.66, 0).rotation.z = Math.PI / 2;
    var cols = [PAL.flowerWhite, PAL.flowerPink, PAL.flowerBlue, PAL.flowerYellow, PAL.flowerCoral];
    var R = rng(o.seed || 83);
    for (var i = 0; i < 5; i++) {
      var x = -L / 2 + L * (i + .5) / 5;
      var cl = new T.PlaneGeometry(.4, .5 + R() * .16);
      cl = xf(cl, x, 1.4, 0);
      tintSolid(cl, cols[i % cols.length]);
      g.add(merge([cl], mat(0xffffff, { rough: .95, vertexColors: true, side: T.DoubleSide })));
    }
    return g;
  }

  /* ==================== 路牌 ==================== */
  function signpost(o) {
    CNT.signpost = (CNT.signpost || 0) + 1;
    o = o || {};
    var g = new T.Group();
    var mWood = matFlat(PAL.woodDark, .9);
    add(g, new T.CylinderGeometry(.07, .09, 1.5, 8), mWood, 0, .75, 0);
    var sh = new T.Shape();
    sh.moveTo(-.42, 0); sh.lineTo(.42, 0); sh.lineTo(.42, .26); sh.lineTo(.58, .13); sh.lineTo(.42, 0);
    sh.closePath();
    var board = new T.ExtrudeGeometry(sh, { depth: .07, bevelEnabled: false });
    tintSolid(board, o.color || PAL.woodLight);
    var m = add(g, board, mat(0xffffff, { rough: .9, vertexColors: true }), 0, 1.35, 0);
    m.rotation.y = Math.PI / 2;
    return g;
  }

  /* ==================== 路灯 ==================== */
  function lampPost(o) {
    CNT.lampPost = (CNT.lampPost || 0) + 1;
    o = o || {};
    var g = new T.Group();
    var h = o.h || 2.1;
    var mWood = matFlat(PAL.woodDark, .9);
    add(g, new T.CylinderGeometry(.055, .075, h, 8), mWood, 0, h / 2, 0);
    var bulb = mat(PAL.glassNight, { rough: .35, emissive: PAL.glassNight, ei: 1.6 });
    add(g, new T.BoxGeometry(.26, .3, .26), bulb, 0, h + .13, 0);
    add(g, new T.ConeGeometry(.24, .16, 4), matFlat(0x6b533a, .9), 0, h + .36, 0);
    return g;
  }

  /* ==================== 木柴堆 ==================== */
  function firewood(o) {
    o = o || {};
    var g = new T.Group();
    var R = rng(o.seed || 91);
    var rows = o.rows || 3, per = o.per || 5;
    var logs = [];
    for (var r = 0; r < rows; r++) {
      for (var i = 0; i < per; i++) {
        if (r === rows - 1 && i >= per - 2) continue;
        var lg = new T.CylinderGeometry(.09, .09, .62, 8);
        lg = xf(lg, (i - (per - 1) / 2) * .195 + (r % 2) * .09, .1 + r * .17, (R() - .5) * .06,
          Math.PI / 2 + (R() - .5) * .1, 0, (R() - .5) * .12);
        tintSolid(lg, R() > .5 ? PAL.woodLight : PAL.woodDark);
        logs.push(lg);
      }
    }
    g.add(merge(logs, mat(0xffffff, { rough: .92, vertexColors: true })));
    return g;
  }

  /* ==================== 稻草人 ==================== */
  function scarecrow(o) {
    o = o || {};
    var g = new T.Group();
    var R = rng(o.seed || 89);
    var mWood = matFlat(PAL.woodDark, .9);
    var mCloth = matFlat(PAL.flowerCoral, .93);
    add(g, new T.CylinderGeometry(.05, .06, 1.9, 8), mWood, 0, .95, 0);
    add(g, new T.CylinderGeometry(.04, .04, 1.25, 6), mWood, 0, 1.32, 0).rotation.z = Math.PI / 2;
    add(g, new T.SphereGeometry(.26, 12, 10), matFlat(0xe8c98a, .9), 0, 1.92, 0);
    add(g, new T.CylinderGeometry(.34, .34, .05, 12), matFlat(PAL.wheat2, .9), 0, 2.12, 0);
    add(g, new T.ConeGeometry(.26, .2, 12), matFlat(PAL.wheat2, .9), 0, 2.22, 0);
    add(g, new T.BoxGeometry(.5, .62, .3), mCloth, 0, 1.3, .02);
    var straw = [];
    for (var i = 0; i < 7; i++) {
      straw.push(xf(new T.CylinderGeometry(.02, .015, .3, 5), -.62 + (R() - .5) * .1, 1.28, (R() - .5) * .12, 0, 0, (R() - .5) * .5));
    }
    g.add(merge(straw, matFlat(PAL.wheat, .9)));
    return g;
  }

  /* ==================== 浇水壶 / 小锄头 ==================== */
  function wateringCan(o) {
    CNT.wateringCan = (CNT.wateringCan || 0) + 1;
    o = o || {};
    var g = new T.Group();
    var m = matFlat(0x6f9ec4, .8);
    add(g, new T.CylinderGeometry(.22, .24, .3, 12), m, 0, .15, 0);
    add(g, new T.CylinderGeometry(.05, .07, .34, 8), m, .26, .22, 0).rotation.z = -.85;
    add(g, new T.TorusGeometry(.13, .028, 6, 14, Math.PI), matFlat(0x6f9ec4, .8), -.1, .3, 0);
    return g;
  }
  function hoe(o) {
    CNT.hoe = (CNT.hoe || 0) + 1;
    o = o || {};
    var g = new T.Group();
    add(g, new T.CylinderGeometry(.028, .028, .85, 6), matFlat(PAL.woodLight, .9), 0, .42, 0).rotation.z = .5;
    add(g, new T.BoxGeometry(.26, .05, .09), matFlat(0x8a94a0, .7), -.28, .78, 0);
    return g;
  }

  /* ==================== 贝壳 / 浮木 / 小码头 / 小船 ==================== */
  function shell(o) {
    o = o || {};
    var g = new T.Group();
    var s = o.s || .16;
    var sh = new T.Shape();
    sh.moveTo(-s, 0); sh.lineTo(s, 0); sh.lineTo(s * .2, s * 1.5); sh.closePath();
    var geo = new T.ExtrudeGeometry(sh, { depth: s * .5, bevelEnabled: true, bevelSize: s * .18, bevelThickness: s * .18, bevelSegments: 2 });
    geo = xf(geo, 0, 0, -s * .25, -Math.PI / 2, 0, 0);
    tintSolid(geo, o.color || PAL.flowerCoral);
    g.add(merge([geo], mat(0xffffff, { rough: .55, vertexColors: true })));
    return g;
  }
  function driftwood(o) {
    o = o || {};
    var g = new T.Group();
    var R = rng(o.seed || 97);
    var len = o.len || 1.5;
    var geo = new T.CylinderGeometry(.1, .14, len, 7);
    geo = xf(geo, 0, .12, 0, 0, 0, Math.PI / 2 + (R() - .5) * .2);
    tintSolid(geo, 0xbfae94);
    g.add(merge([geo], mat(0xffffff, { rough: .95, vertexColors: true })));
    return g;
  }
  function dock(o) {
    o = o || {};
    var g = new T.Group();
    var L = o.len || 3.2, W = o.w || 1.5;
    var mWood = matFlat(PAL.woodDark, .9);
    var planks = [];
    var n = Math.round(L / .34);
    for (var i = 0; i < n; i++) {
      planks.push(xf(new T.BoxGeometry(L / n * .82, .07, W), -L / 2 + L * (i + .5) / n, .22, 0));
    }
    g.add(merge(planks, matFlat(PAL.woodLight, .9)));
    var posts = [];
    [-1, 1].forEach(function (s) {
      posts.push(xf(new T.CylinderGeometry(.09, .11, 1.3, 8), s * (L / 2 - .25), .1, W / 2 - .12));
      posts.push(xf(new T.CylinderGeometry(.09, .11, 1.3, 8), s * (L / 2 - .25), .1, -W / 2 + .12));
      posts.push(xf(new T.CylinderGeometry(.09, .11, 1.5, 8), s * (L / 2 - .25), .2, 0));
    });
    g.add(merge(posts, mWood));
    return g;
  }
  function boat(o) {
    o = o || {};
    var g = new T.Group();
    var L = o.len || 1.9, W = o.w || .85;
    var hull = new T.SphereGeometry(.5, 14, 10);
    hull = xf(hull, 0, 0, 0, 0, 0, 0, L, .55, W);
    tintSolid(hull, o.color || PAL.doorRed);
    g.add(merge([hull], mat(0xffffff, { rough: .82, vertexColors: true })));
    var benchs = [];
    benchs.push(xf(new T.BoxGeometry(.12, .07, W * .8), -L * .2, .16, 0));
    benchs.push(xf(new T.BoxGeometry(.12, .07, W * .8), L * .2, .16, 0));
    g.add(merge(benchs, matFlat(PAL.woodLight, .9)));
    return g;
  }

  /* ==================== 三叶草 / 小石子 ==================== */
  function cloverPatch(o) {
    o = o || {};
    var g = new T.Group();
    var R = rng(o.seed || 103);
    var n = o.n || 5 + Math.floor(R() * 4);
    var leaves = [];
    for (var i = 0; i < n; i++) {
      var a = R() * Math.PI * 2, r = R() * .2;
      var lf = new T.CircleGeometry(.075, 7);
      lf = xf(lf, Math.cos(a) * r, .02, Math.sin(a) * r, -Math.PI / 2, 0, R() * 3);
      tintSolid(lf, PAL.leafMid);
      leaves.push(lf);
    }
    g.add(merge(leaves, mat(0xffffff, { rough: .93, vertexColors: true, side: T.DoubleSide })));
    return g;
  }

  /* ==================== 磨损的浅土色地面 ==================== */
  function wornSoil(o) {
    o = o || {};
    var g = new T.Group();
    var R = rng(o.seed || 107);
    var n = o.n || 5;
    var parts = [];
    for (var i = 0; i < n; i++) {
      var r = (o.r || .8) * (.6 + R() * .6);
      var c = new T.CircleGeometry(r, 12);
      c = xf(c, (R() - .5) * r, .012 + i * .001, (R() - .5) * r, -Math.PI / 2, 0, R() * 3, 1, 1, .7 + R() * .5);
      tintSolid(c, o.color || PAL.path4);
      parts.push(c);
    }
    g.add(merge(parts, mat(0xffffff, { rough: .96, vertexColors: true, side: T.DoubleSide })));
    return g;
  }

  /* ==================== 接触阴影（让东西的底部陷进地里） ==================== */
  var _blobTex = null;
  function blobTex() {
    if (_blobTex) return _blobTex;
    var S = 64, c = cvs(S, S), g = c.getContext('2d');
    var grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    grd.addColorStop(0, 'rgba(255,255,255,.62)');
    grd.addColorStop(.45, 'rgba(255,255,255,.34)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
    _blobTex = new T.CanvasTexture(c);
    _blobTex.encoding = T.sRGBEncoding;
    return _blobTex;
  }
  var _shadowMat = null;
  function contactShadow(r, opacity) {
    var geo = new T.CircleGeometry(r, 18);
    geo.rotateX(-Math.PI / 2);
    if (!_shadowMat) {
      _shadowMat = new T.MeshBasicMaterial({
        map: blobTex(), color: new T.Color(0x30402c),
        transparent: true, opacity: .5, depthWrite: false
      });
    }
    var mesh = new T.Mesh(geo, _shadowMat);
    mesh.renderOrder = 2;
    return mesh;
  }


  /* ==================== 成片的灌木（合成一个网格） ==================== */
  function bushField(o) {
    o = o || {};
    var R = rng(o.seed || 23);
    var geos = [];
    for (var i = 0; i < (o.n || 10); i++) {
      var x = lerp(o.x0, o.x1, R()), z = lerp(o.z0, o.z1, R());
      if (o.pick) { var p = o.pick(i, R); if (!p) continue; x = p.x; z = p.z; }
      var s = o.s ? o.s * (.75 + R() * .5) : .8 + R() * .5;
      var n = 2 + Math.floor(R() * 2);
      for (var j = 0; j < n; j++) {
        var r = (.34 + R() * .18) * s;
        var a = j / n * Math.PI * 2 + R();
        var geo = xf(new T.SphereGeometry(r, 12, 9), Math.cos(a) * .28 * s, r * .72, Math.sin(a) * .28 * s, 0, 0, 0, 1, .72, 1);
        tintByHeight(geo, 0, r * 1.5, PAL.leafBot, PAL.leafMid, PAL.leafTop);
        geo = xf(geo, x, 0, z);
        geos.push(geo);
      }
    }
    if (!geos.length) return new T.Group();
    return merge(geos, mat(0xffffff, { rough: .93, vertexColors: true }));
  }

  /* ==================== 成片的花（按颜色合并，少 draw call） ==================== */
  /* 花头：5 片压扁的圆花瓣围一圈 + 一点花心
     —— 不是一颗光球（之前就是「光溜溜大圆球」）。
     花瓣半径 pr → 花头直径 ≈ 3.9×pr；pr 取 3.0~4.6cm → 花头 12~18cm，
     正好是老球头（半径 11.5~16cm → 直径 23~32cm）的一半。
     tilt：花瓣往外上翘，侧看才认得出是花而不是饼。 */
  function flowerHead(px, pz, h, pr, tilt, R, cols, out, centers) {
    for (var p = 0; p < 5; p++) {
      var pa = p / 5 * Math.PI * 2 + (R() - .5) * .25;
      var pg = new T.SphereGeometry(pr, 6, 4);
      pg.scale(1, .30, .80);        // 压扁成花瓣片
      pg.rotateZ(tilt);             // 往外上翘
      pg.rotateY(-pa);              // 绕一圈排开
      pg.translate(px + Math.cos(pa) * pr * .95, h + .02, pz + Math.sin(pa) * pr * .95);
      var cc = R() > .5 ? cols[0] : cols[1];
      if (!out[cc]) out[cc] = [];
      out[cc].push(pg);
    }
    var cg = new T.SphereGeometry(pr * .45, 6, 4);
    cg.scale(1, .6, 1);
    cg.translate(px, h + .05, pz);
    centers.push(cg);
  }
  /* 成片的花：每一团 3~7 朵，一团最多两种颜色 */
  function flowerField(o) {
    o = o || {};
    var g = new T.Group();
    var stems = [], heads = {}, centers = [];
    (o.clusters || []).forEach(function (cl, ci) {
      var R = rng(cl.seed || (29 + ci * 7));
      var n = cl.n || 3 + Math.floor(R() * 5);
      for (var i = 0; i < n; i++) {
        var a = R() * Math.PI * 2, r = R() * (cl.spread || .55);
        var x = cl.x + Math.cos(a) * r, z = cl.z + Math.sin(a) * r;
        var h = .13 + R() * .09;
        stems.push(xf(new T.CylinderGeometry(.014, .02, h, 5), x, h / 2, z));
        var pr = .030 + R() * .016;
        flowerHead(x, z, h, pr, .38 + R() * .24, R, [cl.c1, cl.c2], heads, centers);
      }
    });
    if (stems.length) g.add(merge(stems, matFlat(PAL.leafMid, .93)));
    for (var k in heads) g.add(merge(heads[k], matFlat(parseInt(k, 10), .88)));
    if (centers.length) g.add(merge(centers, matFlat(PAL.flowerYellow, .82)));
    return g;
  }


  /* ==================== 按材质合并（压 draw call） ====================
     房子这种零件多的东西，合并前 40 个网格，合并后按材质只剩几个。
     注意：几何体的属性集必须一致才能合并（有没有顶点色），
     所以分组键 = 材质 uuid + 属性签名。合并失败就原样保留，不硬来。
     ========================================================== */
  function mergeByMaterial(group, opt) {
    opt = opt || {};
    var groups = {}, order = [];
    function relMatrix(o, root) {
      var m = new T.Matrix4().copy(o.matrix);
      var p = o.parent;
      while (p && p !== root) { m.premultiply(p.matrix); p = p.parent; }
      return m;
    }
    group.updateMatrixWorld(true);
    group.traverse(function (o) {
      if (!o.isMesh) return;
      if (o.isInstancedMesh) return;               // 实例化网格不能拆
      if (Array.isArray(o.material)) return;
      if (!opt.allowTransparent && o.material.transparent) return;   // 水/泡沫要保持独立和 renderOrder
      var sig = Object.keys(o.geometry.attributes).sort().join(',');
      var key = o.material.uuid + '|' + sig;
      if (!groups[key]) { groups[key] = { m: o.material, geos: [], cast: o.castShadow }; order.push(key); }
      // 合并要求「全有索引」或「全无索引」，统一成无索引最省事
      var g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(relMatrix(o, group));
      groups[key].geos.push(g);
    });
    // 只摘掉真正被合并掉的那些（实例化网格、透明件要留在原处）
    var old = [];
    group.traverse(function (o) {
      if (!o.isMesh || o.isInstancedMesh) return;
      if (Array.isArray(o.material)) return;
      if (!opt.allowTransparent && o.material.transparent) return;
      old.push(o);
    });
    old.forEach(function (o) { if (o.parent) o.parent.remove(o); });
    order.forEach(function (key) {
      var e = groups[key];
      if (!e.geos.length) return;
      var merged = null;
      try { merged = T.BufferGeometryUtils.mergeBufferGeometries(e.geos, false); } catch (err) { merged = null; }
      if (!merged) {           // 合不了就按原样放回去
        e.geos.forEach(function (gg) {
          var mm = new T.Mesh(gg, e.m); mm.castShadow = e.cast; mm.receiveShadow = true; group.add(mm);
        });
        return;
      }
      e.geos.forEach(function (gg) { gg.dispose(); });
      var mesh = new T.Mesh(merged, e.m);
      mesh.castShadow = e.cast; mesh.receiveShadow = true;
      group.add(mesh);
    });
    return group;
  }

  /* ==================== 实例化草丛 ==================== */
  /* 一片草叶：沿 Y 长出来、向前弯的扁带，截面是 V 形起脊（吃光），
     叶尖收成钝头而不是尖角 —— 尖角近看像刺，圆钝才萌。
     14 个三角面/片，整簇 4~6 片 → 约 70 面，比旧���（球+杆）还便宜。 */
  function leafBlade(o) {
    o = o || {};
    var len = o.len || .26, wid = o.wid || .062, bend = o.bend || .16;
    var ts = [0, .34, .67, .90], ws = [.40, 1, .90, .58];
    var pos = [], idx = [];
    for (var r = 0; r < ts.length; r++) {
      var t = ts[r], w = wid * ws[r];
      var cx = bend * t * t, cy = len * t;
      for (var s = -1; s <= 1; s++) {
        var fold = (s === 0) ? w * .16 : 0;      // 中间起个脊（太深会看出硬折痕）
        pos.push(cx + s * w, cy + fold, 0);
      }
    }
    // 叶尖：一个钝头
    pos.push(bend, len, 0);
    var apex = pos.length / 3 - 1;
    for (var r2 = 0; r2 < ts.length - 1; r2++) {
      var a = r2 * 3, b = (r2 + 1) * 3;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
      idx.push(a + 1, a + 2, b + 1, a + 2, b + 2, b);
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

  /* 低矮圆头草团：几个光滑小球挤成一簇 —— 圆头，没有棱角。
     和 leafBlade 那套「窄叶草」是两回事，各用各的：
     窄叶草负责贴地的草丛，圆头草团负责墙根/路边/栅栏脚/树下的体积感。 */
  function tuftBallGeo(seed, hex) {
    var R = rng(seed);
    var geos = [];
    var n = 4 + Math.floor(R() * 3);
    for (var i = 0; i < n; i++) {
      var a = R() * Math.PI * 2, r = R() * .065;
      var s = new T.SphereGeometry(.030 + R() * .016, 8, 6);   // 8×6 段：够圆，不出棱角
      s.scale(1, .82, 1);
      s.translate(Math.cos(a) * r, .030 + R() * .055, Math.sin(a) * r);
      tintSolid(s, shade(hex, (R() - .5) * .10));
      geos.push(s);
    }
    return T.BufferGeometryUtils.mergeBufferGeometries(geos, false);
  }
  function tuftGeo(seed, hex) {
    var R = rng(seed);
    var geos = [];
    // 一簇 4~6 片叶子，围一圈往外倒 —— 看着是「一丛草」不是「一根草」
    var n = 4 + Math.floor(R() * 3);
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2 + (R() - .5) * .55;
      var len = .12 + R() * .08;          // 矮：12~20cm
      var wid = .030 + R() * .016;         // 窄：3~4.6cm（之前 5~7cm，太宽像落叶）
      var lg = leafBlade({ len: len, wid: wid, bend: .05 + R() * .09 });
      lg.rotateY(a);
      lg.rotateZ(.05 + R() * .15);         // 只微微外倾：直立才像「一丛草」
      lg.translate(Math.cos(a) * .035, 0, Math.sin(a) * .035);
      // 每片叶子颜色略有差别，一簇里才不会死板
      tintSolid(lg, shade(hex, (R() - .45) * .13));
      geos.push(lg);
    }
    return T.BufferGeometryUtils.mergeBufferGeometries(geos, false);
  }
  /* 整片草地铺小草丛：密度由 density(x,z) 给（路边/墙根/树下更密） */
  function grassField(o) {
    o = o || {};
    var g = new T.Group();
    var R = rng(o.seed || 101);
    var x0 = o.x0, x1 = o.x1, z0 = o.z0, z1 = o.z1;
    var count = o.count || 1000;
    var density = o.density || function () { return 1; };
    var avoid = o.avoid || function () { return false; };
    var yOf = o.yOf || function () { return 0; };
    // 6 个变体，都围着 PAL.grass 排：草和地面的色差越小，草丛在远处越不扎眼，
    // 也更接近「一丛草融进地里」而不是「地上摆了一堆绿疙瘩」
    var cols = o.colors || [shade(PAL.grass, .10), shade(PAL.grass, .03), PAL.grass,
      mixHex(PAL.grass, PAL.grassShade, .50), mixHex(PAL.grass, PAL.grassDry, .30), shade(PAL.grass, .15)];
    var variants = cols.length;
    var geos = [], mats = [], buckets = [];
    var geoFn = o.geoFn || tuftGeo;      // 想换成别的草团造型就传 o.geoFn
    for (var v = 0; v < variants; v++) {
      geos.push(geoFn(200 + v * 13, cols[v]));
      // 颜色走顶点色（每片叶子略有差别）+ 双面（叶子要能从背面看）
      mats.push(mat(0xffffff, { rough: .93, vertexColors: true, side: T.DoubleSide }));
      buckets.push([]);
    }
    var tries = 0, placed = 0;
    while (placed < count && tries < count * 16) {
      tries++;
      var x = lerp(x0, x1, R()), z = lerp(z0, z1, R());
      if (avoid(x, z)) continue;
      var d = density(x, z);
      if (d <= .001 || R() > d) continue;
      var vi = Math.floor(R() * variants);
      buckets[vi].push({ x: x, y: yOf(x, z), z: z, s: (o.sMin || .70) + R() * R() * (o.sRange || .78), ry: R() * 6.283 });
      placed++;
    }
    var m4 = new T.Matrix4(), qq = new T.Quaternion(), ee = new T.Euler(), pv = new T.Vector3(), sv = new T.Vector3();
    for (var v2 = 0; v2 < variants; v2++) {
      var arr = buckets[v2];
      if (!arr.length) continue;
      var im = new T.InstancedMesh(geos[v2], mats[v2], arr.length);
      im.castShadow = o.castShadow === true;
      im.receiveShadow = true;
      im.frustumCulled = false;
      for (var i = 0; i < arr.length; i++) {
        var it = arr[i];
        ee.set(0, it.ry, 0); qq.setFromEuler(ee);
        pv.set(it.x, it.y, it.z);
        sv.set(it.s, it.s * (.85 + (i % 5) * .06), it.s);
        m4.compose(pv, qq, sv);
        im.setMatrixAt(i, m4);
      }
      im.instanceMatrix.needsUpdate = true;
      g.add(im);
    }
    g.userData.count = placed;
    return g;
  }

  /* ==================== 零星小石子 ==================== */
  function pebbleScatter(o) {
    o = o || {};
    var R = rng(o.seed || 111);
    var geos = [];
    for (var i = 0; i < (o.n || 40); i++) {
      var x = lerp(o.x0, o.x1, R()), z = lerp(o.z0, o.z1, R());
      var r = .05 + R() * .09;
      var pg = new T.SphereGeometry(r, 8, 6);
      pg = xf(pg, x, r * .35, z, R() * 3, R() * 3, R() * 3, 1, .6 + R() * .2, 1);
      tintSolid(pg, R() > .5 ? 0xbdb4a4 : 0xa8a094);
      geos.push(pg);
    }
    return merge(geos, mat(0xffffff, { rough: .95, vertexColors: true }));
  }

  /* ==================== 干草捆 ==================== */
  function hayBale(o) {
    CNT.hayBale = (CNT.hayBale || 0) + 1;
    o = o || {};
    var g = new T.Group();
    var r = o.r || .72, L = o.len || 1.15;
    var mHay = matFlat(PAL.grassDry, .95);
    var mHay2 = matFlat(shade(PAL.grassDry, -.07), .95);
    // 捆身：躺着的圆柱
    var body = new T.CylinderGeometry(r, r, L, 16, 1);
    add(g, body, mHay, 0, r, 0).rotation.z = Math.PI / 2;
    // 两道捆绳
    var bands = [];
    [-.26, .26].forEach(function (t) {
      var tg = new T.TorusGeometry(r * 1.005, .035, 6, 18);
      bands.push(xf(tg, t * L, r, 0, 0, Math.PI / 2, 0));
    });
    g.add(merge(bands, matFlat(0x9a8a55, .9)));
    // 几根露出来的草杆
    var straws = [];
    for (var i = 0; i < 7; i++) {
      var a = (i / 7) * 6.283;
      var st = new T.CylinderGeometry(.012, .012, .3, 3);
      straws.push(xf(st, Math.cos(a) * (L / 2 + .05), r + Math.sin(a) * r * .55, Math.sin(a) * r * .8,
        Math.sin(a) * .9, 0, Math.cos(a) * .9));
    }
    g.add(merge(straws, mHay2));
    return g;
  }

  /* ==================== 手推车 ==================== */
  function handcart(o) {
    CNT.handcart = (CNT.handcart || 0) + 1;
    o = o || {};
    var g = new T.Group();
    var mWood = matFlat(PAL.woodLight, .9);
    var mDark = matFlat(PAL.woodDark, .92);
    var mIron = matFlat(0x6d6a66, .55);
    // 车斗
    var bed = add(g, new T.BoxGeometry(1.05, .5, 1.3), mWood, 0, .62, 0);
    bed.rotation.x = -.06;
    var walls = [];
    [[-.5, 0], [.5, 0]].forEach(function (s) {
      walls.push(xf(new T.BoxGeometry(.08, .42, 1.3), s[0], .93, 0));
    });
    walls.push(xf(new T.BoxGeometry(1.05, .42, .08), 0, .93, .64));
    walls.push(xf(new T.BoxGeometry(1.05, .42, .08), 0, .93, -.64));
    g.add(merge(walls, mDark));
    // 两个轮子
    [-.56, .56].forEach(function (sx) {
      var w = new T.CylinderGeometry(.34, .34, .12, 14);
      add(g, w, mDark, sx, .34, .18).rotation.z = Math.PI / 2;
      var hub = new T.CylinderGeometry(.1, .1, .16, 10);
      add(g, hub, mIron, sx, .34, .18).rotation.z = Math.PI / 2;
    });
    // 车把
    var handles = [];
    [-.36, .36].forEach(function (sx) {
      handles.push(xf(new T.BoxGeometry(.07, .07, 1.15), sx, .52, .95, -.18, 0, 0));
    });
    g.add(merge(handles, mWood));
    // 支脚
    add(g, new T.BoxGeometry(.07, .5, .07), mDark, -.4, .25, -.55);
    add(g, new T.BoxGeometry(.07, .5, .07), mDark, .4, .25, -.55);
    // 车斗里的一捆草
    var hay = new T.SphereGeometry(.34, 12, 8);
    add(g, hay, matFlat(PAL.grassDry, .95), 0, .95, -.1).scale.set(1.1, .7, 1);
    return g;
  }

  return {
    COUNT: CNT,
    PAL: PAL, ROOFS: ROOFS, WALLS: WALLS, DOORS: DOORS, FLOWERS: FLOWERS,
    srgb: srgb, shade: shade, mixHex: mixHex, css: css, mkTex: mkTex, cvs: cvs, rng: rng,
    xf: xf, merge: merge, add: add,
    texStroke: texStroke, texRoofTiles: texRoofTiles,
    mat: mat, matGrass: matGrass, matPath: matPath, matWood: matWood, matRoof: matRoof, matFlat: matFlat,
    tintByHeight: tintByHeight, tintSolid: tintSolid,
    house: house, fence: fence, broadTree: broadTree, pineTree: pineTree, bush: bush,
    flowerCluster: flowerCluster, grassTuft: grassTuft, tuftBallGeo: tuftBallGeo, pathStrip: pathStrip,
    farmPlot: farmPlot, shore: shore, pebble: pebble,
    texBrick: texBrick, windmill: windmill, bench: bench, barrel: barrel, crate: crate,
    clothesline: clothesline, signpost: signpost, lampPost: lampPost, firewood: firewood,
    scarecrow: scarecrow, wateringCan: wateringCan, hoe: hoe, shell: shell,
    driftwood: driftwood, dock: dock, boat: boat, cloverPatch: cloverPatch,
    wornSoil: wornSoil, contactShadow: contactShadow, grassField: grassField, pebbleScatter: pebbleScatter,
    bushField: bushField, flowerField: flowerField, mergeByMaterial: mergeByMaterial,
    hayBale: hayBale, handcart: handcart
  };
})();
if (typeof window !== 'undefined') window.ArtSpec = ArtSpec;
