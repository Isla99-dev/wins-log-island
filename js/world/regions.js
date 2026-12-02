/* 区域配置表 —— 世界就是这张表拼起来的。
   加一个区域 = 加一条配置 + 写一个 content 文件，主场景一行不用改。
   格子边长 96m = 2 × 区域半径：相邻两区陆地直接连着，没有水道、没有缝。 */
(function () {
  window.World = window.World || {};
  World.CellSize = 96;
  World.Regions = [
    { id: 'town', name: { zh: '小镇区', en: 'Town' }, cell: [0, 0], radius: 48, seed: 7,
      content: 'town', state: 'open', hash: 'town', houses: 9,
      links: [{ to: 'farm', kind: 'road' }, { to: 'orch', kind: 'road' }, { to: 'shore', kind: 'road' }],
      entryAnchors: ['town.gate.east', 'town.gate.south', 'town.gate.north'] },
    { id: 'farm', name: { zh: '农田牧场', en: 'Farm' }, cell: [1, 0], radius: 48, seed: 23,
      content: 'farm', state: 'open', hash: 'farm', houses: 0,
      links: [{ to: 'town', kind: 'road' }], entryAnchors: ['farm.gate.west'] },
    { id: 'orch', name: { zh: '果园', en: 'Orchard' }, cell: [0, -1], radius: 48, seed: 41,
      content: null, state: 'locked', hash: 'orch', houses: 0,
      links: [{ to: 'town', kind: 'road' }], entryAnchors: [] },
    { id: 'shore', name: { zh: '岸边码头', en: 'Shore' }, cell: [-1, 0], radius: 48, seed: 59,
      content: null, state: 'locked', hash: 'shore', houses: 0,
      links: [{ to: 'town', kind: 'road' }], entryAnchors: [] },
    { id: 'area_a', name: { zh: '待开垦·北', en: 'North Field' }, cell: [0, -2], radius: 48, seed: 71,
      content: null, state: 'locked', hash: 'area_a', houses: 0, links: [], entryAnchors: [] },
    { id: 'area_b', name: { zh: '待开垦·东北', en: 'Northeast Field' }, cell: [1, -1], radius: 48, seed: 83,
      content: null, state: 'locked', hash: 'area_b', houses: 0, links: [], entryAnchors: [] },
    { id: 'area_c', name: { zh: '待开垦·东南', en: 'Southeast Field' }, cell: [1, 1], radius: 48, seed: 97,
      content: null, state: 'locked', hash: 'area_c', houses: 0, links: [], entryAnchors: [] },
    { id: 'area_d', name: { zh: '待开垦·南', en: 'South Field' }, cell: [0, 1], radius: 48, seed: 103,
      content: null, state: 'locked', hash: 'area_d', houses: 0, links: [], entryAnchors: [] },
    { id: 'area_e', name: { zh: '待开垦·西南', en: 'Southwest Field' }, cell: [-1, 1], radius: 48, seed: 109,
      content: null, state: 'locked', hash: 'area_e', houses: 0, links: [], entryAnchors: [] }
  ];
  World.regionById = function (id) {
    for (var i = 0; i < World.Regions.length; i++) if (World.Regions[i].id === id) return World.Regions[i];
    return null;
  };
})();
