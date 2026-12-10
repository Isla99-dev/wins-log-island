/*
 * 经营玩法（第 1 期）· 逻辑单测
 * 跑法：node .test/farm.test.js   （在仓库根目录）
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

/* ---------- 搭一个假的浏览器环境 ---------- */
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
  ['js/game/farm-config.js', 'js/data/store.js', 'js/game/farm.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  });
  return { ctx, events, store };
}

function dayKey(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/* ================= 1. 配置 ================= */
console.log('\n【1】数值都写在 farm-config.js 里');
{
  const { ctx } = makeEnv();
  const C = ctx.FarmConfig;
  eq(C.COINS.PER_TASK, 10, '每做完一件任务 +10 金币');
  eq(C.COINS.START, 60, '开局 60 金币');
  eq(C.FIELD.FIRST_PRICE, 15, '第一块田 15 金币');
  eq(C.FIELD.PRICE_STEP, 10, '之后每块 +10');
  eq(C.FIELD.MAX, 6, '最多 6 块田');
  eq(C.CROP.wheat.price, 5, '小麦种子 5 金币');
  eq(C.CROP.wheat.TUTORIAL_GROW_MS, 60000, '第一株 1 分钟成熟');
  eq(C.CROP.wheat.GROW_MS, 600000, '之后 10 分钟成熟');
  eq(C.CROP.wheat.YIELD, 1, '收一次得 1 个');
}

/* ================= 2. 存档升级 ================= */
console.log('\n【2】旧存档（v2）能升到最新格式，老数据不丢');
{
  const k = dayKey(new Date());
  const old = { version: 2, days: { [k]: { tasks: [{ id: 'a1', text: '写周报', createdAt: 1, doneAt: 2 }] } }, meta: {}, island: { spent: 0 } };
  const { ctx } = makeEnv({ 'winslog-island-v1': JSON.stringify(old) });
  // 存档格式已经到 v5 了（js/data/store.js 的 SCHEMA），这里跟着它走
  eq(ctx.Store.version(), 5, '版本升到 5');
  eq(ctx.Store.farm().fields.length, 0, '农场从空开始');
  eq(ctx.Store.winsOf().length, 1, '原来完成的任务还在');
  ok(ctx.Store.farm().inventory && ctx.Store.farm().inventory.wheat === 0, '库存初始化为 0');
  ok(Array.isArray(ctx.Store.farm().items), '商店买来的东西有地方放（farm.items）');
}

/* ================= 3. 金币只来自做完清单任务 ================= */
console.log('\n【3】金币只来自做完清单任务');
{
  const { ctx } = makeEnv();
  eq(ctx.Store.coins(), 60, '开局 60 金币');
  const t = ctx.Store.addTask('写周报');
  ctx.Store.completeTask(t.id);
  eq(ctx.Store.coins(), 70, '做完一件 +10');
  const t2 = ctx.Store.addTask('再写一件');
  ctx.Store.completeTask(t2.id);
  eq(ctx.Store.coins(), 80, '再做完一件 +10');
  eq(ctx.Store.todosOf().length, 0, '没有未完成的任务能换金币');
  eq(ctx.Store.coins(), 80, '光有待办不加金币');
}

/* ================= 4. 开田 ================= */
console.log('\n【4】开田：花金币、有上限、越来越贵');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  eq(F.fieldPrice(), 15, '第一块 15');
  eq(F.canDig(100), true, '空地可以开');
  const f = F.dig(100, 0);
  ok(!!f, '开了一块田');
  eq(ctx.Store.coins(), 45, '扣掉 15 金币');
  eq(F.fieldPrice(), 25, '第二块变 25');
  eq(F.fieldAt(100).id, f.id, '田记住了位置');
  eq(f.cell, 100, '田存的是格子编号');
  eq(f.x, undefined, '田不存坐标了 —— 坐标由小岛那边换算');
  eq(f.z, undefined, '田不存坐标了 —— 坐标由小岛那边换算');
  eq(f.built, false, '还没挖完（画面等动画结束才出现）');
  F.finishDig(f.id);
  eq(F.fieldById(f.id).built, true, '挖完了');
  eq(F.canDig(100), false, '同一个位置不能再开');
  // 钱不够：60 币 → 开两块（15 + 25）后剩 20，第三块要 35，开不了
  const poor = makeEnv();
  poor.ctx.Farm.dig(100, 0); poor.ctx.Farm.finishDig(poor.ctx.Farm.fields()[0].id);
  poor.ctx.Farm.dig(101, 0); poor.ctx.Farm.finishDig(poor.ctx.Farm.fields()[1].id);
  eq(poor.ctx.Store.coins(), 20, '剩 20 金币');
  eq(poor.ctx.Farm.fieldPrice(), 35, '第三块要 35');
  eq(poor.ctx.Farm.dig(102, 0), null, '钱不够开不了田');
  // 上限
  const many = makeEnv();
  for (let i = 0; i < 20; i++) many.ctx.Store.completeTask(many.ctx.Store.addTask('t' + i).id);
  for (let i = 0; i < 6; i++) many.ctx.Farm.dig(100 + i, 0);
  eq(many.ctx.Farm.fields().length, 6, '最多 6 块田');
  eq(many.ctx.Farm.dig(106, 0), null, '开满之后不能再开');
}

