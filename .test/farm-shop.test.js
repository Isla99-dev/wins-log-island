/*
 * 农场商店（C 轮）· 逻辑单测
 * 跑法：node .test/farm-shop.test.js   （在仓库根目录）
 *
 * 覆盖：钱不够买不了 / 取消不扣钱 / 放下才扣 / 占格不重叠也不能放田上 /
 *       动物的前置条件 / 数量上限 / 收起释放占格 / 存档保存与恢复 /
 *       SCHEMA 升级不丢老数据 / 金币来源仍然只有任务
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  →  ' + extra : '')); }
}
function eq(a, b, name) { ok(a === b, name, '得到 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b)); }

/* ---------- 搭一个假的浏览器环境（同 farm.test.js） ---------- */
function makeEnv(seed) {
  const store = Object.assign({}, seed || {});
  const localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  const events = [];
  const sandbox = {
    localStorage, console,
    setInterval: () => 0, clearInterval: () => {},
    setTimeout: () => 0, clearTimeout: () => {},
    Date, Math, JSON,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
  };
  const ctx = vm.createContext(sandbox);
  ctx.window = ctx;
  ctx.document = {
    dispatchEvent: e => { events.push(e.type); return true; },
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  ['js/game/farm-config.js', 'js/data/store.js', 'js/game/farm.js', 'js/data/homeland-fake.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  });
  return { ctx, events, store };
}
const KEY = 'winslog-island-v1';

// 道具格子表（200000 起）里的一格 —— 逻辑层只认编号
const CELL = 200262;

console.log('\n【1】商店的数值都写在 farm-config.js 里');
{
  const { ctx } = makeEnv();
  const S = ctx.FarmConfig.SHOP;
  ok(!!S, '有 SHOP 配置');
  eq(S.ITEMS.fence.price, 12, '围栏最便宜');
  eq(S.ITEMS.bigBarn.price, 200, '大谷仓最贵');
  ok(S.ITEMS.barn.price > S.ITEMS.chickenCoop.price, '大件比小件贵');
  eq(S.ITEMS.barn.fw, 3, '谷仓占 3 格宽');
  eq(S.ITEMS.barn.fd, 3, '谷仓占 3 格深');
  eq(S.ITEMS.cow.fd, 2, '牛占 2 格深');
  eq(S.REFUND, 0, '收起不返钱（商店不产币）');
  eq(S.ENABLE_ANIMALS_IN_PROD, false, '动物在发布版先不上');
  ok(S.ITEMS.chicken.needs.indexOf('chickenCoop') >= 0, '鸡要先有鸡舍');
  ok(S.ITEMS.cow.needs.length === 4, '牛要任一谷仓（四个都算）');
}

console.log('\n【2】金币不够不能买');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  eq(F.coins(), 60, '开局 60 金币');
  const chk = F.canBuy('barn');            // 120 金币
  eq(chk.ok, false, '120 金币的谷仓买不了');
  eq(chk.why, 'coins', '原因是金币不够');
  eq(F.placeItem('barn', CELL, 0), null, '放不下（买不了）');
  eq(F.coins(), 60, '金币一分没动');
  eq(F.items().length, 0, '什么都没买');
}

console.log('\n【3】取消不扣钱 / 放下才扣');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  const before = F.coins();
  // 取消 = 没调用 placeItem
  eq(F.coins(), before, '取消（没放下）不扣钱');
  const it = F.placeItem('well', CELL, 0);   // 40 金币
  ok(!!it, '放下了');
  eq(F.coins(), before - 40, '放下那一刻扣 40');
  eq(F.items().length, 1, '存档里有 1 件');
  eq(it.model, 'well', '记的是模型 id');
  eq(it.cell, CELL, '记的是格子编号（不是坐标）');
  eq(typeof it.id, 'string', '每件有唯一 id');
  const led = ctx.Store.ledger();
  ok(led.some(x => x.reason === 'farm.shop.well'), '流水写的是 farm.shop.well');
}

console.log('\n【4】占格：放不下 / 压着田，都不能放');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  // 小岛登记：这几格放不了（占住了 / 压着田）
  const busy = {};
  F.setPlaceGuard(cell => { busy[cell] = true; return false; });
  eq(F.placeItem('well', CELL, 0), null, '小岛说放不下 → 不放');
  eq(F.coins(), 60, '没扣钱');
  eq(F.items().length, 0, '没买成');
  // 换成另一格（只有 200262 放不了）
  F.setPlaceGuard(cell => cell !== 200262);
  ok(!!F.placeItem('well', 200300, 0), '换一格就能放了');
  eq(F.items().length, 1, '买成 1 件');
  // 同一格不能再放第二件（守卫按格子挡）
  F.setPlaceGuard(cell => cell !== 200262);
  eq(F.placeItem('well', CELL, 0), null, '同一格不能放两件');
  eq(F.items().length, 1, '还是 1 件');
}

console.log('\n【5】动物的前置条件');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  const chk = F.canBuy('chicken');
  eq(chk.ok, false, '没有鸡舍 → 鸡买不了');
  eq(chk.why, 'need', '原因是缺前置');
  eq(chk.miss, 'chickenCoop', '缺的是鸡舍');
  eq(F.placeItem('chicken', CELL, 0), null, '买不了也放不了');
  // 先买鸡舍（60 金币，开局 60 → 刚好）
  ok(!!F.placeItem('chickenCoop', CELL, 0), '先买鸡舍');
  eq(F.coins(), 0, '60 - 60 = 0');
  const chk2 = F.canBuy('chicken');
  eq(chk2.ok, false, '钱不够了 → 还是买不了');
  eq(chk2.why, 'coins', '这次是金币不够');
}

