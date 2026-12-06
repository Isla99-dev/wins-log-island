/* 果园（第 4 步：果园区）
   —— 这一区是「一片果园」：果树成行、行距株距都算好，中间留一条南北向的土路。
      一眼看过去要认得出是「果园」而不是「树林」：所以树是排队的，不是撒的。

   为什么不用 art-spec 的 broadTree：
     broadTree 一棵约 2500~3400 面，60 棵就是 18 万面（影子再画一遍 = 36 万），
     三角面预算（115 万）会被这一个区吃光。
     这里自己拼一棵「低模果树」：树干 + 3 颗树冠球 + 4 颗果子 ≈ 380 面，
     颜色、比例、上色方式都跟 broadTree 一致（同一套 PAL + tintByHeight），
     只是球面分段少 —— 远看一模一样，近看也还是光滑的。
     这跟「远处的草用低模」是同一个路子。

   为什么自己画土路、不用 art-spec 的 pathStrip：
     pathStrip 一条 260m 的路要 6.2 万面（1500 多个小石块 + 360 个路边草球），
     光路就占了整个果园预算的三成多。
     果园的路不用那么讲究：一条土色的带子 + 边上几个踩秃的土斑 + 几颗小石头，
     一条 260m 的路只要 4 千多面，省下来的面数全给树。

   坐标：果园在小镇正北（格子 [0,-1]，区心 (0,-96)，半径 48）
     南边 = 小镇北门口 (-13,-48)；北边 = 北门口 (0,-144)，再往北是「待开垦·北」。 */

