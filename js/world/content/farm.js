/* 农田牧场区（第 1 步：还是空的）
   只有一条从小镇东口过来的土路、一块路牌、几棵树 ——
   这轮只把「相邻区域」这件事立起来，内容留到第 3 步再铺。 */
(function () {
  // 从小镇东口（41.5, 6）往东，一直伸到这个区的中心
  var PATHS_FARM = [
    { x1: 41.5, z1: 6.0, x2: 64.0, z2: 9.0, w: 2.6 },
    { x1: 64.0, z1: 9.0, x2: 88.0, z2: 4.0, w: 2.6 },
    { x1: 88.0, z1: 4.0, x2: 100.0, z2: 0.0, w: 2.6 }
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
    anchors: [{
      id: 'farm.gate.west', region: 'farm', type: 'gate',
      name: { zh: '西口（回小镇）', en: 'West Gate' },
      cam: { t: [44.0, 1.6, 6.6], d: 14, th: Math.PI / 2, ph: 0 },
      player: { x: 44.0, z: 6.6, rot: -Math.PI / 2 }
    }],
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
          // 路口一块路牌（从东边看进来就知道这是往农田的路）
          B.signpostAt(g, 46.0, 7.6, -0.18, A.PAL.woodLight);
        }
      },
      {
        // 这一区自己也要铺草：不然从农田看出去，前后都是光板
        // （x=41.5 处正好接上小镇那块外圈草，两边不重不漏）
        name: 'grass', target: 'main', build: function (B) {
          var T = B.T, A = B.A, Q = B.Q;
          var g = B.g;
          var gf = A.grassField({
            x0: 41.5, x1: 144, z0: -58, z1: 58,
            count: Q.get('grass') === '0' ? 0 : 1500, seed: 909,
            density: B.grassDensity, avoid: B.grassAvoid,
            geoFn: B.tuftGeoLod,
            yOf: function (x, z) { return B.stageY(x, z); },
            castShadow: false
          });
          g.add(gf);
          var gfc = A.grassField({
            x0: 41.5, x1: 144, z0: -58, z1: 58,
            count: Q.get('clump') === '0' ? 0 : 320, seed: 1010,
            density: B.grassClumpDensity, avoid: B.grassAvoid,
            geoFn: B.clumpGeoLod, sMin: .62, sRange: .62,
            yOf: function (x, z) { return B.stageY(x, z); },
            castShadow: false
          });
          g.add(gfc);
          gf.traverse(function (o) { if (o.isInstancedMesh) B.STATS.grassTufts += o.count; });
          gfc.traverse(function (o) { if (o.isInstancedMesh) B.STATS.grassClumps += o.count; });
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
            tree.position.set(t.x, 0, t.z);
            tree.rotation.y = i * 1.3;
            A.mergeByMaterial(tree);
            g.add(tree);
            B.DENSE.push({ x: t.x, z: t.z, r: 2.4, w: .45 });
            B.shadowAt(t.x, t.z, 1.7, .3);
            B.STATS.backTrees++;
          });
        }
      }
    ]
  };
})();
