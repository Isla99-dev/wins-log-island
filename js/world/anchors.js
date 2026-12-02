/* 编号与落脚点注册表。
   id 一经发布不可改名、不可复用；落脚点用现成的相机模型 {t,d,th,ph}，不发明新概念。 */
window.WorldAnchors = (function () {
  var map = {}, list = [];
  function add(a) {
    if (!a || !a.id) return null;
    if (map[a.id]) return map[a.id];          // 同 id 不覆盖
    a.region = a.region || '';
    map[a.id] = a; list.push(a);
    return a;
  }
  function get(id) { return map[id] || null; }
  function all() { return list.slice(); }
  function byRegion(r) {
    return list.filter(function (a) { return a.region === r; });
  }
  function removeRegion(r) {
    list = list.filter(function (a) {
      if (a.region === r) { delete map[a.id]; return false; }
      return true;
    });
  }
  function count() { return list.length; }
  return { add: add, get: get, list: all, byRegion: byRegion, removeRegion: removeRegion, count: count };
})();
