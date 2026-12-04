/* M3：能摆的东西 + 能摆的位置
   —— ITEMS：商店的货（价格、文案键、每种最多几个）
   —— SPOTS：预设的摆放格子（固定点，不做自由拖放）

   这些点是怎么来的（一次性算出来的，写死在这儿，运行时不现找）：
     按每栋房子的前后院和侧边生成 81 个候选点，逐个用真场景的数据筛：
       · 不在路上        离路面 ≥ 1.4m
       · 不在房子里      离房子外墙 ≥ 1.4m
       · 不压道具        离栅栏 / 邮箱 / 花坛 / 木桶等 ≥ 1.0m
       · 不压草          草丛密度 = 0，稀草密度 ≤ 0.18
       · 不靠岸          离草边 ≥ 5m
       · 互相之间        ≥ 2.4m
     剩下 20 个点，覆盖 9 栋房子，每栋 2~3 个。
     检查图见 交付/M3-点击和商店/摆放格子检查图.png

   改位置只改这个表就行（x / z 是世界坐标，rot 是朝向，0 = 正面朝 +z）。 */
window.WorldPlaces = (function () {
  /* 每种物品：id / 价格 / 名字键 / 说明键 / 最多几个 */
  var ITEMS = [
    /* blob = 接触阴影的大小；h = 物件中心离地多高；r = 点它时用的球代理半径（好点中） */
    { id: "flowers", price: 20, nameKey: "i3.item.flowers", noteKey: "i3.item.flowersNote", max: 8, blob: [.26, .26], h: .16, r: .34 },
    { id: "bush", price: 25, nameKey: "i3.item.bush", noteKey: "i3.item.bushNote", max: 8, blob: [.34, .34], h: .28, r: .40 },
    { id: "pot", price: 30, nameKey: "i3.item.pot", noteKey: "i3.item.potNote", max: 8, blob: [.28, .28], h: .26, r: .36 },
    { id: "bench", price: 40, nameKey: "i3.item.bench", noteKey: "i3.item.benchNote", max: 8, blob: [.85, .28], h: .38, r: .55 }
  ];

  /* 预设格子 */
  var SPOTS = [
    { id: "p01", x: -36.65, z: -5.78, rot: 0.21, near: "town.house.0" },
    { id: "p02", x: -27.07, z: -7.83, rot: 0.21, near: "town.house.0" },
    { id: "p03", x: -32.86, z: -11.5, rot: 0.21, near: "town.house.0" },
    { id: "p04", x: -16.07, z: -10.23, rot: 0.21, near: "town.house.1" },
    { id: "p05", x: -21.86, z: -13.9, rot: 0.21, near: "town.house.1" },
    { id: "p06", x: -7.45, z: -12.18, rot: 0.21, near: "town.house.2" },
    { id: "p07", x: 2.13, z: -14.23, rot: 0.21, near: "town.house.2" },
    { id: "p08", x: 13.23, z: -16.63, rot: 0.21, near: "town.house.3" },
    { id: "p09", x: 7.44, z: -20.3, rot: 0.21, near: "town.house.3" },
    { id: "p10", x: -21.05, z: 7.58, rot: 3.35, near: "town.house.4" },
    { id: "p11", x: -24.84, z: 13.3, rot: 3.35, near: "town.house.4" },
    { id: "p12", x: -9.95, z: 5.18, rot: 3.35, near: "town.house.5" },
    { id: "p13", x: -13.74, z: 10.9, rot: 3.35, near: "town.house.5" },
    { id: "p14", x: 1.05, z: 2.78, rot: 3.35, near: "town.house.6" },
    { id: "p15", x: -2.74, z: 8.5, rot: 3.35, near: "town.house.6" },
    { id: "p16", x: 12.05, z: 0.38, rot: 3.35, near: "town.house.7" },
    { id: "p17", x: 8.26, z: 6.1, rot: 3.35, near: "town.house.7" },
    { id: "p18", x: -9.6, z: -20.2, rot: 0, near: "town.house.8" },
    { id: "p19", x: -8.6, z: -25.8, rot: 0, near: "town.house.8" },
    { id: "p20", x: -13.5, z: -30.6, rot: 0, near: "town.house.8" }
  ];

  function item(id) {
    for (var i = 0; i < ITEMS.length; i++) if (ITEMS[i].id === id) return ITEMS[i];
    return null;
  }
  function spot(id) {
    for (var i = 0; i < SPOTS.length; i++) if (SPOTS[i].id === id) return SPOTS[i];
    return null;
  }
  return { ITEMS: ITEMS, SPOTS: SPOTS, item: item, spot: spot };
})();
