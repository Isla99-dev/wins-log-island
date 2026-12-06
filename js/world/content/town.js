/* 小镇区（第 4 步的成果，整块搬进区域系统）
   坐标一个都没改：9 栋房子、主街、前院、广场都在原来的位置。
   切成了几个阶段：分帧加载时一帧建一段，不会卡。
   —— 这一轮去掉了：环岛的树线、沙滩、海和码头（世界改成大陆了，
      码头属于「岸边码头区」，第 5 步在那儿重建）。 */
(function () {
  var HOUSES = [
    { id: 'town.house.0', name: { zh: '红顶房', en: 'House 1' }, x: -31.9, z: -7.0,  rot: .21,      wall: 'wallCream',  roof: 'roofBrick', door: 'doorRed' },     // 红顶房
    { id: 'town.house.1', name: { zh: '黄顶房', en: 'House 2' }, x: -20.9, z: -9.4,  rot: .21,      wall: 'wallButter', roof: 'roofSlate', door: 'doorTeal' },    // 黄顶房
    { id: 'town.house.2', name: { zh: '粉顶房', en: 'House 3' }, x: -2.7,  z: -13.4, rot: .21,      wall: 'wallPink',   roof: 'roofMoss',  door: 'doorMustard' }, // 粉顶房
    { id: 'town.house.3', name: { zh: '薄荷房', en: 'House 4' }, x: 8.4,   z: -15.8, rot: .21,      wall: 'wallMint',   roof: 'roofClay',  door: 'doorBlue' },    // 薄荷房
    { id: 'town.house.4', name: { zh: '白顶房', en: 'House 5' }, x: -25.8, z: 8.8,   rot: 3.3516,   wall: 'wallWhite',  roof: 'roofChoco', door: 'doorRed' },     // 白顶房
    { id: 'town.house.5', name: { zh: '蓝顶房', en: 'House 6' }, x: -14.7, z: 6.4,   rot: 3.3516,   wall: 'wallBlue',   roof: 'roofBrick', door: 'doorMustard' }, // 蓝顶房
    { id: 'town.house.6', name: { zh: '米黄房', en: 'House 7' }, x: -3.7,  z: 4.0,   rot: 3.3516,   wall: 'wallCream',  roof: 'roofMoss',  door: 'doorTeal' },    // 米黄房
    { id: 'town.house.7', name: { zh: '粉顶房二', en: 'House 8' }, x: 7.3,   z: 1.6,   rot: 3.3516,   wall: 'wallPink',   roof: 'roofSlate', door: 'doorBlue' },    // 粉顶房二
    { id: 'town.house.8', name: { zh: '黄顶房二', en: 'House 9' }, x: -13.5, z: -26.0, rot: 0,        wall: 'wallButter', roof: 'roofBrick', door: 'doorRed' }      // 黄顶房二（北岔路尽头）
  ];;
  var FRUIT = [
    { x: -18.0, z: -33.0 }, { x: -8.6, z: -35.4 }, { x: -21.5, z: -38.5 },
    { x: -3.0, z: -34.5 }, { x: 2.5, z: -38.5 }, { x: -7.0, z: -42.0 }, { x: 7.0, z: -41.0 }
  ];;
  var PINES = [{ x: -24.0, z: -33.0 }, { x: -19.5, z: -40.0 }];;
  var PATHS = [
    // —— 主街：贯穿小镇中心，宽 4.4m（比上一版加宽）——
    { x1: -34.0, z1: 2.0, x2: 15.5, z2: -8.8, w: 4.4, main: 1 },
    // —— 北岔路：广场 → 果园，末端的房子 ——
    { x1: -11.9, z1: -6.9, x2: -13.4, z2: -21.6, w: 2.4 }
  ];;
  var ZONE_PATHS = [
    { x1: -13.4, z1: -21.6, x2: -18.2, z2: -28.4, w: 2.4 },   // 小镇 → 果园
    { x1: -18.2, z1: -28.4, x2: -13.0, z2: -37.0, w: 2.4 },
    { x1: -13.0, z1: -37.0, x2: -13.0, z2: -48.0, w: 2.4 },   // → 北门口（栅栏到这儿停）
    { x1: 15.5, z1: -8.8, x2: 21.5, z2: -11.8, w: 2.8 },     // 小镇 → 农田（到田头）
    { x1: 21.5, z1: -11.8, x2: 33.0, z2: -13.0, w: 2.6 },     // 围着农田绕
    { x1: 33.0, z1: -13.0, x2: 41.0, z2: -5.0, w: 2.6 },
    { x1: 41.0, z1: -5.0, x2: 41.5, z2: 6.0, w: 2.6 },
    { x1: 41.5, z1: 6.0, x2: 34.0, z2: 9.5, w: 2.6 },
    { x1: -31.2, z1: 1.4, x2: -32.0, z2: 10.0, w: 2.4 },      // 小镇 → 码头
    { x1: -32.0, z1: 10.0, x2: -31.0, z2: 22.0, w: 2.4 },
    { x1: -31.0, z1: 22.0, x2: -31.0, z2: 33.0, w: 2.4 },
    { x1: -31.0, z1: 33.0, x2: -33.0, z2: 42.0, w: 2.4 },
    { x1: -33.0, z1: 42.0, x2: -32.0, z2: 48.0, w: 2.4 }    // → 南门口（栅栏到这儿停）
  ];;
  var PLAZA = { x: -11.0, z: -3.0, w: 9.0, d: 8.0, rot: -.214 };
  var WINDMILL = { x: 22.0, z: 6.0 };
  var FARMS = [
    { x: 26.0, z: -8.0, w: 8.4, d: 6.0 },
    { x: 37.0, z: 4.0, w: 7.0, d: 5.0, crop: 'veg' },
    { x: 30.0, z: 12.0, w: 6.0, d: 4.4 }
  ];;

  // 每栋房子的落脚点：跟内容写在同一个对象里（内容挪了，落脚点跟着挪）
  HOUSES.forEach(function (H) {
    var s = Math.sin(H.rot), c = Math.cos(H.rot);
    H.player = { x: H.x + s * 2.0, z: H.z + c * 2.0, rot: H.rot + Math.PI };
    H.cam = { t: [H.x, 1.6, H.z], d: 16, th: H.rot, ph: 0 };
  });

  // 区域的进门落脚点：直接取世界配置里的「门口」（路收到哪儿，脚步点就在哪儿）
  // —— 门口是路线的落点，不是镇子内部的路起点：
  //    东口的土路穿过农田区一直通到东边的栅栏，北口/南口的土路走到各自的栅栏为止。
  var MYCFG = (window.World && window.World.regionById) ? window.World.regionById('town') : null;
  var MYGATES = MYCFG ? (MYCFG.gates || []) : [];
  var GATEANCHORS = MYGATES.map(function (g) {
    var dv = g.dirv || [0, 0];
    var dl = Math.hypot(dv[0], dv[1]) || 1;
    var dx = dv[0] / dl, dz = dv[1] / dl;
    return {
      id: g.id, region: 'town', type: 'gate', name: g.name,
      cam: { t: [g.x, 1.6, g.z], d: 14, th: Math.atan2(-dx, -dz), ph: 0 },
      player: { x: g.x, z: g.z, rot: Math.atan2(dx, dz) }
    };
  });

  var ANCHORS = GATEANCHORS.concat(HOUSES.map(function (H) {
    return { id: H.id, region: 'town', type: 'house', name: H.name, cam: H.cam, player: H.player };
  }));

  window.WorldContent = window.WorldContent || {};
  WorldContent.town = {
    id: 'town',
    data: {
      HOUSES: HOUSES, FRUIT: FRUIT, PINES: PINES, PATHS: PATHS, ZONE_PATHS: ZONE_PATHS,
      PLAZA: PLAZA, WINDMILL: WINDMILL, FARMS: FARMS
    },
    anchors: ANCHORS,
    phases: [
    { name: 'houses', target: 'main', build: function (B) {
      var T = B.T, A = B.A, Q = B.Q;
      var g = B.g, gMain = B.gMain, gDetail = B.gDetail, gThin = B.gThin;
      var DENSE = B.DENSE, STATS = B.STATS, BLOCKERS = B.BLOCKERS, PROPS = B.PROPS, SHADOWS = B.SHADOWS;
      var clusters = B.clusters, bushPts = B.bushPts, FL = B.FL, R = B.R;
      var HOUSES = B.HOUSES, PATHS = B.PATHS, ZONE_PATHS = B.ZONE_PATHS, PLAZA = B.PLAZA,
          FARMS = B.FARMS, FRUIT = B.FRUIT, PINES = B.PINES, WINDMILL = B.WINDMILL;
      var shadowAt = B.shadowAt, addBlocker = B.addBlocker, addThin = B.addThin;
      var stageY = B.stageY, grassDensity = B.grassDensity, grassClumpDensity = B.grassClumpDensity;
      var grassAvoid = B.grassAvoid, tuftGeoLod = B.tuftGeoLod, clumpGeoLod = B.clumpGeoLod;

          /* ================= 房子（9 栋，同画风不同配色） ================= */
          /* 每栋房子的材质清单：房子挡在镜头前面时，镜头要把这一栋淡成半透明。
             只有「这栋独有的材质」能淡（墙 / 屋顶 / 烟囱 / 玻璃都是当场新建的）；
             门框 / 台阶 / 花那种全局共享的材质淡了会连别的房子一起淡，所以要筛掉。 */
          var houseMats = [];
          HOUSES.forEach(function (H, i) {
            var h = A.house({ w: 5.2, d: 4.4, h: 3.2, rise: 1.4, wall: A.PAL[H.wall], roof: A.PAL[H.roof], door: A.PAL[H.door], seed: 5 + i * 11 });
            h.position.set(H.x, 0, H.z); h.rotation.y = H.rot; A.mergeByMaterial(h); g.add(h);
            // 抓一份这栋房子的材质（合并之后网格会被区里再合一次，但材质对象还是这一份）
            var hm = [];
            h.traverse(function (o) { if (o.isMesh && o.material && !Array.isArray(o.material)) hm.push(o.material); });
            houseMats.push(hm);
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

          /* 登记给镜头：房子挡在中间时**整栋**淡成半透明（不是在房子身上打个洞）。
             先统计每个材质被几栋房子用，只把「只有这一栋在用」的交出去。 */
          if (B.addHouse) {
            var matUse = {};
            houseMats.forEach(function (list) {
              var seen = {};
              for (var mi = 0; mi < list.length; mi++) {
                var mm = list[mi];
                if (seen[mm.uuid]) continue;
                seen[mm.uuid] = 1;
                matUse[mm.uuid] = (matUse[mm.uuid] || 0) + 1;
              }
            });
            for (var hi = 0; hi < houseMats.length; hi++) {
              var uniq = houseMats[hi].filter(function (m2) { return matUse[m2.uuid] === 1; });
              B.addHouse(HOUSES[hi].x, HOUSES[hi].z, uniq);
            }
          }

    } },
    { name: 'town', target: 'main', build: function (B) {
      var T = B.T, A = B.A, Q = B.Q;
      var g = B.g, gMain = B.gMain, gDetail = B.gDetail, gThin = B.gThin;
      var DENSE = B.DENSE, STATS = B.STATS, BLOCKERS = B.BLOCKERS, PROPS = B.PROPS, SHADOWS = B.SHADOWS;
      var clusters = B.clusters, bushPts = B.bushPts, FL = B.FL, R = B.R;
      var HOUSES = B.HOUSES, PATHS = B.PATHS, ZONE_PATHS = B.ZONE_PATHS, PLAZA = B.PLAZA,
          FARMS = B.FARMS, FRUIT = B.FRUIT, PINES = B.PINES, WINDMILL = B.WINDMILL;
      var shadowAt = B.shadowAt, addBlocker = B.addBlocker, addThin = B.addThin;
      var stageY = B.stageY, grassDensity = B.grassDensity, grassClumpDensity = B.grassClumpDensity;
      var grassAvoid = B.grassAvoid, tuftGeoLod = B.tuftGeoLod, clumpGeoLod = B.clumpGeoLod;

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

    } },
    { name: 'rural', target: 'main', build: function (B) {
      var T = B.T, A = B.A, Q = B.Q;
      var g = B.g, gMain = B.gMain, gDetail = B.gDetail, gThin = B.gThin;
      var DENSE = B.DENSE, STATS = B.STATS, BLOCKERS = B.BLOCKERS, PROPS = B.PROPS, SHADOWS = B.SHADOWS;
      var clusters = B.clusters, bushPts = B.bushPts, FL = B.FL, R = B.R;
      var HOUSES = B.HOUSES, PATHS = B.PATHS, ZONE_PATHS = B.ZONE_PATHS, PLAZA = B.PLAZA,
          FARMS = B.FARMS, FRUIT = B.FRUIT, PINES = B.PINES, WINDMILL = B.WINDMILL;
      var shadowAt = B.shadowAt, addBlocker = B.addBlocker, addThin = B.addThin;
      var stageY = B.stageY, grassDensity = B.grassDensity, grassClumpDensity = B.grassClumpDensity;
      var grassAvoid = B.grassAvoid, tuftGeoLod = B.tuftGeoLod, clumpGeoLod = B.clumpGeoLod;

          /* ================= 果树（7 棵，成两丛） ================= */
          FRUIT.forEach(function (T2, i) {
            var t = A.broadTree({ h: 4.3 + (i % 3) * .35, seed: 17 + i * 13, fruit: i % 3 === 0 ? 'orange' : 'red' });
            // 这棵树的材质登记成「可镂空」：挡住镜头时变半透明，不是被打洞
            if (window.WorldSeeThrough && WorldSeeThrough.ghostGroup) WorldSeeThrough.ghostGroup(t);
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
            if (window.WorldSeeThrough && WorldSeeThrough.ghostGroup) WorldSeeThrough.ghostGroup(t);   // 松树也登记成可镂空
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
            // 镜头修穿模：大灌木挡在镜头和小人之间时镂空（不挪镜头）
            if (window.WorldCollide && WorldCollide.addSee) WorldCollide.addSee(b.x, b.z, b.s * 1.05, b.s * 1.2, 'bush');
          });

    } },
    { name: 'green', target: 'detail', build: function (B) {
      var T = B.T, A = B.A, Q = B.Q;
      var g = B.g, gMain = B.gMain, gDetail = B.gDetail, gThin = B.gThin;
      var DENSE = B.DENSE, STATS = B.STATS, BLOCKERS = B.BLOCKERS, PROPS = B.PROPS, SHADOWS = B.SHADOWS;
      var clusters = B.clusters, bushPts = B.bushPts, FL = B.FL, R = B.R;
      var HOUSES = B.HOUSES, PATHS = B.PATHS, ZONE_PATHS = B.ZONE_PATHS, PLAZA = B.PLAZA,
          FARMS = B.FARMS, FRUIT = B.FRUIT, PINES = B.PINES, WINDMILL = B.WINDMILL;
      var shadowAt = B.shadowAt, addBlocker = B.addBlocker, addThin = B.addThin;
      var stageY = B.stageY, grassDensity = B.grassDensity, grassClumpDensity = B.grassClumpDensity;
      var grassAvoid = B.grassAvoid, tuftGeoLod = B.tuftGeoLod, clumpGeoLod = B.clumpGeoLod;
      // 岛形助手：撒「镇子外围」的灌木/花/石子时，得知道哪儿是镇子核心、哪儿还是陆地
      var isleR = B.isleR, onIsland = B.onIsland;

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
          // 灌木登记成「可镂空」：挡住镜头时变半透明，不是被打洞
          if (window.WorldSeeThrough && WorldSeeThrough.ghostGroup) WorldSeeThrough.ghostGroup(bf);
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

    } },
    { name: 'shadow', target: 'main', build: function (B) {
      var T = B.T, A = B.A, Q = B.Q;
      var g = B.g, gMain = B.gMain, gDetail = B.gDetail, gThin = B.gThin;
      var DENSE = B.DENSE, STATS = B.STATS, BLOCKERS = B.BLOCKERS, PROPS = B.PROPS, SHADOWS = B.SHADOWS;
      var clusters = B.clusters, bushPts = B.bushPts, FL = B.FL, R = B.R;
      var HOUSES = B.HOUSES, PATHS = B.PATHS, ZONE_PATHS = B.ZONE_PATHS, PLAZA = B.PLAZA,
          FARMS = B.FARMS, FRUIT = B.FRUIT, PINES = B.PINES, WINDMILL = B.WINDMILL;
      var shadowAt = B.shadowAt, addBlocker = B.addBlocker, addThin = B.addThin;
      var stageY = B.stageY, grassDensity = B.grassDensity, grassClumpDensity = B.grassClumpDensity;
      var grassAvoid = B.grassAvoid, tuftGeoLod = B.tuftGeoLod, clumpGeoLod = B.clumpGeoLod;

          // 所有接触阴影合成一个网格（省 draw call）
          var shg = new T.Group(); SHADOWS.forEach(function (o) { shg.add(o); });
          A.mergeByMaterial(shg, { allowTransparent: true }); g.add(shg);

    } },
    // 草是「地面覆盖」，不是细节：邻区也得有草，
    // 不然从农田看过去，小镇那头是一片光秃秃的绿板
    { name: 'grass', target: 'main', build: function (B) {
      var T = B.T, A = B.A, Q = B.Q;
      var g = B.g, gMain = B.gMain, gDetail = B.gDetail, gThin = B.gThin;
      var DENSE = B.DENSE, STATS = B.STATS, BLOCKERS = B.BLOCKERS, PROPS = B.PROPS, SHADOWS = B.SHADOWS;
      var clusters = B.clusters, bushPts = B.bushPts, FL = B.FL, R = B.R;
      var HOUSES = B.HOUSES, PATHS = B.PATHS, ZONE_PATHS = B.ZONE_PATHS, PLAZA = B.PLAZA,
          FARMS = B.FARMS, FRUIT = B.FRUIT, PINES = B.PINES, WINDMILL = B.WINDMILL;
      var shadowAt = B.shadowAt, addBlocker = B.addBlocker, addThin = B.addThin;
      var stageY = B.stageY, grassDensity = B.grassDensity, grassClumpDensity = B.grassClumpDensity;
      var grassAvoid = B.grassAvoid, tuftGeoLod = B.tuftGeoLod, clumpGeoLod = B.clumpGeoLod;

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
          if (window.WorldGrass) window.WorldGrass.merge(gf);
          // 第二层草：低矮圆头草团，只贴着墙根/栅栏脚/树下/路边（近景用原版造型，一个球都不少）
          var gfc = A.grassField({
            x0: -38, x1: 16, z0: -32, z1: 20,
            count: Q.get('clump') === '0' ? 0 : 520, seed: 202,
            density: grassClumpDensity, avoid: grassAvoid,
            geoFn: A.tuftBallGeo, sMin: .62, sRange: .62,
            yOf: function (x, z) { return stageY(x, z); },
            castShadow: false
          });
          if (window.WorldGrass) window.WorldGrass.merge(gfc);
          g.add(gfc);
          // 外圈草场：小镇那块归上面那两片，这里只管岛边上
          function outerAvoid(x, z) {
            if (x > -38.6 && x < 16.6 && z > -32.6 && z < 20.6) return true;
            return grassAvoid(x, z);
          }
          var gfo = A.grassField({
            x0: -58, x1: 41.5, z0: -58, z1: 58,
            count: Q.get('grass') === '0' ? 0 : 1500, seed: 303,
            density: grassDensity, avoid: outerAvoid,
            geoFn: tuftGeoLod,
            yOf: function (x, z) { return stageY(x, z); },
            castShadow: false
          });
          if (window.WorldGrass) window.WorldGrass.merge(gfo);
          g.add(gfo);
          var gfco = A.grassField({
            x0: -58, x1: 41.5, z0: -58, z1: 58,
            count: Q.get('clump') === '0' ? 0 : 320, seed: 404,
            density: grassClumpDensity, avoid: outerAvoid,
            geoFn: clumpGeoLod, sMin: .62, sRange: .62,
            yOf: function (x, z) { return stageY(x, z); },
            castShadow: false
          });
          if (window.WorldGrass) window.WorldGrass.merge(gfco);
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

    } },
    { name: 'merge', target: 'main', build: function (B) {
      var T = B.T, A = B.A;
      var gMain = B.gMain, gDetail = B.gDetail;
      // 整场景按材质合并：几百个网格压成几十个，手机上才跑得动
      A.mergeByMaterial(gMain);
      A.mergeByMaterial(gDetail);
      // 贴地的东西（翻过的土、石板底、接触阴影）不投影：
      // 它们的影子看不出来，但在阴影通道里会再画一遍，白白多一倍面数
      [gMain, gDetail].forEach(function (gg) {
        gg.traverse(function (o) {
          if (!o.isMesh || o.isInstancedMesh) return;
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          var bb = o.geometry.boundingBox;
          if (bb && (bb.max.y - bb.min.y) < .12 && bb.max.y < 1.2) o.castShadow = false;
        });
      });
    } }
    ]
  };
})();
