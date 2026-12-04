/* M3.5：小人的家（HOME）
   —— 这栋房子是「18/19/20 号摆放点所在的那栋独立红顶房」
   —— 房屋数据来源：js/world/content/town.js 的 HOUSES（index 8）
       id  = town.house.8
       位置 = (-13.5, -26.0)，rot = 0
       墙是奶黄（wallButter），屋顶是砖红（roofBrick）→ 就是那栋「独立红顶房」
       位置在北岔路尽头（PATHS 的第二条：(-11.9,-6.9) → (-13.4,-21.6)），
       离其它 9 栋房子最远，是镇子北边单独站着的一栋。
   —— door = 门口：小人的家门口（房子正前方 DOOR_DIST 米，正对着门）
   —— cam  = 相机锚点：站在门外 16m 看这栋房子（和 town.house.8 的落脚点机位一致）
   —— 门口前方那块空地不放摆放点（p18/p19/p20 都在房子侧后方，不挡门口）

   本轮只把数据准备好：出生点用它；开场定格（M2.5）下一轮再做。 */
window.WorldHome = (function () {
  /* 房子 id —— 要改「小人的家」就改这一行 */
  var HOUSE_ID = "town.house.8";

  /* 门口离房子中心多远（沿房子正前方，也就是门朝着的方向）
     —— 屋身 5.2×4.4（半深 2.2），门板在 2.24，门垫到 2.95，
        房子的碰撞盒半深 2.45，判「能不能站」的盒子半深 3.0。
        站门口得站在 3.2：既不会被判成「进屋」，又正好踩在门垫外沿、
        北岔路的尽头。 */
  var DOOR_DIST = 3.2;

  var HOME = {
    houseId: HOUSE_ID,
    /* 门口位置（世界坐标）：房子正前方 DOOR_DIST 米，门朝着 +z */
    door: { x: -13.5, z: -26.0 + DOOR_DIST },
    /* 相机锚点：站在门外 16m 看这栋房子（ph=0 = 人眼高度，th=0 = 从 +z 方向看） */
    cam: { t: [-13.5, 1.6, -26.0], d: 16, th: 0, ph: 0 },
    /* 门口的落脚点 id（WorldAnchors 里注册的，方便以后传送过去） */
    anchorId: HOUSE_ID
  };

  /* 从房屋数据里核对一遍，防止内容改了这里的坐标却忘了同步 */
  function verify() {
    var hs = (window.WorldContent && WorldContent.town && WorldContent.town.data &&
              WorldContent.town.data.HOUSES) || [];
    for (var i = 0; i < hs.length; i++) {
      if (hs[i].id !== HOUSE_ID) continue;
      var H = hs[i];
      var s = Math.sin(H.rot || 0), c = Math.cos(H.rot || 0);
      HOME.door = { x: H.x + s * DOOR_DIST, z: H.z + c * DOOR_DIST };
      HOME.cam = { t: [H.x, 1.6, H.z], d: 16, th: H.rot || 0, ph: 0 };
      HOME.name = H.name || null;
      HOME.house = { x: H.x, z: H.z, rot: H.rot || 0 };
      return HOME;
    }
    return HOME;
  }

  try { verify(); } catch (e) { }

  return {
    HOME: HOME,
    verify: verify,
    /* 小人出生点：门口 */
    spawn: function () { return { x: HOME.door.x, z: HOME.door.z }; }
  };
})();
