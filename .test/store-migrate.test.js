/*
 * 金币账本 + 存档迁移（版本 3 → 4）· 逻辑单测
 * 跑法：node .test/store-migrate.test.js   （在仓库根目录）
 *
 * 测的东西：
 *   1. 迁移只加字段：余额、摆件、任务、树一个都不许变
 *   2. 迁移失败（改坏数据 / 直接抛错）→ 原存档不被覆盖，还能回到版本 3
 *   3. spendCoins / earnCoins 的规矩：余额不足拒绝、余额不为负、每次变动写流水
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '  \u2192  ' + extra : '')); }
}
function eq(a, b, name) { ok(a === b, name, '\u5f97\u5230 ' + JSON.stringify(a) + '\uff0c\u671f\u671b ' + JSON.stringify(b)); }

// 一份「用了一阵子」的版本 3 存档：做过的任务、买过的东西、种过的田、栽的树都有
function seedV3() {
  return {
    version: 3,
    days: {
      '2026-11-20': { tasks: [{ id: 'a1', text: 'x', createdAt: 1, doneAt: 2 }, { id: 'a2', text: 'y', createdAt: 3, doneAt: null }] },
      '2026-11-25': { tasks: [{ id: 'b1', text: 'z', createdAt: 4, doneAt: 5 }, { id: 'b2', text: 'w', createdAt: 6, doneAt: 7 }] }
    },
    island: {
      spent: 55, rain: true,
      objs: [
        { type: 'bench', x: -3.2, z: 4.1, rot: .3, date: '2026-11-21' },
        { type: 'flowers', x: 1.4, z: -2.2, rot: 0, date: '2026-11-22' },
        { type: 'lamp', x: 8.8, z: 6.6, rot: 1.1, date: '2026-11-26' }
      ],
      trees: { 'a1': '-12,-4', 'b1': '3,7' }
    },
    farm: {
      fields: [{ id: 'f1', x: 1, z: 2, rot: 0, built: true, crop: { type: 'wheat', progressMs: 0, stage: 0, ready: false, sown: false, tutorial: false } }],
      inventory: { wheat: 4 }, spent: 15, tutorial: true
    },
    meta: { onboarded: 1 }
  };
}

// 搭一个假的浏览器环境；patch 可以改 store.js 的源码（用来故意搞坏迁移）
function makeEnv(seed, patch) {
  const store = Object.assign({}, seed || {});
  const localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  const sandbox = {
    localStorage, console, Date, Math, JSON,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {}
  };
  const ctx = vm.createContext(sandbox);
  ctx.window = ctx;
  ctx.document = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} };
  ['js/game/farm-config.js', 'js/data/store.js'].forEach(f => {
    let src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (patch && f === 'js/data/store.js') src = patch(src);
    vm.runInContext(src, ctx, { filename: f });
  });
  return { ctx, store };
}

const KEY = 'winslog-island-v1';

console.log('\n\u30101\u3011\u8fc1\u79fb\uff1a\u53ea\u52a0\u5b57\u6bb5\uff0c\u4f59\u989d\u548c\u6446\u4ef6\u4e00\u4e2a\u5b57\u4e0d\u53d8');
{
  const seed = seedV3();
  const raw = JSON.stringify(seed);
  const { ctx, store } = makeEnv({ [KEY]: raw });
  const S = ctx.Store;
  const coinsBefore = S.coins();
  const objsBefore = JSON.stringify(S.island().objs);
  eq(S.island().version || 3, 3, '\u8bfb\u8fdb\u6765\u65f6\u7248\u672c\u662f 3');
  const after = JSON.parse(store[KEY]);
  eq(after.version, 4, '\u5347\u5230\u7248\u672c 4');
  eq(S.coins(), coinsBefore, '\u4f59\u989d\u5347\u7ea7\u524d\u540e\u4e00\u81f4');
  eq(JSON.stringify(S.island().objs), objsBefore, '\u5df2\u6446\u653e\u7684\u7269\u54c1\u5347\u7ea7\u524d\u540e\u4e00\u81f4');
  eq(S.island().spent, 55, 'island.spent \u539f\u6837\u4fdd\u7559');
  eq(S.farm().spent, 15, 'farm.spent \u539f\u6837\u4fdd\u7559');
  eq(Object.keys(S.island().trees).length, 2, '\u6811\u7684\u6570\u91cf\u4e0d\u53d8');
  eq(S.island().earned, 0, '\u65b0\u589e island.earned \u9ed8\u8ba4 0');
  ok(Array.isArray(S.island().ledger) && S.island().ledger.length === 0, '\u65b0\u589e island.ledger \u7a7a\u6570\u7ec4');
  ok(store[KEY + '.before-migrate-v3'], '\u5347\u7ea7\u524d\u7684\u5907\u4efd\u5b58\u4e0b\u6765\u4e86');
  eq(JSON.parse(store[KEY + '.before-migrate-v3']).version, 3, '\u5907\u4efd\u91cc\u662f\u539f\u6765\u7684\u7248\u672c 3');
  eq(JSON.parse(store[KEY + '.before-migrate-v3']).island.objs.length, 3, '\u5907\u4efd\u91cc\u7684\u6446\u4ef6\u90fd\u5728');
}

console.log('\n\u30102\u3011\u8fc1\u79fb\u5931\u8d25\uff1a\u539f\u5b58\u6863\u4e0d\u88ab\u8986\u76d6\uff0c\u80fd\u56de\u5230\u7248\u672c 3');
{
  // 故意搞坏：把迁移写成会改余额的（多扣 100）
  const patch = src => src.replace(
    'if (typeof s.earned !== "number" || !isFinite(s.earned)) s.earned = 0;',
    'if (typeof s.earned !== "number" || !isFinite(s.earned)) s.earned = 0; s.spent = (s.spent || 0) + 100;'
  );
  const seed = seedV3();
  const raw = JSON.stringify(seed);
  const { ctx, store } = makeEnv({ [KEY]: raw }, patch);
  const S = ctx.Store;
  const kept = JSON.parse(store[KEY]);
  eq(kept.version, 3, '\u539f\u5b58\u6863\u8fd8\u662f\u7248\u672c 3\uff08\u6ca1\u88ab\u5347\u7ea7\u8986\u76d6\uff09');
  eq(kept.island.spent, 55, '\u539f\u5b58\u6863\u7684 island.spent \u6ca1\u88ab\u6539');
  eq(kept.island.objs.length, 3, '\u539f\u5b58\u6863\u7684\u6446\u4ef6\u90fd\u5728');
  eq(S.coins(), 60 + 3 * 10 - 55 - 15, '\u9875\u9762\u4e0a\u7528\u7684\u4f59\u989d\u8fd8\u662f\u5347\u7ea7\u524d\u7684\u90a3\u4e2a');
  ok(store[KEY + '.before-migrate-v3'], '\u80fd\u4ece before-migrate-v3 \u56de\u5230\u7248\u672c 3');
}
{
  // 故意搞坏：迁移直接抛错
  const patch = src => src.replace(
    '3: function (d) {',
    '3: function (d) { throw new Error("boom");'
  );
  const seed = seedV3();
  const raw = JSON.stringify(seed);
  const { ctx, store } = makeEnv({ [KEY]: raw }, patch);
  const S = ctx.Store;
  const kept = JSON.parse(store[KEY]);
  eq(kept.version, 3, '\u9047\u5230\u5f02\u5e38\u65f6\u539f\u5b58\u6863\u6ca1\u88ab\u8986\u76d6');
  eq(S.coins(), 60 + 3 * 10 - 55 - 15, '\u4f59\u989d\u4e0d\u53d8');
}

console.log('\n\u30103\u3011\u91d1\u5e01\u8d26\u672c');
{
  const seed = seedV3();
  const { ctx } = makeEnv({ [KEY]: JSON.stringify(seed) });
  const S = ctx.Store;
  const c0 = S.coins();
  eq(c0, 60 + 3 * 10 - 55 - 15, '\u521d\u59cb\u4f59\u989d\u5bf9\u5f97\u4e0a');
  // 余额不够
  const bad = S.spendCoins(c0 + 1, 'shop.bench');
  eq(bad.ok, false, '\u4f59\u989d\u4e0d\u591f\u65f6\u62d2\u7edd');
  eq(bad.code, 'insufficient', '\u8fd4\u56de\u7684\u662f insufficient');
  eq(bad.need, c0 + 1 - c0, '\u8fd4\u56de\u8fd8\u5dee\u591a\u5c11');
  eq(S.coins(), c0, '\u62d2\u7edd\u540e\u4f59\u989d\u4e00\u6b21\u4e0d\u53d8');
  eq(S.ledger().length, 0, '\u62d2\u7edd\u7684\u65f6\u5019\u4e0d\u5199\u6d41\u6c34');
  // 刚好够
  const ok1 = S.spendCoins(c0, 'shop.lantern');
  eq(ok1.ok, true, '\u5f53\u597d\u591f\u65f6\u6210\u529f');
  eq(S.coins(), 0, '\u4f59\u989d\u53d8\u6210 0\uff08\u4e0d\u4f1a\u662f\u8d1f\u6570\uff09');
  ok(S.coins() >= 0, '\u4f59\u989d\u6c38\u8fdc\u4e0d\u4e3a\u8d1f');
  eq(S.ledger().length, 1, '\u82b1\u4e86\u94b1\u5199\u4e00\u6761\u6d41\u6c34');
  eq(S.ledger()[0].amt, -c0, '\u6d41\u6c34\u91d1\u989d\u662f\u8d1f\u6570');
  eq(S.ledger()[0].reason, 'shop.lantern', '\u6d41\u6c34\u5e26\u539f\u56e0');
  eq(S.ledger()[0].bal, 0, '\u6d41\u6c34\u5e26\u53d8\u52a8\u540e\u7684\u4f59\u989d');
  ok(typeof S.ledger()[0].t === 'number', '\u6d41\u6c34\u5e26\u65f6\u95f4\u6233');
  // 赚回来
  const e1 = S.earnCoins(25, 'gift');
  eq(e1.ok, true, '\u8d5a\u91d1\u5e01\u6210\u529f');
  eq(S.coins(), 25, '\u4f59\u989d\u5bf9\u4e0a');
  eq(S.island().earned, 25, 'island.earned \u8bb0\u4e0b\u6765\u4e86');
  eq(S.ledger().length, 2, '\u53c8\u591a\u4e00\u6761\u6d41\u6c34');
  eq(S.ledger()[1].amt, 25, '\u8d5a\u94b1\u7684\u6d41\u6c34\u91d1\u989d\u662f\u6b63\u6570');
  // \u5199\u78c1\u540e\u91cd\u8f7d\uff0c\u6d41\u6c34\u548c\u4f59\u989d\u8fd8\u5728
  const raw = ctx.localStorage.getItem(KEY);
  const again = makeEnv({ [KEY]: raw });
  eq(again.ctx.Store.coins(), 25, '\u5237\u65b0\u540e\u4f59\u989d\u8fd8\u5728');
  eq(again.ctx.Store.ledger().length, 2, '\u5237\u65b0\u540e\u6d41\u6c34\u8fd8\u5728');
}

console.log('\n\u30104\u3011\u8d26\u672c\u53ea\u6709\u4e00\u4e2a\u5165\u53e3');
{
  const seed = seedV3();
  const { ctx } = makeEnv({ [KEY]: JSON.stringify(seed) });
  const S = ctx.Store;
  ok(typeof S.spendCoins === 'function' && typeof S.earnCoins === 'function', 'spendCoins / earnCoins \u90fd\u5728');
  ok(typeof S.ledger === 'function', 'ledger() \u5728');
  ok(typeof S.coins === 'function', 'coins() \u5728');
}

console.log('\n\u3010\u7ed3\u679c\u3011\u901a\u8fc7 ' + pass + ' \u9879\uff0c\u5931\u8d25 ' + fail + ' \u9879');
process.exit(fail ? 1 : 0);