(function () {
  /* ---------- 路：北门口 → 斜插进园心 → 主道往北 → 北门口 ---------- */
  var PATHS_ORCH = [
    { x1: -13.0, z1: -48.0, x2: -13.0, z2: -56.0, w: 2.6 },   // 小镇北门口 → 园子
    { x1: -13.0, z1: -56.0, x2: 0.0, z2: -64.0, w: 2.6 },     // 斜插进园心
    { x1: 0.0, z1: -64.0, x2: 0.0, z2: -128.0, w: 2.8 },       // 主道（南北向，两边是树）
    { x1: 0.0, z1: -128.0, x2: 0.0, z2: -144.0, w: 2.4 },      // → 北门口（栅栏到这儿停）
    { x1: -34.0, z1: -70.0, x2: 34.0, z2: -70.0, w: 2.2 },     // 南头横巷（机器转弯的地方）
    { x1: -34.0, z1: -122.0, x2: 34.0, z2: -122.0, w: 2.2 }   // 北头横巷
  ];

  /* ---------- 果树：6 行 × 每行 8 棵 ---------- */
  var ROW_Z = [-78, -86, -94, -102, -110, -118];   // 行距 8m
  var TREE_X = [-32, -24, -16, -8, 8, 16, 24, 32];   // 株距 8m，中间空出主道（16m）
  var TREES = [];
  ROW_Z.forEach(function (z, ri) {
    TREE_X.forEach(function (x, ci) {
      TREES.push({
        x: x, z: z, row: ri, col: ci,
        h: 3.7 + ((ri * 3 + ci) % 5) * .13,            // 3.7~4.2m
        fruit: ((ri + ci) % 3 === 0) ? 'orange' : 'red'
      });
    });
  });

  /* ---------- 入口的一些东西：采果筐、木箱、手推车 ---------- */
  var PROPS_ORCH = [
    { k: 'crate', x: -15.6, z: -54.2, rot: .4 },
    { k: 'crate', x: -14.2, z: -55.4, rot: -.7 },
    { k: 'crate', x: 3.4, z: -66.5, rot: .9 },
    { k: 'crate', x: -3.9, z: -69.2, rot: -.3 },
    { k: 'cart', x: -10.5, z: -60.0, rot: .25 },
    { k: 'crate', x: 2.6, z: -120.4, rot: .2 },
    { k: 'crate', x: -36.5, z: -70.8, rot: -.5 },
    { k: 'crate', x: 34.5, z: -121.4, rot: .8 }
  ];

  /* ---------- 土路 ----------
     一条土色的带子（Plane）+ 两边踩秃的土斑（圆片叠出来，边缘就不是直的）+ 几颗小石头。
     约 17 面/米：260m 的路一共 4 千多面。 */
  function dirtRoad(A, T, P, seed) {
    var g = new T.Group();
    var R = A.rng(seed || 91);
    var dx = P.x2 - P.x1, dz = P.z2 - P.z1;
    var len = Math.hypot(dx, dz) || 1;
    var ang = Math.atan2(dx, dz);
    var ux = dx / len, uz = dz / len;        // 前进方向
    var nx = -uz, nz = ux;                   // 侧向
    var w = P.w || 2.6;
    var mid = (P.x1 + P.x2) / 2, midz = (P.z1 + P.z2) / 2;

    var strip = new T.PlaneGeometry(w * .95, len);
    strip.rotateX(-Math.PI / 2);
    strip.rotateY(ang);
    strip.translate(mid, .018, midz);
    A.tintSolid(strip, A.PAL.path4);
    var parts = [strip];

    // 两边的土斑：大小不一、深浅不一，边缘就自然了
    var n = Math.max(2, Math.round(len / 1.1));
    for (var i = 0; i <= n; i++) {
      var t = i / n, d = t * len;
      var side = (i % 2 === 0) ? 1 : -1;
      var off = side * (w * .17 + (R() - .5) * .34);
      var r = w * (.25 + R() * .13);
      var c = new T.CircleGeometry(r, 9);
      c.rotateX(-Math.PI / 2);
      c.translate(P.x1 + ux * d + nx * off, .022 + (i % 3) * .001, P.z1 + uz * d + nz * off);
      A.tintSolid(c, i % 2 === 0 ? A.PAL.path3 : A.PAL.path4);
      parts.push(c);
    }
    // 几颗小石头（和路面用同一个材质 → 整条路合成 1 个网格 = 1 个 draw call）
    for (var s = 0; s < Math.round(len / 3.5); s++) {
      var tt = R();
      var qx = P.x1 + ux * tt * len + nx * (R() - .5) * w * .8;
      var qz = P.z1 + uz * tt * len + nz * (R() - .5) * w * .8;
      var sg = new T.SphereGeometry(.05 + R() * .05, 5, 3);
      sg.scale(1, .5, 1);
      sg.translate(qx, .026, qz);
      A.tintSolid(sg, 0xa8a094);
      parts.push(sg);
    }
    g.add(A.merge(parts, A.mat(0xffffff, { rough: .96, vertexColors: true, side: T.DoubleSide })));
    return g;
  }

  /* ---------- 低模果树 ---------- */
  function fruitTree(A, T, o) {
    var g = new T.Group();
    var R = A.rng(o.seed || 17);
    var H = o.h || 4.0;
    var trunkH = H * .42, trunkR = H * .085;
    var crownR = H * .38;
    // 树干：短粗、根部张开（和 broadTree 同一个比例）
    var bark = [];
    bark.push(A.xf(new T.CylinderGeometry(trunkR * .8, trunkR * 1.25, trunkH, 6), 0, trunkH / 2, 0));
    for (var rb = 0; rb < 2; rb++) {
      var a = rb / 2 * Math.PI * 2 + .7;
      bark.push(A.xf(new T.CylinderGeometry(trunkR * .3, trunkR * .55, trunkH * .5, 5),
        Math.cos(a) * trunkR * 1.15, trunkH * .16, Math.sin(a) * trunkR * 1.15,
        .35 * Math.sin(a), 0, -.35 * Math.cos(a)));
    }
    for (var bt = 0; bt < bark.length; bt++) A.tintSolid(bark[bt], A.PAL.bark);
    // 树冠：3 颗重叠球，按高度上色（同一套颜色）
    var spheres = [], info = [];
    var crownY = trunkH + crownR * .5;
    for (var i = 0; i < 3; i++) {
      var ang = i / 3 * Math.PI * 2 + R() * .6;
      var rad = i === 0 ? 0 : crownR * (.52 + R() * .22);
      var rr = crownR * (i === 0 ? .78 : .54 + R() * .24);
      var yy = crownY + (i === 0 ? crownR * .22 : (R() - .35) * crownR * .85);
      spheres.push(A.xf(new T.SphereGeometry(rr, 9, i === 0 ? 6 : 5),
        Math.cos(ang) * rad, yy, Math.sin(ang) * rad));
      info.push({ x: Math.cos(ang) * rad, y: yy, z: Math.sin(ang) * rad, r: rr });
    }
    var y0 = crownY - crownR * .95, y1 = crownY + crownR * 1.05;
    for (var s2 = 0; s2 < spheres.length; s2++) {
      A.tintByHeight(spheres[s2], y0, y1, A.PAL.leafBot, A.PAL.leafMid, A.PAL.leafTop);
    }
    // 果子：贴在树冠球的表面上。最低的那颗离地约 1.2m —— 小人（1.6m）伸手够得到，
    // 这就是「摘果的落差」，留给以后接摘果玩法用。
    var fcol = o.fruit === 'orange' ? A.PAL.fruitOrange : A.PAL.fruitRed;
    var fr = [];
    for (var f = 0; f < 3; f++) {
      var sp = info[1 + Math.floor(R() * (info.length - 1))];
      var fa = R() * Math.PI * 2, ph2 = Math.acos(2 * R() - 1);
      var dx = Math.sin(ph2) * Math.cos(fa), dy = Math.cos(ph2), dz = Math.sin(ph2) * Math.sin(fa);
      fr.push(A.xf(new T.SphereGeometry(crownR * .09, 5, 4),
        sp.x + dx * sp.r, sp.y + dy * sp.r, sp.z + dz * sp.r));
    }
    // 树干 / 树冠 / 果子共用一个材质（颜色全走顶点色）→ 60 棵树合成 1 个网格 = 1 个 draw call
    for (var fi = 0; fi < fr.length; fi++) A.tintSolid(fr[fi], fcol);
    g.add(A.merge(bark.concat(spheres, fr), A.mat(0xffffff, { rough: .92, vertexColors: true })));
    return g;
  }

  window.WorldContent = window.WorldContent || {};
  WorldContent.orch = {
    id: 'orch',
    data: {
      PATHS_ORCH: PATHS_ORCH, TREES: TREES, PROPS_ORCH: PROPS_ORCH,
      ROW_Z: ROW_Z, TREE_X: TREE_X
    },
    // 门口落脚点：取世界配置里的「门口」（和小镇、农田同一套规矩）
    anchors: (function () {
      var cfg = (window.World && window.World.regionById) ? window.World.regionById('orch') : null;
      var gs = cfg ? (cfg.gates || []) : [];
      return gs.map(function (g) {
        var dv = g.dirv || [0, 0];
        var dl = Math.hypot(dv[0], dv[1]) || 1;
        var dx = dv[0] / dl, dz = dv[1] / dl;
        return {
          id: g.id, region: 'orch', type: 'gate', name: g.name,
          cam: { t: [g.x, 1.6, g.z], d: 14, th: Math.atan2(-dx, -dz), ph: 0 },
          player: { x: g.x, z: g.z, rot: Math.atan2(dx, dz) }
        };
      });
    })(),
    phases: [
      /* ---------- 1. 路（土路） ---------- */
      {
        name: 'road', target: 'main', build: function (B) {
          var A = B.A, g = B.g;
          B.PATHS_ORCH.forEach(function (P, i) {
            var ps = dirtRoad(A, B.T, P, 1500 + i * 5);
            A.mergeByMaterial(ps); g.add(ps);
            ps.traverse(function (o) { if (o.isMesh) o.castShadow = false; });   // 贴地的路面不投影
            B.STATS.paths++;
            B.PATHS.push(P);
          });
        }
      },
      /* ---------- 2. 草 ---------- */
      {
        // 果园自己也要铺草：不然从小镇往北看过去是一片光板
        name: 'grass', target: 'main', build: function (B) {
          var A = B.A, Q = B.Q, g = B.g;
          var ROW_Z = B.ROW_Z, TREE_X = B.TREE_X;
          // 树底下不长草（踩出来的土），行与行之间才是草
          function inRow(x, z) {
            for (var i = 0; i < ROW_Z.length; i++) {
              if (Math.abs(z - ROW_Z[i]) > 2.2) continue;
              for (var j = 0; j < TREE_X.length; j++) {
                if (Math.abs(x - TREE_X[j]) > 2.0) continue;
                return true;
              }
            }
            return false;
          }
          var gf = A.grassField({
            x0: -48, x1: 48, z0: -144, z1: -46,
            count: Q.get('grass') === '0' ? 0 : 300, seed: 777,
            // 只用 1 个颜色变体（默认 6 个 = 6 个实例组 = 6 个 draw call）
            colors: [A.PAL.grass],
            density: B.grassDensity,
            avoid: function (x, z) { return B.grassAvoid(x, z) || inRow(x, z); },
            geoFn: B.tuftGeoLod,
            yOf: function (x, z) { return B.stageY(x, z); },
            castShadow: false
          });
          if (window.WorldGrass) window.WorldGrass.merge(gf);
          g.add(gf);
          gf.traverse(function (o) { if (o.isInstancedMesh) B.STATS.grassTufts += o.count; });
        }
      },
      /* ---------- 3. 果树（成行） ---------- */
      {
        name: 'trees', target: 'main', build: function (B) {
          var T = B.T, A = B.A, g = B.g;
          var TR = B.TREES;
          var gg = new T.Group();
          TR.forEach(function (t, i) {
            var tree = fruitTree(A, T, { h: t.h, seed: 4100 + i * 7, fruit: t.fruit });
            if (window.WorldSeeThrough && WorldSeeThrough.ghostGroup) WorldSeeThrough.ghostGroup(tree);   // 可镂空：挡镜头时变半透明
            tree.position.set(t.x, 0, t.z);
            tree.rotation.y = (i * 2.399) % 6.28;      // 黄金角，转得均匀点
            gg.add(tree);
            B.STATS.fruitTrees++;
            B.DENSE.push({ x: t.x, z: t.z, r: 2.4, w: .38 });
          });
          A.mergeByMaterial(gg);
          g.add(gg);
          // 树干登记成碰撞体（镜头撞得到树）：只登记一次，区域重载不会重复登记
          if (window.WorldCollide && !WorldContent.orch._col) {
            WorldContent.orch._col = true;
            TR.forEach(function (t) { WorldCollide.addCyl(t.x, t.z, .34, 4.2, 'tree'); });
          }
        }
      },
      /* ---------- 4. 细节：落果、采果筐、木箱、手推车 ---------- */
      {
        name: 'props', target: 'detail', build: function (B) {
          var T = B.T, A = B.A, g = B.g;
          var TR = B.TREES, PR = B.PROPS_ORCH;
          var R = B.R;
          // 树下落果：摘下来的果子堆在树底下（也是「摘果」的落点提示）
          var fr = [];
          TR.forEach(function (t, i) {
            var a = R() * 6.28, r = .5 + R() * 1.5;
            var fg = new T.SphereGeometry(.085, 5, 4);
            fg = A.xf(fg, t.x + Math.cos(a) * r, .09, t.z + Math.sin(a) * r);
            A.tintSolid(fg, t.fruit === 'orange' ? A.PAL.fruitOrange : A.PAL.fruitRed);
            fr.push(fg);
          });
          var fm = A.merge(fr, A.mat(0xffffff, { rough: .8, vertexColors: true }));
          fm.castShadow = false;               // 地上掉的小果子不投影
          g.add(fm);
          // 采果筐 / 木箱 / 手推车
          PR.forEach(function (p, i) {
            var o = p.k === 'crate' ? A.crate({ seed: 90 + i })
              : p.k === 'cart' ? A.handcart({ seed: 90 + i })
                : A.barrel({ seed: 90 + i });
            o.position.set(p.x, 0, p.z); o.rotation.y = p.rot;
            A.mergeByMaterial(o); g.add(o);
            B.DENSE.push({ x: p.x, z: p.z, r: .8, w: .3 });
          });
        }
      },
      /* ---------- 5. 整区按材质合并 ---------- */
      {
        name: 'merge', target: 'main', build: function (B) {
          var A = B.A;
          A.mergeByMaterial(B.gMain);
          A.mergeByMaterial(B.gDetail);
          [B.gMain, B.gDetail].forEach(function (gg) {
            gg.traverse(function (o) {
              if (!o.isMesh || o.isInstancedMesh) return;
              if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
              var bb = o.geometry.boundingBox;
              if (bb && (bb.max.y - bb.min.y) < .12 && bb.max.y < 1.2) o.castShadow = false;
            });
          });
        }
      }
    ]
  };
})();
