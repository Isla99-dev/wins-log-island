/* 远景：草丘 + 树团 + 远山。
   —— 为什么要有它：世界改成大陆以后，区域外面是一张平铺的草皮，
      站在地面上往远处看就是「一块绿板顶到天边」，看不到边界也没有纵深。
      这里用三层很便宜的东西把远景填起来：
        1) 草丘：一堆低矮的圆丘，把平地变成起伏的草场（合并成 1 个网格）
        2) 树团：几圈树带（1 个实例网格），挡住地平线，远处就看不出「这块地到头了」
        3) 远山：更远的一圈淡色山影（合并成 1 个网格），收在雾里
      三样加起来 3 个 draw call。 */

window.WorldFar = (function () {
  var T = null, A = null, scene = null, ctx = null, group = null;

  function setContext(c) { T = c.T; A = c.A; scene = c.scene; ctx = c.ctx; }

  // 格子的矩形。openOnly=true 时只算「已开放」的格子。
  // 为什么远景要贴着已开放区长：远处那圈树带如果按所有格子（含还没开的空地）算，
  // 远景要补的是这段，不是地平线。
  function cellRects(openOnly) {
    var out = [], H = World.CellSize / 2;
    (window.World ? World.Regions : []).forEach(function (c) {
      if (openOnly && c.state !== 'open') return;
      var cx = c.cell[0] * World.CellSize, cz = c.cell[1] * World.CellSize;
      out.push({ x0: cx - H, x1: cx + H, z0: cz - H, z1: cz + H });
    });
    return out;
  }
  function inAnyCell(x, z, rects) {
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i];
      if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return true;
    }
    return false;
  }
  // 从原点沿方向 a 射出所有格子时的最远距离（= 格子外面的起点）
  function exitDist(a, rects) {
    var ux = Math.cos(a), uz = Math.sin(a), far = 0;
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i], t1 = -1e9, t2 = 1e9, ok = true;
      if (Math.abs(ux) > 1e-6) {
        var a1 = r.x0 / ux, a2 = r.x1 / ux;
        if (a1 > a2) { var tm = a1; a1 = a2; a2 = tm; }
        t1 = Math.max(t1, a1); t2 = Math.min(t2, a2);
      } else if (0 < r.x0 || 0 > r.x1) ok = false;
      if (ok && Math.abs(uz) > 1e-6) {
        var b1 = r.z0 / uz, b2 = r.z1 / uz;
        if (b1 > b2) { var tm2 = b1; b1 = b2; b2 = tm2; }
        t1 = Math.max(t1, b1); t2 = Math.min(t2, b2);
      } else if (ok && (0 < r.z0 || 0 > r.z1)) ok = false;
      if (ok && t2 >= Math.max(t1, 0)) far = Math.max(far, t2);
    }
    return far;
  }

  function moundGeo(r, h, hex) {
    var g = new T.SphereGeometry(r, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2);
    g.scale(1, h / r, 1);
    A.tintSolid(g, hex);
    return g.index ? g.toNonIndexed() : g;
  }

  function treeGeo() {
    var parts = [];
    var tr = new T.CylinderGeometry(.18, .28, 3.2, 5);
    tr.translate(0, 1.6, 0);
    A.tintSolid(tr, A.PAL.bark);
    parts.push(tr);
    [[0, 4.1, 0, 1.8, A.PAL.leafMid], [.9, 5.0, .4, 1.2, A.PAL.leafTop], [-.8, 4.7, -.65, 1.1, A.PAL.leafBot]]
      .forEach(function (b) {
        var s = new T.SphereGeometry(b[3], 6, 4);
        s.scale(1, .84, 1);
        s.translate(b[0], b[1], b[2]);
        A.tintSolid(s, b[4]);
        parts.push(s);
      });
    var geos = parts.map(function (p) { return p.index ? p.toNonIndexed() : p; });
    return T.BufferGeometryUtils.mergeBufferGeometries(geos, false);
  }

  function build() {
    if (group) return group;
    group = new T.Group();
    group.name = 'world-far';
    var R = A.rng(31337);
    var rects = cellRects(true);      // 只按已开放区算：远景从开放区边缘往外铺

    /* —— 1) 草丘 —— */
    var mounds = [];
    var mcols = [A.PAL.grass, A.PAL.grassBright, A.PAL.grassShade, A.PAL.grassDry];
    for (var i = 0; i < 300; i++) {
      var a = R() * Math.PI * 2;
      var e = exitDist(a, rects);
      var rr = e + 10 + Math.pow(R(), .55) * 210;
      if (rr > ctx.landR(a) - 14) continue;         // 不许长到海里去
      var x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (inAnyCell(x, z, rects)) continue;
      var rad = 7 + R() * 17;
      var hh = rad * (.20 + R() * .26);
      var mg = moundGeo(rad, hh, mcols[i % mcols.length]);
      mg.rotateY(R() * 6.28);
      mg.translate(x, ctx.stageY(x, z) - rad * .05, z);
      mounds.push(mg);
    }
    if (mounds.length) {
      var mmat = A.mat(0xffffff, { rough: .93, vertexColors: true });
      var mm = A.merge(mounds, mmat);
      mm.castShadow = false; mm.receiveShadow = true; mm.frustumCulled = false;
      group.add(mm);
    }

    /* —— 2) 树带 —— */
    var bands = [
      { off: 14, n: 104, sMin: .95, sMax: 1.45 },
      { off: 44, n: 78, sMin: 1.05, sMax: 1.65 },
      { off: 84, n: 58, sMin: 1.15, sMax: 1.85 }
    ];
    var mats = [];
    bands.forEach(function (bd) {
      for (var k = 0; k < bd.n; k++) {
        var ang = (k + (bd.off % 3) * .33) / bd.n * Math.PI * 2;
        var e2 = exitDist(ang, rects);
        var d = e2 + bd.off;
        if (d > ctx.landR(ang) - 14) continue;
        var px = Math.cos(ang) * d, pz = Math.sin(ang) * d;
        if (inAnyCell(px, pz, rects)) continue;
        var sc = bd.sMin + R() * (bd.sMax - bd.sMin);
        mats.push({ x: px, z: pz, s: sc, r: R() * 6.28 });
      }
    });
    if (mats.length) {
      var tmat = A.mat(0xffffff, { rough: .9, vertexColors: true });
      var im = new T.InstancedMesh(treeGeo(), tmat, mats.length);
      var m4 = new T.Matrix4(), q = new T.Quaternion(), v = new T.Vector3(), s3 = new T.Vector3();
      var up = new T.Vector3(0, 1, 0);
      mats.forEach(function (m, i) {
        v.set(m.x, ctx.stageY(m.x, m.z), m.z);
        s3.set(m.s, m.s * (.9 + (i % 4) * .05), m.s);
        q.setFromAxisAngle(up, m.r);
        m4.compose(v, q, s3);
        im.setMatrixAt(i, m4);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false; im.receiveShadow = true; im.frustumCulled = false;
      group.add(im);
    }

    /* —— 3) 远山 —— */
    var peaks = [];
    var pcol = A.mixHex(A.PAL.grassShade, A.PAL.haze, .66);   // 越淡越像远山
    var pn = 26;
    for (var p = 0; p < pn; p++) {
      var pa = (p + .5) / pn * Math.PI * 2 + .12;
      // 远山压在最外圈树带之后：贴着开放区边缘 + 126~180m
      var pr = exitDist(pa, rects) + 126 + R() * 54;
      if (pr > ctx.landR(pa) - 20) continue;
      // 矮而宽：像远山不像金字塔
      var pw = 46 + R() * 54, ph2 = 8 + R() * 15;
      var pg = new T.ConeGeometry(pw, ph2, 6, 1);
      pg.rotateY(R() * 6.28);
      pg.translate(Math.cos(pa) * pr, ph2 * .5 - 1.5, Math.sin(pa) * pr);
      A.tintSolid(pg, pcol);
      peaks.push(pg.index ? pg.toNonIndexed() : pg);
    }
    if (peaks.length) {
      var pmat = A.mat(0xffffff, { rough: .95, vertexColors: true });
      var pm2 = A.merge(peaks, pmat);
      pm2.castShadow = false; pm2.receiveShadow = false; pm2.frustumCulled = false;
      group.add(pm2);
    }

    scene.add(group);
    return group;
  }

  return { setContext: setContext, build: build, group: function () { return group; } };
})();