/* ================= 5. 播种 ================= */
console.log('\n【5】播种：买种子扣钱、第一株是新手引导');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  const f = F.dig(100, 0); F.finishDig(f.id);
  eq(ctx.Store.coins(), 45, '开田后 45');
  eq(F.isTutorialNext(), true, '第一株还没种过');
  eq(F.nextGrowMs('wheat'), 60000, '第一株 1 分钟熟');
  F.plant(f.id, 'wheat');
  eq(ctx.Store.coins(), 40, '种子扣 5');
  eq(F.isTutorialNext(), false, '第一株种过了');
  eq(F.nextGrowMs('wheat'), 600000, '之后 10 分钟熟');
  const c = F.fieldById(f.id).crop;
  eq(c.tutorial, true, '第一株是新手引导（1 分钟熟）');
  eq(c.sown, false, '还没播种动画完成');
  eq(c.stage, 0, '阶段 0（幼苗）');
  F.finishSow(f.id);
  eq(F.fieldById(f.id).crop.sown, true, '播种完成');
  // 第二株不是新手引导
  const f2 = F.dig(101, 0); F.finishDig(f2.id);
  F.plant(f2.id, 'wheat');
  eq(F.fieldById(f2.id).crop.tutorial, false, '第二株按 10 分钟算');
  // 同一块田不能重复种
  eq(F.plant(f.id, 'wheat'), null, '有作物的田不能再种');
}

/* ================= 6. 生长只认「一起做」 ================= */
console.log('\n【6】作物只在「一起做」计时时生长');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  let comp = null;
  ctx.window.Companion = { state: () => comp };

  const f = F.dig(100, 0); F.finishDig(f.id);
  F.plant(f.id, 'wheat'); F.finishSow(f.id);

  // 没有计时在跑 → 不长
  comp = null;
  F.tick();
  eq(F.progressOf(F.fieldById(f.id)), 0, '没有计时，作物不长');

  // 计时在跑：开始一次专注
  comp = { state: 'run', acc: 0, runAt: Date.now(), startedAt: 777, minutes: 0 };
  F.tick();                                  // 第一次只是对表
  eq(F.progressOf(F.fieldById(f.id)), 0, '刚开表不算时间');

  comp.acc = 20000;                         // 已经专注了 20 秒
  F.tick();
  const pm = F.fieldById(f.id).crop.progressMs;
  ok(pm >= 20000 && pm <= 20100, '专注 20 秒 → 长 20 秒', '得到 ' + pm);
  eq(F.fieldById(f.id).crop.stage, 0, '还在幼苗阶段');

  comp.acc = 30000;                         // 30 秒 = 50%
  F.tick();
  eq(F.fieldById(f.id).crop.stage, 1, '过 34% 进入长高阶段');

  comp.acc = 45000;                         // 45 秒 = 75%
  F.tick();
  eq(F.fieldById(f.id).crop.stage, 2, '过 67% 进入成熟阶段');

  comp.acc = 60000;                         // 60 秒 = 100%
  F.tick();
  eq(F.fieldById(f.id).crop.ready, true, '第一株 1 分钟准时成熟');
  eq(F.canHarvest(F.fieldById(f.id)), true, '可以收了');
  eq(F.progressOf(F.fieldById(f.id)), 1, '进度到 100%');

  // 暂停：不长
  comp = { state: 'pause', acc: 60000, runAt: Date.now(), startedAt: 777 };
  F.tick();
  eq(F.fieldById(f.id).crop.progressMs, 60000, '暂停后不再长');

  // 换了一次计时（新会话）→ 重新对表，之前的时间不补
  const before = F.fieldById(f.id).crop.progressMs;
  comp = { state: 'run', acc: 999999, runAt: Date.now(), startedAt: 888 };
  F.tick();
  eq(F.fieldById(f.id).crop.progressMs, before, '换了计时不补时间');
}

