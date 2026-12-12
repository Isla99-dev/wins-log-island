// 新岛欢迎说明：每天弹一次、「不再提醒」、全新用户等 onboarding   node .test/island-tip.test.js
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(path.join(__dirname, "../js/ui/island-tip.js"), "utf8");
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("✗ " + n); } };
function env(opts) {
  opts = opts || {};
  const store = Object.assign({}, opts.ls || {});
  const els = {}, listeners = {};
  ["i3-tip", "i3-tipok", "i3-tipnever"].forEach(id => { els[id] = { hidden: true, handlers: {}, addEventListener(t, f) { this.handlers[t] = f; }, focus() {} }; });
  const doc = { getElementById: id => els[id] || null, addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); } };
  let now = opts.date || "2026-12-13T07:00:00";
  const RealDate = Date;
  const D = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } };
  const sb = { document: doc, localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    location: { hash: opts.hash || "", search: opts.search || "" }, Date: D, setTimeout: (f) => { f(); return 0; }, window: {} };
  if (opts.onboarding) sb.Onboarding = { isActive: () => true }, sb.window.Onboarding = sb.Onboarding;
  vm.createContext(sb);
  vm.runInContext(src + "\nthis.T = IslandTip;", sb);
  return { T: sb.T, els, store, listeners, setDate: d => { now = d; } };
}
// 1. 第一次：弹；点开始后今天不再弹；明天又弹
let e = env(); e.T.init();
ok(!e.els["i3-tip"].hidden, "今天第一次打开会弹");
e.els["i3-tipok"].handlers.click();
ok(e.els["i3-tip"].hidden && e.store["winslog-i3-tip-day"] === "2026-12-13", "点开始后关掉并记下今天");
let e2 = env({ ls: { "winslog-i3-tip-day": "2026-12-13" } }); e2.T.init();
ok(e2.els["i3-tip"].hidden, "同一天再打开不弹");
let e3 = env({ ls: { "winslog-i3-tip-day": "2026-12-13" }, date: "2026-12-14T07:00:00" }); e3.T.init();
ok(!e3.els["i3-tip"].hidden, "第二天早上又弹");
// 2. 不再提醒
let e4 = env(); e4.T.init(); e4.els["i3-tipnever"].handlers.click();
ok(e4.els["i3-tip"].hidden && e4.store["winslog-i3-tip-never"] === "1", "点不再提醒：关掉并记下");
let e5 = env({ ls: { "winslog-i3-tip-never": "1" }, date: "2027-01-05T07:00:00" }); e5.T.init();
ok(e5.els["i3-tip"].hidden, "不再提醒之后，以后每天都不弹");
// 3. 想再看一次
e5.T.replay(); ok(!e5.els["i3-tip"].hidden, "操作说明按钮 / replay 能再弹出来");
let e6 = env({ ls: { "winslog-i3-tip-never": "1" }, hash: "#tip" }); e6.T.init();
ok(!e6.els["i3-tip"].hidden, "网址加 #tip 能强制弹出");
// 4. 全新用户：等 onboarding
let e7 = env({ onboarding: true }); e7.T.init();
ok(e7.els["i3-tip"].hidden, "全新用户先不弹");
(e7.listeners["onboarding:done"] || []).forEach(f => f());
ok(!e7.els["i3-tip"].hidden, "onboarding 说完后再弹");
// 5. 旧岛不管
let e8 = env({ search: "?world=old" }); e8.T.init();
ok(e8.els["i3-tip"].hidden, "?world=old 时不动旧岛的说明");
// 6. Esc 关掉也算今天看过
let e9 = env(); e9.T.init(); (e9.listeners.keydown || []).forEach(f => f({ key: "Escape" }));
ok(e9.els["i3-tip"].hidden && e9.store["winslog-i3-tip-day"] === "2026-12-13", "Esc 关掉，今天不再弹");
console.log(`${pass} 项通过，${fail} 项失败`); process.exit(fail ? 1 : 0);
