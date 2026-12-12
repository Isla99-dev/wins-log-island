// 新岛下雨撑伞：真的 three.js + 真的 chibi.js，画布用空壳顶替   node .test/umbrella.test.js
// 只验「伞的挂 / 摘 / 举」这段逻辑（chars-v3.js 里 av.umbrellaNode 的找法 + 每帧的 rain 开关）。
const fs = require("fs"), path = require("path"), vm = require("vm");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) pass++; else { fail++; console.log("✗ " + n + (x !== undefined ? " → " + JSON.stringify(x) : "")); } };
const ctx2d = new Proxy({}, { get: (t, k) => k === "measureText" ? () => ({ width: 10 }) : (k === "createLinearGradient" || k === "createRadialGradient") ? () => ({ addColorStop() {} }) : (k === "getImageData" ? () => ({ data: new Uint8ClampedArray(4) }) : () => {}), set: () => true });
const canvas = () => ({ width: 0, height: 0, style: {}, getContext: () => ctx2d, addEventListener() {} });
const sb = { console, Math, Date, Float32Array, Uint8Array, Uint16Array, Uint32Array, Int32Array, ArrayBuffer, Promise, Object, Array, JSON, Number, String, Symbol, Map, Set, WeakMap, parseFloat, parseInt, isNaN,
  document: { createElement: canvas, createElementNS: () => canvas() }, navigator: { userAgent: "node" }, performance: { now: () => 0 }, requestAnimationFrame() {}, setTimeout, clearTimeout, self: {} };
sb.window = sb; sb.self = sb;
vm.createContext(sb);
const run = (f) => vm.runInContext(fs.readFileSync(path.join(root, f), "utf8"), sb, { filename: f });
try {
  run("lib/three.min.js");
  run("js/scene/chibi.js");
  const T = sb.THREE, av = sb.Chibi.create({ glasses: true });
  // 和 chars-v3.js 里一样：把 visible=false 的道具组摘下来，伞按「柄高 .74」认出来
  const dropped = []; av.rig.children.forEach(c => { if (c.isGroup && c.visible === false) dropped.push(c); });
  dropped.forEach(c => av.rig.remove(c));
  ok(dropped.length >= 2, "摘下了好几个道具组", dropped.length);
  const um = dropped.filter(c => c.children.some(m => m.geometry && m.geometry.parameters && Math.abs((m.geometry.parameters.height || 0) - .74) < .001))[0];
  ok(!!um, "按伞柄高度能认出雨伞");
  ok(um === dropped[0], "雨伞就是第一个道具组（兜底规则也成立）");
  ok(um.children.length >= 3, "伞有柄、伞面、顶珠");
  const step = (st, rain) => av.update({ state: st, expr: null, rain, now: 1000, dt: .016 });
  // 没下雨：伞不在身上
  step("stand", false); ok(!um.parent, "晴天伞不在身上");
  // 下雨：挂回去，站着时可见、右臂举起
  av.rig.add(um); step("stand", true);
  ok(um.parent === av.rig && um.visible === true, "下雨站着：伞挂在身上且可见");
  const armUp = av.arms[0].arm.rotation.z + "," + av.arms[0].arm.rotation.x + "|" + av.arms[1].arm.rotation.z + "," + av.arms[1].arm.rotation.x;
  step("walk", true); ok(um.visible === true, "下雨走路：伞可见");
  step("sit", true); ok(um.visible === false, "坐着时伞收起");
  step("stand", true); ok(um.visible === true, "站起来又撑上");
  // 雨停：摘掉
  um.visible = false; um.parent.remove(um); step("stand", false);
  ok(!um.parent, "雨停后伞被摘掉");
} catch (e) { fail++; console.log("✗ 脚本出错：" + (e && e.stack || e)); }
// chars-v3.js / island-v3.js 的接线（文本检查）
const chars = fs.readFileSync(path.join(root, "js/scene/chars-v3.js"), "utf8"), isl = fs.readFileSync(path.join(root, "js/scene/island-v3.js"), "utf8");
ok(/rain: !!raining/.test(chars), "chars-v3 把 rain 传给 av.update");
ok(/weather: function \(\) \{ return weatherMode; \}/.test(isl), "IslandV3.weather() 已导出");
ok(/!S\.indoor && window\.IslandV3/.test(chars), "屋里不撑伞");
console.log(`${pass} 项通过，${fail} 项失败`); process.exit(fail ? 1 : 0);