/* ================= 7. 离线不长 ================= */
console.log('\n【7】离线期间不推进生长');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  let comp = { state: 'run', acc: 0, runAt: Date.now(), startedAt: 777 };
  ctx.window.Companion = { state: () => comp };
  const f = F.dig(100, 0); F.finishDig(f.id);
  F.plant(f.id, 'wheat'); F.finishSow(f.id);
  F.tick();                                  // 对表
  comp.acc = 10000; F.tick();
  eq(F.fieldById(f.id).crop.progressMs, 10000, '专注 10 秒');

  // 刷新页面：新的 Farm 实例重新对表，离线那段时间不算
  const raw = JSON.parse(ctx.localStorage.getItem('winslog-island-v1'));
  const env2 = makeEnv({ 'winslog-island-v1': JSON.stringify(raw) });
  const comp2 = { state: 'run', acc: 3600000, runAt: Date.now() - 3600000, startedAt: 777 };
  env2.ctx.window.Companion = { state: () => comp2 };
  env2.ctx.Farm.tick();
  eq(env2.ctx.Farm.fields()[0].crop.progressMs, 10000, '离线 1 小时，进度没动');
}

/* ================= 8. 收割 ================= */
console.log('\n【8】收割：进库存，不产金币');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  let comp = null;
  ctx.window.Companion = { state: () => comp };
  const f = F.dig(100, 0); F.finishDig(f.id);
  F.plant(f.id, 'wheat'); F.finishSow(f.id);
  comp = { state: 'run', acc: 0, runAt: Date.now(), startedAt: 777 };
  F.tick();
  comp.acc = 60000; F.tick();
  const coinsBefore = ctx.Store.coins();
  eq(F.canHarvest(F.fieldById(f.id)), true, '熟了才能收');
  const got = F.harvest(f.id);
  eq(got, 1, '收到 1 个');
  eq(F.wheat(), 1, '库存里 1 个小麦');
  eq(ctx.Store.coins(), coinsBefore, '收割不产金币');
  eq(F.fieldById(f.id).crop, null, '收完这块田空了');
  eq(F.canHarvest(F.fieldById(f.id)), false, '空田不能收');
}

/* ================= 9. 数据存本地 ================= */
console.log('\n【9】刷新后田地、进度、库存都在');
{
  const { ctx } = makeEnv();
  const F = ctx.Farm;
  let comp = null;
  ctx.window.Companion = { state: () => comp };
  const f = F.dig(100, 0); F.finishDig(f.id);
  F.plant(f.id, 'wheat'); F.finishSow(f.id);
  comp = { state: 'run', acc: 0, runAt: Date.now(), startedAt: 777 };
  F.tick(); comp.acc = 60000; F.tick();
  eq(F.canHarvest(F.fieldById(f.id)), true, '熟了才能收');
  F.harvest(f.id);
  const raw = JSON.parse(ctx.localStorage.getItem('winslog-island-v1'));
  const env2 = makeEnv({ 'winslog-island-v1': JSON.stringify(raw) });
  eq(env2.ctx.Farm.fields().length, 1, '田还在');
  eq(env2.ctx.Farm.fields()[0].built, true, '田是挖好的状态');
  eq(env2.ctx.Farm.wheat(), 1, '库存还在');
  eq(env2.ctx.Store.coins(), ctx.Store.coins(), '金币账对得上');
}

console.log('\n────────────────────────');
console.log(fail === 0 ? `✅ 全部通过：${pass} 项` : `❌ ${fail} 项失败 / 共 ${pass + fail} 项`);
process.exit(fail === 0 ? 0 : 1);
