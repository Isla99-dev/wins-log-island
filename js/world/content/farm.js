/* 农田牧场区（第 1 步：还是空的）
   只有一条从小镇东口过来的土路、一块路牌、几棵树 ——
   这轮只把「相邻区域」这件事立起来，内容留到第 3 步再铺。 */
(function () {
  // 从小镇东口（41.5, 6）往东，一直伸到这个区的中心
  var PATHS_FARM = [
    { x1: 41.5, z1: 6.0, x2: 64.0, z2: 9.0, w: 2.6 },
    { x1: 64.0, z1: 9.0, x2: 88.0, z2: 4.0, w: 2.6 },
    { x1: 88.0, z1: 4.0, x2: 100.0, z2: 0.0, w: 2.6 },
    { x1: 100.0, z1: 0.0, x2: 144.0, z2: 0.0, w: 2.6 }   // → 东门口（栅栏到这儿停）
  ];
  // 几棵零星的树（离路远一点，别压在路上）
  var TREES = [
    { x: 55.0, z: -16.0, h: 5.2, k: 'b' }, { x: 62.0, z: -25.0, h: 4.8, k: 'p' },
    { x: 74.0, z: -12.0, h: 5.6, k: 'b' }, { x: 83.0, z: 20.0, h: 5.0, k: 'b' },
    { x: 69.0, z: 24.0, h: 4.6, k: 'p' }, { x: 52.0, z: 22.0, h: 5.3, k: 'b' },
    { x: 97.0, z: -20.0, h: 4.9, k: 'p' }, { x: 110.0, z: 12.0, h: 5.4, k: 'b' },
    { x: 118.0, z: -8.0, h: 5.1, k: 'b' }, { x: 106.0, z: 30.0, h: 4.7, k: 'p' }
  ];

  window.WorldContent = window.WorldContent || {};
  WorldContent.farm = {
    id: 'farm',
    data: { PATHS_FARM: PATHS_FARM, TREES: TREES },
    // 门口落脚点：直接取世界配置里的「门口」（和小镇同一套规矩）
    anchors: (function () {
      var cfg = (window.World && window.World.regionById) ? window.World.regionById('farm') : null;
      var gs = cfg ? (cfg.gates || []) : [];
      return gs.map(function (g) {
        var dv = g.dirv || [0, 0];
        var dl = Math.hypot(dv[0], dv[1]) || 1;
        var dx = dv[0] / dl, dz = dv[1] / dl;
        return {
          id: g.id, region: 'farm', type: 'gate', name: g.name,
          cam: { t: [g.x, 1.6, g.z], d: 14, th: Math.atan2(-dx, -dz), ph: 0 },
          player: { x: g.x, z: g.z, rot: Math.atan2(dx, dz) }
        };
      });
    })(),
    phases: [
      {
        name: 'road', target: 'main', build: function (B) {
          var T = B.T, A = B.A, g = B.g;
          var PF = B.PATHS_FARM;
          PF.forEach(function (P, i) {
            var ps = A.pathStrip({ x1: P.x1, z1: P.z1, x2: P.x2, z2: P.z2, w: P.w, seed: 700 + i * 5 });
            A.mergeByMaterial(ps); g.add(ps);
            ps.traverse(function (o) { if (o.isMesh) o.castShadow = false; });  // 贴地的石板不投影
            B.STATS.paths++;
            B.PATHS.push(P);
          });
          // 路口的路牌由「世界边界」统一建（门口那块牌子写着要去哪儿），这里不重复放
        }
      },
      {
        // 这一区自己也要铺草：不然从农田看出去，前后都是光板
        // （x=41.5 处正好接上小镇那块外圈草，两边不重不漏）
        name: 'grass', target: 'main', build: function (B) {
          var T = B.T, A = B.A, Q = B.Q;
          var g = B.g;
          // 田片区不长草：那儿是玩家开田的地方（格子表在 js/scene/farm-v3.js）
          var PR = (window.FarmV3 && FarmV3.plotRect) ? FarmV3.plotRect() : null;
          function inPlot(x, z) {
            if (!PR) return false;
            return x > PR.x0 - 1 && x < PR.x1 + 1 && z > PR.z0 - 1 && z < PR.z1 + 1;
          }
          var gf = A.grassField({
            x0: 41.5, x1: 144, z0: -58, z1: 58,
            count: Q.get('grass') === '0' ? 0 : 1500, seed: 909,
            density: B.grassDensity,
            avoid: function (x, z) { return B.grassAvoid(x, z) || inPlot(x, z); },
            geoFn: B.tuftGeoLod,
            yOf: function (x, z) { return B.stageY(x, z); },
            castShadow: false
          });
          if (window.WorldGrass) window.WorldGrass.merge(gf);
          g.add(gf);
          // 这一轮只铺窄叶草：圆头草团是 6 个实例组，为了省 draw call 砍掉
          //（农田区是空的，少这一层看不出来）
          gf.traverse(function (o) { if (o.isInstancedMesh) B.STATS.grassTufts += o.count; });
        }
      },
      {
        // 田片区：一块被踩出来的泥地（田本身是玩家开的，由 farm-v3.js 按存档画）
        name: 'plots', target: 'main', build: function (B) {
          var A = B.A, g = B.g;
          var PR = (window.FarmV3 && FarmV3.plotRect) ? FarmV3.plotRect() : null;
          if (!PR) return;
          var cx = (PR.x0 + PR.x1) / 2, cz = (PR.z0 + PR.z1) / 2;
          var ws = A.wornSoil({ r: 5, n: 10, seed: 610, color: A.PAL.path4 });
          ws.position.set(cx, .008, cz);
          ws.scale.set(1.05, 1, .82);
          g.add(ws);
        }
      },
      {
        name: 'trees', target: 'main', build: function (B) {
          var T = B.T, A = B.A, g = B.g;
          var TR = B.TREES;
          TR.forEach(function (t, i) {
            var tree = t.k === 'p'
              ? A.pineTree({ h: t.h, seed: 3100 + i * 7 })
              : A.broadTree({ h: t.h, seed: 3200 + i * 11 });
            if (window.WorldSeeThrough && WorldSeeThrough.ghostGroup) WorldSeeThrough.ghostGroup(tree);   // 可镂空：挡镜头时变半透明
            tree.position.set(t.x, 0, t.z);
            tree.rotation.y = i * 1.3;
            A.mergeByMaterial(tree);
            g.add(tree);
            B.DENSE.push({ x: t.x, z: t.z, r: 2.4, w: .45 });
            B.shadowAt(t.x, t.z, 1.7, .3);
            B.STATS.backTrees++;
          });
        }
      },
      {
        // 整区按材质合并：不然这一区的十几个树各自一两个网格，每个都是一次 draw call
        name: 'merge', target: 'main', build: function (B) {
          var A = B.A;
          A.mergeByMaterial(B.gMain);
          A.mergeByMaterial(B.gDetail);
          // 贴地的东西（路面）不投影：看不出来，但在阴影通道里会再画一遍
          [B.gMain, B.gDetail].forEach(function (gg) {
            gg.traverse(function (o) {
              if (!o.isMesh || o.isInstancedMesh) return;
              if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
              var bb = o.geometry.boundingBox;
              if (bb && (bb.max.y - bb.min.y) < .12 && bb.max.y < 1.2) o.castShadow = false;
            });
          });
        }
      },    ]
  };
})();
