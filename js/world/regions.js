/* 区域配置表 —— 世界就是这张表拼起来的。
   加一个区域 = 加一条配置 + 写一个 content 文件，主场景一行不用改。
   格子边长 96m = 2 × 区域半径：相邻两区陆地直接连着，没有水道、没有缝。

   gates = 这个区域的「门口」：每条对外的土路都要通到一个门口（路的落点），
   门口放一块路牌，并登记成落脚点 <区域>.gate.<方向>。
   通向已开放区（wall:false）→ 路接着走，牌子只写区域名；
   通向未开放区（wall:true）→ 路到门口为止，牌子写「区域名 + 还没开放」，
   门口外面是木栅栏和一排树墙。 */
(function () {
  window.World = window.World || {};
  World.CellSize = 96;
  World.Regions = [
    { id: 'town', name: { zh: '小镇区', en: 'Town' }, sign: { zh: '小镇区', en: 'Town' },
      cell: [0, 0], radius: 48, seed: 7,
      content: 'town', state: 'open', hash: 'town', houses: 9,
      links: [{ to: 'farm', kind: 'road' }, { to: 'orch', kind: 'road' }, { to: 'shore', kind: 'road' }],
      gates: [
        { id: 'town.gate.east', dir: 'e', to: 'farm', x: 44.0, z: 6.4, wall: false, dirv: [1, 0],
          name: { zh: '东口（往农田）', en: 'East Gate (to Farm)' } },
        { id: 'town.gate.north', dir: 'n', to: 'orch', x: -13.0, z: -48.0, wall: false, dirv: [0, -1],
          name: { zh: '北岔路（往果园）', en: 'North Road (to Orchard)' } },
        { id: 'town.gate.south', dir: 's', to: 'shore', x: -32.0, z: 48.0, wall: true, dirv: [-0.12, 1],
          name: { zh: '南口（往码头）', en: 'South Gate (to Shore)' } }
      ] },
    { id: 'farm', name: { zh: '农田牧场区', en: 'Farm' }, sign: { zh: '农田牧场区', en: 'Farm' },
      cell: [1, 0], radius: 48, seed: 23,
      content: 'farm', state: 'open', hash: 'farm', houses: 0,
      links: [{ to: 'town', kind: 'road' }],
      gates: [
        { id: 'farm.gate.west', dir: 'w', to: 'town', x: 44.0, z: 6.4, wall: false, dirv: [-1, 0],
          name: { zh: '西口（回小镇）', en: 'West Gate (to Town)' } },
        { id: 'farm.gate.east', dir: 'e', to: 'area_f', x: 144.0, z: 0.0, wall: true, dirv: [1, 0],
          name: { zh: '东口（还没开垦）', en: 'East Gate (unclaimed)' } }
      ] },
    { id: 'orch', name: { zh: '果园', en: 'Orchard' }, sign: { zh: '果园', en: 'Orchard' },
      cell: [0, -1], radius: 48, seed: 41,
      content: 'orch', state: 'open', hash: 'orch', houses: 0,
      links: [{ to: 'town', kind: 'road' }, { to: 'area_a', kind: 'road' }], gates: [
        { id: 'orch.gate.south', dir: 's', to: 'town', x: -13.0, z: -48.0, wall: false, dirv: [0, 1],
          name: { zh: '南口（回小镇）', en: 'South Gate (to Town)' } },
        { id: 'orch.gate.north', dir: 'n', to: 'area_a', x: 0.0, z: -144.0, wall: true, dirv: [0, -1],
          name: { zh: '北口（还没开垦）', en: 'North Gate (unclaimed)' } }
      ] },
    { id: 'shore', name: { zh: '岸边码头', en: 'Shore' }, sign: { zh: '岸边码头', en: 'Shore' },
      cell: [-1, 0], radius: 48, seed: 59,
      content: null, state: 'locked', hash: 'shore', houses: 0,
      links: [{ to: 'town', kind: 'road' }], gates: [] },
    { id: 'area_a', name: { zh: '待开垦·北', en: 'North Field' }, sign: { zh: '待开垦', en: 'Unclaimed' },
      cell: [0, -2], radius: 48, seed: 71,
      content: null, state: 'locked', hash: 'area_a', houses: 0, links: [], gates: [] },
    { id: 'area_b', name: { zh: '待开垦·东北', en: 'Northeast Field' }, sign: { zh: '待开垦', en: 'Unclaimed' },
      cell: [1, -1], radius: 48, seed: 83,
      content: null, state: 'locked', hash: 'area_b', houses: 0, links: [], gates: [] },
    { id: 'area_c', name: { zh: '待开垦·东南', en: 'Southeast Field' }, sign: { zh: '待开垦', en: 'Unclaimed' },
      cell: [1, 1], radius: 48, seed: 97,
      content: null, state: 'locked', hash: 'area_c', houses: 0, links: [], gates: [] },
    { id: 'area_d', name: { zh: '待开垦·南', en: 'South Field' }, sign: { zh: '待开垦', en: 'Unclaimed' },
      cell: [0, 1], radius: 48, seed: 103,
      content: null, state: 'locked', hash: 'area_d', houses: 0, links: [], gates: [] },
    { id: 'area_e', name: { zh: '待开垦·西南', en: 'Southwest Field' }, sign: { zh: '待开垦', en: 'Unclaimed' },
      cell: [-1, 1], radius: 48, seed: 109,
      content: null, state: 'locked', hash: 'area_e', houses: 0, links: [], gates: [] },
    { id: 'area_f', name: { zh: '待开垦·东', en: 'East Field' }, sign: { zh: '待开垦', en: 'Unclaimed' },
      cell: [2, 0], radius: 48, seed: 127,
      content: null, state: 'locked', hash: 'area_f', houses: 0, links: [], gates: [] }
  ];
  World.regionById = function (id) {
    for (var i = 0; i < World.Regions.length; i++) if (World.Regions[i].id === id) return World.Regions[i];
    return null;
  };
})();
