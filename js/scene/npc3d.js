/*
 * NPC 小人（3D）：沿用小岛主人物的身体、脸和动作（Chibi.create），只换配色、发型、帽子和小道具。
 * 不改 chibi.js。NPC3D.create(kind) → 和 Chibi.create 一样的对象（root / update / setExpression）。
 * 头发的小零件（刘海、发尾、卷）合并成一块网格，减少 draw call。
 */
var NPC3D = (function () {
  var T = THREE, R = .2, OL = "#3a3440", LINEAR = false, FLAT = false;   // LINEAR：新岛的管线末端才做 sRGB 编码，贴图要先按 sRGB 解码成线性
  var RAMP;
  function ramp() { if (RAMP) return RAMP; var d = new Uint8Array(12); [175, 205, 245, 255].forEach(function (v, i) { d[i*3] = d[i*3+1] = d[i*3+2] = v; }); RAMP = new T.DataTexture(d, 4, 1, T.RGBFormat); RAMP.minFilter = RAMP.magFilter = T.LinearFilter; RAMP.generateMipmaps = false; RAMP.needsUpdate = true; return RAMP; }
  function mat(hex, side) { return new T.MeshToonMaterial({ color: new T.Color(hex), gradientMap: ramp(), side: side || T.FrontSide }); }
  function olMat(w) { var m = new T.MeshBasicMaterial({ color: new T.Color(OL), side: T.BackSide }); m.onBeforeCompile = function (sh) { sh.vertexShader = sh.vertexShader.replace("#include <begin_vertex>", "vec3 transformed = position + normal * " + w.toFixed(4) + ";"); }; m.customProgramCacheKey = function () { return "npc-ol-" + w; }; return m; }
  var OUT3 = olMat(.0035), OUT2 = olMat(.0025);
  function add(parent, geo, hex, x, y, z, o) {
    o = o || {};
    var m = new T.Mesh(geo, o.material || mat(hex, o.side)); m.position.set(x || 0, y || 0, z || 0);
    if (o.scale) m.scale.set(o.scale[0], o.scale[1], o.scale[2]);
    if (o.rot) m.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
    m.castShadow = o.shadow !== false;
    if (o.outline !== false) m.add(new T.Mesh(geo, o.thin ? OUT2 : OUT3));
    parent.add(m); return m;
  }
  // ---- 合并小零件 ----
  var acc = {};
  function put(geo, hex, x, y, z, o) {
    o = o || {};
    var d = new T.Object3D(); d.position.set(x, y, z); d.rotation.order = o.order || "YXZ"; d.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0); d.scale.set(o.sx || 1, o.sy || 1, o.sz || 1); d.updateMatrix();
    (acc[hex] = acc[hex] || []).push(geo.clone().applyMatrix4(d.matrix));
  }
  function merge(list) {
    var pos = [], nor = [], idx = [], off = 0;
    list.forEach(function (g) {
      var p = g.attributes.position.array, n = g.attributes.normal.array, id = g.index.array, i;
      for (i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(n[i]); }
      for (i = 0; i < id.length; i++) idx.push(id[i] + off);
      off += p.length / 3;
    });
    var m = new T.BufferGeometry(); m.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); m.setAttribute("normal", new T.Float32BufferAttribute(nor, 3)); m.setIndex(idx); return m;
  }
  function flush(head) { Object.keys(acc).forEach(function (hex) { add(head, merge(acc[hex]), hex, 0, 0, 0, { thin: true, shadow: false }); }); acc = {}; }

  var HS = [1.1, 1, .95];
  var HB = [1.15, 1.06, 1.08];
  function hs(head, hex, r, th0, thLen, ph0, phLen, sc, outline) {
    var g = new T.SphereGeometry(R * r, 44, 18, ph0 == null ? 0 : ph0, phLen == null ? Math.PI * 2 : phLen, th0, thLen);
    return add(head, g, hex, 0, 0, 0, { scale: sc || HB, shadow: false, outline: outline !== false });
  }
  function surf(th, a, k) { var Rr = R * 1.12 * (k || 1); return [1.14 * Rr * Math.sin(th) * Math.sin(a), 1.05 * Rr * Math.cos(th), 1.04 * Rr * Math.sin(th) * Math.cos(a)]; }
  var D = Math.PI / 180;
  // 一缕头发：尖尖的小片，根在头皮上，顺着头往下垂
  function strand(hex, aDeg, thDeg, len, w, o) {
    o = o || {};
    var a = aDeg * D, th = thDeg * D, p = surf(th, a);
    var g = new T.ConeGeometry(w * 1.5, len, 6, 1); g.rotateX(Math.PI); g.translate(0, -len / 2, 0);
    put(g, hex, p[0], p[1] + (o.dy || 0), p[2], { ry: a, rx: -(Math.max(.05, Math.PI / 2 - th) + (o.out || 0)), rz: o.roll || 0, sx: o.sx || 1, sz: o.sz || .6 });
  }
  var LINE = 74; // 发际线（越大越靠下）
  function tint(hex, k) { var c = new T.Color(hex).multiplyScalar(k); c.r = Math.min(1, c.r); c.g = Math.min(1, c.g); c.b = Math.min(1, c.b); return "#" + c.getHexString(); }
  // 按方位角截一块球壳：a0 是中心方位（0 = 正前，90 = 右，180 = 正后），w 是宽度（度）
  function sec(head, hex, r, th0, thLen, a0, w, outline) {
    return hs(head, hex, r, th0, thLen, Math.PI / 2 + (a0 - w / 2) * D, w * D, HB, outline);
  }
  // 短发：头顶两片（中间有分线）+ 双层刘海 + 两侧后面一层深色里层 + 三层错开长短的外层
  function hairdo(head, hex, o) {
    o = o || {};
    var dark = tint(hex, .8), light = tint(hex, 1.1), T0 = Math.PI * .41, P = Math.PI * .5;
    sec(head, hex, 1.1, 0, T0, -90, 180, true);                       // 头顶左半
    sec(head, light, 1.104, 0, T0, 90, 180, true);                    // 头顶右半，略高一点，露出一道分线
    // 刘海：里层长一点，外层短一点，分成中间和两边
    sec(head, dark, 1.108, T0 - .03, 6.5 * D, 0, 76, true);
    sec(head, hex, 1.114, T0 - .03, 4 * D, 0, 46, true);
    sec(head, hex, 1.112, T0 - .03, 3 * D, -52, 28, true);
    sec(head, hex, 1.112, T0 - .03, 3 * D, 52, 28, true);
    // 里层：深色，盖住脖子后面
    var open = o.open || 1.2, L = o.sideLen || .24;
    hs(head, dark, 1.1, Math.PI * .36, Math.PI * (L + .04), P + open, Math.PI * 2 - 2 * open, HB, false);
    // 中层：四块，下沿长短不一
    sec(head, hex, 1.118, Math.PI * .36, Math.PI * (L - .02), -97, 56, true);
    sec(head, hex, 1.118, Math.PI * .36, Math.PI * (L + .03), -152, 56, true);
    sec(head, hex, 1.118, Math.PI * .36, Math.PI * (L + .0), 152, 56, true);
    sec(head, hex, 1.118, Math.PI * .36, Math.PI * (L - .04), 97, 56, true);
    // 外层：三小块，更短，颜色稍浅，压在中层上面
    sec(head, light, 1.134, Math.PI * .36, Math.PI * (L - .1), 180, 70, true);
    sec(head, light, 1.134, Math.PI * .36, Math.PI * (L - .12), -122, 46, true);
    sec(head, light, 1.134, Math.PI * .36, Math.PI * (L - .09), 122, 46, true);
  }
  function cap(head, hex, brimHex, th) {
    th = th || Math.PI * .37;
    hs(head, hex, 1.2, 0, th, 0, Math.PI * 2, [1.17, 1.08, 1.1]);
    var rr = R * 1.2 * Math.sin(th), y = R * 1.2 * 1.08 * Math.cos(th);
    add(head, new T.CylinderGeometry(rr, rr, .026, 44), brimHex, 0, y, 0, { scale: [1.17, 1, 1.1] });
    add(head, new T.BoxGeometry(.22, .016, .12), brimHex, 0, y - .004, rr * 1.1 + .065, { rot: [.18, 0, 0] });
  }
  function ringGlasses(head, hex) {
    [-1, 1].forEach(function (s) { add(head, new T.TorusGeometry(.056, .006, 8, 28), hex, s * .092, -.043, .187, { thin: true, outline: false }); });
    add(head, new T.BoxGeometry(.04, .006, .006), hex, 0, -.035, .187, { outline: false });
  }
  function front(body, hex, w, h, y, z) {
    var s = new T.Shape(), x = -w / 2, r = Math.min(w, h) * .3;
    s.moveTo(x + r, 0); s.lineTo(x + w - r, 0); s.quadraticCurveTo(x + w, 0, x + w, r); s.lineTo(x + w, h - r); s.quadraticCurveTo(x + w, h, x + w - r, h); s.lineTo(x + r, h); s.quadraticCurveTo(x, h, x, h - r); s.lineTo(x, r); s.quadraticCurveTo(x, 0, x + r, 0);
    return add(body, new T.ExtrudeGeometry(s, { depth: .012, bevelEnabled: false }), hex, 0, y, z, { thin: true });
  }
  // ---- 贴图 ----
  function canvasTex(w, h, draw, rx, ry) {
    var cv = document.createElement("canvas"); cv.width = w; cv.height = h; draw(cv.getContext("2d"), w, h);
    var t = new T.CanvasTexture(cv); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(rx || 1, ry || 1); t.anisotropy = 4; if (LINEAR) t.encoding = T.sRGBEncoding; return t;
  }
  function dotTex(base, dot, rep) {
    return canvasTex(64, 64, function (g, w, h) {
      g.fillStyle = base; g.fillRect(0, 0, w, h); g.fillStyle = dot;
      [[16, 16, 9], [48, 48, 9], [48, 14, 4], [14, 50, 4]].forEach(function (p) { g.beginPath(); g.arc(p[0], p[1], p[2], 0, 7); g.fill(); });
    }, rep, rep);
  }
  function wickerTex(base, line) {
    return canvasTex(64, 64, function (g, w, h) {
      g.fillStyle = base; g.fillRect(0, 0, w, h); g.strokeStyle = line; g.lineWidth = 3;
      for (var i = 0; i < 64; i += 16) { g.beginPath(); g.moveTo(0, i + 8); g.lineTo(64, i + 8); g.stroke(); }
      for (var j = 0; j < 64; j += 16) { g.beginPath(); g.moveTo(j + (j % 32 ? 0 : 8), 0); g.lineTo(j + (j % 32 ? 0 : 8), 64); g.stroke(); }
    }, 5, 2);
  }
  function tmat(map) { return new T.MeshToonMaterial({ map: map, gradientMap: ramp(), side: T.DoubleSide }); }
  // ---- 围裙：圆角围裙 + 口袋 + 下摆花边，贴着身体弯过去 ----
  function bendGeo(g, r) { var p = g.attributes.position; for (var i = 0; i < p.count; i++) { var x = p.getX(i); p.setZ(i, p.getZ(i) + Math.sqrt(Math.max(0, r * r - x * x)) - r); } g.computeVertexNormals(); return g; }
  function rrShape(s, x0, y0, w, h, r) { s.moveTo(x0 + r, y0); s.lineTo(x0 + w - r, y0); s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r); s.lineTo(x0 + w, y0 + h - r); s.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h); s.lineTo(x0 + r, y0 + h); s.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r); s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0); return s; }
  function apron(body, o) {
    var g = new T.Group(); g.position.set(0, .11, .152); body.add(g);
    // 围裙主体：上面窄（胸前的兜），下面宽
    var BH = o.tall ? .275 : .21, BW = o.tall ? .05 : .04; var s = new T.Shape(); s.moveTo(-BW, BH); s.lineTo(BW, BH); s.quadraticCurveTo(BW + .01, .15, .075, .125); s.lineTo(.088, .05); s.quadraticCurveTo(.092, 0, .06, 0); s.lineTo(-.06, 0); s.quadraticCurveTo(-.092, 0, -.088, .05); s.lineTo(-.075, .125); s.quadraticCurveTo(-BW - .01, .15, -BW, BH);
    var geo = bendGeo(new T.ExtrudeGeometry(s, { depth: .008, bevelEnabled: false }), .16);
    if (FLAT) {   // 省 draw call：围裙是纯色，圆点做成一个个小圆片，和身体合进同一块网格
      add(g, geo, o.base, 0, 0, 0, { thin: true });
      for (var yy = .02, row = 0; yy < (o.tall ? .262 : .112); yy += .034, row++) {
        var hw = yy > .125 ? BW + .01 + (.125 + .02 - yy) * .0 : .088 - (yy < .03 ? .02 : 0);
        for (var xx = -hw + .02 + (row % 2 ? .017 : 0); xx < hw - .014; xx += .034) {
          var zz = Math.sqrt(Math.max(0, .16 * .16 - xx * xx)) - .16 + .0092;
          add(g, new T.CircleGeometry(.0085, 8), o.dot, xx, yy, zz, { thin: true, outline: false, side: T.DoubleSide, shadow: false });
        }
      }
    } else add(g, geo, o.base, 0, 0, 0, { material: tmat(dotTex(o.base, o.dot, 22)), thin: true });
    // 下摆花边
    var hs2 = rrShape(new T.Shape(), -.092, -.004, .184, .02, .008);
    add(g, bendGeo(new T.ExtrudeGeometry(hs2, { depth: .011, bevelEnabled: false }), .16), o.trim, 0, 0, -.001, { thin: true });
    // 口袋
    var ps = rrShape(new T.Shape(), -.032, .035, .064, .045, .012);
    add(g, bendGeo(new T.ExtrudeGeometry(ps, { depth: .006, bevelEnabled: false }), .16), o.trim, 0, 0, .008, { thin: true });
    if (o.tall) {   // 肩带：从兜的两角绕过肩膀
      [-1, 1].forEach(function (sd) {
        var st = add(g, new T.BoxGeometry(.016, .075, .008), o.trim, sd * .054, .3, .002, { thin: true, rot: [0, 0, -sd * .22] });
        add(body, new T.BoxGeometry(.016, .03, .15), o.trim, sd * .066, .405, .04, { thin: true, outline: false, rot: [-.35, 0, 0] });
      });
    } else add(body, new T.TorusGeometry(.05, .006, 6, 20), o.trim, 0, .43, .015, { thin: true, rot: [Math.PI / 2, 0, 0], scale: [1, 1.1, 1] });
    return g;
  }
  // 卷：一个个小圆球堆在头上
  function curl(hexes, thDeg, aDeg, r, k) {
    var p = surf(thDeg * D, aDeg * D, k || 1.03), g = new T.SphereGeometry(r, 12, 9);
    put(g, hexes[((thDeg + aDeg) / 10 | 0) % hexes.length], p[0], p[1], p[2], { sy: .92 });
  }
  // 锁骨发用：按方位角截一块"裙摆形"的发片（lathe：0 = 正前，90 = 右，180 = 正后）
  function panel(head, hex, a0, w, hem, rk, outline) {
    var pts = [[1.08, .03], [1.1, -.03], [1.1, hem * .55], [1.05, hem], [.97, hem - .01]].map(function (q) { return new T.Vector2(q[0] * R * rk, q[1]); });
    return add(head, new T.LatheGeometry(pts, 18, (a0 - w / 2) * D, w * D), hex, 0, 0, 0, { scale: [1.06, 1, 1.0], outline: outline !== false, side: T.DoubleSide, shadow: false });
  }
  function baguette(parent, x, y, z, rz, rx) {
    var g = new T.Group(); g.position.set(x, y, z); g.rotation.set(rx || 0, 0, rz); parent.add(g);
    add(g, new T.CylinderGeometry(.021, .021, .2, 12), "#d89a55", 0, 0, 0, { thin: true });
    [-1, 1].forEach(function (s) { add(g, new T.SphereGeometry(.021, 10, 8), "#d89a55", 0, s * .1, 0, { thin: true, scale: [1, .8, 1] }); });
    [-.06, 0, .06].forEach(function (yy) { add(g, new T.BoxGeometry(.006, .026, .006), "#b87a3a", 0, yy, .02, { outline: false, rot: [0, 0, .7] }); });
    return g;
  }
  // 沿用主人物的头发：整套保留，只缩短发片。kids: 各组发片下沿的缩放
  function shortenHair(c, o) {
    var ch = c.hair.children, i;
    // 顺序：0-1 头盔壳, 2 里层, 3 中分线, 4 后发里层(lathe), 5-19 后发 15 片, 20-25 两侧发片 6 片, 26-39 刘海+高光, 40-46 光泽条
    if (ch.length !== 47) { console.warn("hair children", ch.length); }
    for (i = 5; i < 20; i++) ch[i].scale.y = o.back;
    for (i = 20; i < 26; i++) ch[i].scale.y = o.side;
    for (i = 26; i < 40; i++) ch[i].scale.y = o.bang || 1.18;   // 刘海拉长，发际线往下
    ch[2].scale.y = 1.18;                                         // 刘海后面的深色底层跟着往下
    if (o.hideInner) ch[4].visible = false; else ch[4].scale.y = o.back;
    if (o.hideSide) for (i = 20; i < 26; i++) ch[i].visible = false;
  }
  var KINDS = {
    grandma: function (c) {
      c.hair.visible = false;
      var hex = "#aaa4be", hexes = ["#aaa4be", "#b9b3cb", "#9a94ae"], a;
      hs(c.head, hex, 1.08, 0, Math.PI * .43);
      hs(c.head, hex, 1.08, Math.PI * .36, Math.PI * .26, Math.PI / 2 + 1.2, Math.PI * 2 - 2.4, HB, false);
      curl(hexes, 0, 0, .085, .9);
      for (a = 0; a < 360; a += 72) curl(hexes, 28, a, .075, .96);
      for (a = 0; a < 360; a += 45) curl(hexes, 52, a + 10, .07, 1.0);
      for (a = -50; a <= 50; a += 25) curl(hexes, 72, a, .046);           // 额头前一排小卷
      for (a = 75; a <= 285; a += 35) curl(hexes, 84, a, .066);
      for (a = 100; a <= 260; a += 40) curl(hexes, 104, a, .06);
      [-1, 1].forEach(function (sd) { curl(hexes, 94, sd * 82, .056); });
      flush(c.head);
      ringGlasses(c.head, "#8a7f9a");
      apron(c.body, { base: "#f3dfb8", dot: "#e08fae", trim: "#cf9bb5" });
      var h = c.arms[1].fore;
      add(h, new T.CylinderGeometry(.013, .013, .4, 10), "#b98a5a", 0, -.1, .02, { thin: true });
      add(h, new T.SphereGeometry(.022, 10, 8), "#b98a5a", 0, .09, .02, { thin: true });
    },
    kid: function (c) {
      shortenHair(c, { back: .42, side: .5, hideInner: false });
      cap(c.head, "#ffd460", "#ffc23a");
      add(c.head, new T.SphereGeometry(.02, 10, 8), "#e8554e", 0, R * 1.2 * 1.08 + .005, 0, { thin: true });
      [-1, 1].forEach(function (sd) { [.35, .295, .24, .185].forEach(function (yy) { add(c.body, new T.SphereGeometry(.0125, 10, 8), "#fff3e0", sd * .034, yy, .14, { thin: true, scale: [1, 1, .6] }); }); });
    },
    postman: function (c) {
      shortenHair(c, { back: .36, side: .42, hideInner: false });
      cap(c.head, "#e8554e", "#c9453f", Math.PI * .36);
      // 帽徽：金色圆牌，中间一个白色信封
      var bd = add(c.head, new T.CylinderGeometry(.036, .036, .01, 20), "#f2c14e", 0, .152, .224, { thin: true, rot: [Math.PI / 2 - .55, 0, 0] });
      add(bd, new T.BoxGeometry(.04, .026, .004), "#fffdf6", 0, .004, 0, { thin: true, outline: false, rot: [Math.PI / 2, 0, 0] });
      // 衣领、扣子
      [-1, 1].forEach(function (sd) { add(c.body, new T.BoxGeometry(.06, .014, .05), "#fff7ea", sd * .035, .405, .125, { thin: true, rot: [.5, 0, -sd * .75] }); });
      [.33, .28, .23].forEach(function (yy) { add(c.body, new T.SphereGeometry(.011, 8, 6), "#f2c14e", 0, yy, .139, { thin: true, outline: false }); });
      // 斜挎带 + 邮包（大一点，有盖子、扣子，里面还露出信）
      add(c.body, new T.BoxGeometry(.036, .4, .012), "#7a4a2a", -.01, .27, .138, { rot: [0, 0, -.62], thin: true });
      var bag = new T.Group(); bag.position.set(.2, .1, .0); c.body.add(bag);
      add(bag, new T.BoxGeometry(.13, .15, .095), "#b5703d", 0, 0, 0);
      add(bag, new T.BoxGeometry(.134, .05, .1), "#8f5226", 0, .06, 0, { thin: true });
      add(bag, new T.BoxGeometry(.02, .024, .012), "#f2c14e", 0, .045, .052, { thin: true, outline: false });
      add(bag, new T.BoxGeometry(.05, .035, .006), "#fffdf6", -.02, .105, .015, { thin: true, rot: [.1, 0, -.2] });
      add(bag, new T.BoxGeometry(.05, .035, .006), "#fffdf6", .025, .11, -.01, { thin: true, rot: [.1, 0, .25] });
      // 手里举着信：大一点的信封 + 红色心形封口
      var h = c.arms[1].fore;
      var lt = add(h, new T.BoxGeometry(.13, .085, .01), "#fffdf6", 0, -.09, .06, { thin: true, rot: [0, 0, .2] });
      add(lt, new T.SphereGeometry(.014, 8, 6), "#e8554e", 0, 0, .008, { thin: true, outline: false, scale: [1, 1, .5] });
      add(lt, new T.BoxGeometry(.13, .004, .004), "#c9c2b0", 0, .02, .006, { outline: false });
    },
    baker: function (c) {
      shortenHair(c, { back: .8, side: .85 });
      // 厨师帽
      add(c.head, new T.CylinderGeometry(.158, .165, .06, 36), "#ffffff", 0, .135, .0, { scale: [1.1, 1, 1.0] });
      [[-.075, .205, 0, .08], [.075, .205, 0, .08], [0, .235, -.005, .092], [0, .205, .068, .068], [0, .205, -.068, .068]].forEach(function (p) { add(c.head, new T.SphereGeometry(p[3], 18, 14), "#ffffff", p[0], p[1], p[2]); });
      apron(c.body, { base: "#f6b3ac", dot: "#ffffff", trim: "#e58a82", tall: true });
      // 面包篮：藤编的篮子 + 两根法棍 + 两个圆面包
      var h = c.arms[1].fore;
      var bk = new T.Group(); bk.position.set(0, -.105, .075); h.add(bk);
      if (FLAT) {
        add(bk, new T.CylinderGeometry(.088, .066, .066, 24, 1, false), "#d2a15f", 0, 0, 0, { thin: true });
        [[.02, .0815], [-.012, .0745]].forEach(function (b) { add(bk, new T.CylinderGeometry(b[1] + .0012, b[1] - .0006, .01, 24, 1, true), "#a97538", 0, b[0], 0, { thin: true, outline: false, side: T.DoubleSide, shadow: false }); });
      } else add(bk, new T.CylinderGeometry(.088, .066, .066, 24, 1, false), "#c99555", 0, 0, 0, { material: tmat(wickerTex("#d2a15f", "#a97538")), thin: true });
      add(bk, new T.TorusGeometry(.088, .009, 6, 24), "#a97538", 0, .033, 0, { thin: true, rot: [Math.PI / 2, 0, 0] });
      var hd = add(bk, new T.TorusGeometry(.08, .006, 6, 16, Math.PI), "#a97538", 0, .033, 0, { thin: true, outline: false }); hd.rotation.y = Math.PI / 2;
      baguette(bk, -.03, .105, -.012, .32, .12);
      baguette(bk, .035, .1, -.01, -.28, .08);
      [[-.035, .045, .035], [.04, .045, .03]].forEach(function (p) {
        var b = add(bk, new T.SphereGeometry(.036, 12, 10), "#cf8f4c", p[0], p[1], p[2], { thin: true, scale: [1.1, .8, 1.1] });
        add(b, new T.BoxGeometry(.036, .004, .006), "#a8692c", 0, .028, .01, { outline: false, rot: [.3, 0, .5] });
      });
    }
  };
  var PAL = {
    grandma:  { skin: "#f7e3d6", tee: "#c9b6e4", teeDark: "#a894c8", rib: "#b6a2d6", print: "#d8caee", shorts: "#8a7a9a", shoe: "#b98a8a" },
    kid:      { hair: "#7a4d2e", hairDark: "#573520", hairShine: "#a8734a", tee: "#7ccf8f", teeDark: "#5fb274", rib: "#fff3e0", print: "#a6e0b4", shorts: "#4f7cc2", shoe: "#fff3e0" },
    postman:  { hair: "#4b3a30", hairDark: "#33261f", hairShine: "#7a6050", tee: "#5fa8b8", teeDark: "#468899", rib: "#fff7ea", print: "#7fbfcd", shorts: "#3f5f7c", shoe: "#6b4f3a" },
    baker:    { hair: "#8c5a3a", hairDark: "#6a3f27", hairShine: "#c08a62", tee: "#fff7ea", teeDark: "#e6d7bf", rib: "#f4a8a0", print: "#f6ead6", shorts: "#8a7fb8", shoe: "#f5e6d0" }
  };
  function create(kind) {
    var c = Chibi.create({ palette: PAL[kind], glasses: false });
    KINDS[kind](c);
    return c;
  }
  return { create: create, KINDS: Object.keys(KINDS), setLinear: function (v) { LINEAR = !!v; }, setFlat: function (v) { FLAT = !!v; } };
})();