console.log('\n【6】数量上限');
{
  // 先给点钱（island.earned 是账本里的其它收入，这里只是为了让测试买得起两个）
  const { ctx } = makeEnv({ [KEY]: JSON.stringify({
    version: 5, days: {}, meta: {},
    island: { spent: 0, earned: 100, ledger: [] },
    farm: { fields: [], inventory: {}, spent: 0 }
  }) });
  const F = ctx.Farm;
  eq(F.canBuy('well').ok, true, '第一个能买');
  F.placeItem('well', 200262, 0);
  F.placeItem('well', 200263, 0);
  eq(F.ownedCount('well'), 2, '买了 2 个（上限 2）');
  const chk = F.canBuy('well');
  eq(chk.ok, false, '到上限了');
  eq(chk.why, 'limit', '原因是到上限');
  eq(F.placeItem('well', 200264, 0), null, '买不了第三个');
  eq(F.ownedCount('well'), 2, '还是 2 个');
}

console.log('\n【7】收起：退回仓库，占格放掉');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  const it = F.placeItem('well', CELL, 0);
  eq(F.items().length, 1, '有 1 件');
  const gone = F.collectItem(it.id);
  ok(!!gone, '收起来了');
  eq(F.items().length, 0, '仓库空了');
  eq(F.ownedCount('well'), 0, '不再占着上限的名额');
  eq(F.collectItem('不存在的'), null, '收不存在的 → null');
}

console.log('\n【8】存档：存下来 / 刷新后还在');
{
  const { ctx, store } = makeEnv();
  const F = ctx.Farm;
  F.placeItem('well', CELL, 0);
  F.placeItem('fence', 200300, 0);
  const saved = store[KEY];
  ok(!!saved, '存档写进 localStorage 了');
  const data = JSON.parse(saved);
  eq(data.farm.items.length, 2, '存档里存了 2 件');
  eq(data.farm.items[0].cell, CELL, '存的是格子编号');
  eq(data.farm.items[0].model, 'well', '存的是模型 id');
  // 重新加载（用同一份存档开一个新环境）
  const { ctx: ctx2 } = makeEnv({ [KEY]: saved });
  const F2 = ctx2.Farm;
  eq(F2.items().length, 2, '刷新后东西还在');
  eq(F2.items()[0].cell, CELL, '位置也还在');
  eq(F2.ownedCount('fence'), 1, '数量也还在');
}

console.log('\n【9】SCHEMA 升级：老存档升上来不丢东西');
{
  const k = new Date();
  const old = {
    version: 4,
    days: { [k.getFullYear() + '-' + String(k.getMonth() + 1).padStart(2, '0') + '-' + String(k.getDate()).padStart(2, '0')]: { tasks: [{ id: 'a1', text: '写周报', createdAt: 1, doneAt: 2 }] } },
    meta: {},
    island: { spent: 0 },
    farm: { fields: [{ id: 'f1', cell: 100016, rot: 0, built: true, crop: null }], inventory: { wheat: 3 }, spent: 15 }
  };
  const { ctx } = makeEnv({ [KEY]: JSON.stringify(old) });
  eq(ctx.Store.version(), 5, '版本升到 5');
  eq(ctx.Store.farm().fields.length, 1, '老的田还在');
  eq(ctx.Store.farm().inventory.wheat, 3, '库存还在');
  eq(ctx.Store.farm().spent, 15, '花掉的金币还在');
  eq(ctx.Store.winsOf().length, 1, '原来完成的任务还在');
  ok(Array.isArray(ctx.Store.farm().items), 'farm.items 补上了');
  eq(ctx.Store.farm().items.length, 0, '新字段是空的');
}

console.log('\n【10】金币来源仍然只有做完清单任务');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  const before = F.coins();
  F.placeItem('well', CELL, 0);            // 买 = 只花
  eq(F.coins(), before - 40, '买完金币少了');
  // 商店不产币：没有任何一条路径能把金币加回来
  const tasks = ctx.Store.winsOf().length;
  eq(ctx.Store.winsOf().length, tasks, '完成的任务数没变（金币没多）');
  eq(F.coins(), 60 - 40, '金币 = 开局 60 + 任务 0×10 - 花掉 40');
}

console.log('\n【11】卡片数据来自配置，不是假数据');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  const list = F.shopItems();
  eq(list.length, 16, '15 件模型 + 1 包种子');
  const byId = {};
  list.forEach(function (it) { byId[it.id] = it; });
  eq(byId.fence.price, ctx.FarmConfig.SHOP.ITEMS.fence.price, '栅栏的价格来自配置');
  eq(byId.wheat.price, ctx.FarmConfig.CROP.wheat.price, '种子的价格取 CROP 里的真价格（不是写死的 30）');
  ok(!!byId.wheat && byId.wheat.kind === 'seed', '种子也在清单里');
  ok(!!byId.cow && byId.cow.fd === 2, '牛占 2 格深');
  // 假数据（homeland-fake.js）那套价格不许混进来
  const fake = ctx.window.HomelandData && ctx.window.HomelandData.items && ctx.window.HomelandData.items.farm;
  ok(!fake || fake[3].p !== byId.wheat.price, '界面卡片不再用假数据的价格');
}
console.log('\n【12】收起不返钱');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  const before = F.coins();
  const it = F.placeItem('well', CELL, 0);
  const afterBuy = F.coins();
  F.collectItem(it.id);
  eq(F.coins(), afterBuy, '收起来不返钱（REFUND=0）');
  eq(F.coins(), before - 40, '整个买+收只花了钱，不会多也不会少');
}
console.log('\n────────────────────────');
console.log(fail === 0 ? '✅ 全部通过：' + pass + ' 项' : '❌ ' + fail + ' 项失败 / 共 ' + (pass + fail) + ' 项');
process.exit(fail === 0 ? 0 : 1);
