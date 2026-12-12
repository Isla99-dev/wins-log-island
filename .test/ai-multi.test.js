// 小助手：一段话里好几件事 → 全部放进清单；「拆小一点」一件接一件；聊天记录 / 今日清单带给 AI
//   node .test/ai-multi.test.js
// 不需要浏览器：网页那几个文件放进一个假的环境里跑（vm），Worker 那几个文件直接 import。
const fs = require("fs"), path = require("path"), vm = require("vm");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
function ok(cond, name, extra) { if (cond) { pass++; } else { fail++; console.log("✗ " + name + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } }
function eq(a, b, name) { ok(JSON.stringify(a) === JSON.stringify(b), name, a); }

// ---------- 假的网页环境 ----------
function makeEnv() {
  const events = [];
  const store = { tasks: [], n: 0 };
  const norm = (s) => String(s).toLowerCase().replace(/[\s，,。.！!了'"]/g, "");
  const Tasks = {
    findByText: (t) => store.tasks.filter((x) => !x.parentId && norm(x.text) === norm(t))[0] || null,
    addOne: (t) => { const x = { id: "t" + ++store.n, text: t }; store.tasks.push(x); return x.id; },
    addList: (ts) => ts.map((t) => Tasks.addOne(t)),
    addMany: (ts) => ts.map((t) => Tasks.addOne(t)).length,
    addSubItems: (pid, ts) => ts.forEach((t) => store.tasks.push({ id: "t" + ++store.n, text: t, parentId: pid })),
    todayForAI: () => store.tasks.filter((x) => !x.parentId).map((x) => ({ text: x.text, done: false, subs: store.tasks.filter((c) => c.parentId === x.id).map((c) => ({ text: c.text, done: false })) })),
  };
  const sprouts = [];
  const sb = {
    console, setTimeout: (f) => { f(); return 0; }, Date,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    document: { dispatchEvent: (e) => events.push(e) },
    window: {}, Tasks, store, events, sprouts,
    I18n: { t: (k, p) => k + (p ? ":" + Object.keys(p).map((x) => p[x]).join("|") : ""), lang: () => "zh" },
    Island: { sprout: (x) => sprouts.push(x) },
    Store: { allWins: () => [], dayKey: () => "2026-12-12", userMeta: () => ({}) },
    MockAPI: {},
  };
  sb.window.Island = sb.Island;
  sb.window = Object.assign(sb.window, { Island: sb.Island });
  vm.createContext(sb);
  ["js/ai/schema.js", "js/ai/ai-mode.js", "js/ai/intent.js"].forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), "utf8"), sb, { filename: f }));
  return sb;
}

const HER = "我今天有以下事情要做，第一个就是制作一条视频并且在 9 点之前发出去，第二个，我要把阿里国际站一个账号登录上去，做点事情，运营一下。第三个，就是服务一下现有的客户以及陪跑客户，语言关怀一下，看有没有问题。第四，跟进一下新签客户，打个电话。第五，是发一些资料给现有的需要陪跑的客户，以及跟进一下当前跟进的客户。。";

// ---------- 1. 一段话拆成几件 ----------
{
  const E = makeEnv(), I = E.AIIntent;
  const l = I.splitTasks(HER, "zh");
  eq(l.length, 5, "她的那段话拆成 5 件");
  ok(/^制作一条视频/.test(l[0]) && /发出去$/.test(l[0]), "第一件是做视频、9 点前发出去", l[0]);
  ok(/国际站/.test(l[1]) && /^把|^登录/.test(l[1]), "第二件是国际站", l[1]);
  ok(/服务一下现有的客户/.test(l[2]), "第三件是服务客户", l[2]);
  ok(/新签客户/.test(l[3]), "第四件是新签客户", l[3]);
  ok(/发一些资料/.test(l[4]) && !/。/.test(l[4]), "第五件干净（没有句号、没有「是」开头）", l[4]);
  l.forEach((t) => ok(t.length <= 48, "每件不超过 48 字", t));

  eq(I.splitTasks("今天要出门", "zh"), ["出门"], "一件事还是一件");
  eq(I.splitTasks("第二天要早起", "zh").length, 1, "「第二天」不当成列举");
  eq(I.splitTasks("我第一次去面试，要早点出门", "zh").length, 1, "「第一次」不当成列举");
  eq(I.splitTasks("1. 写周报 2. 开会 3. 买菜", "zh"), ["写周报", "开会", "买菜"], "1. 2. 3. 也能拆");
  eq(I.splitTasks("我 9 点要起床，3.5 小时后出门", "zh").length, 1, "「9 点」「3.5」不当成编号");
  eq(I.splitTasks("First, write the report. Second, call mom. Third, buy milk.", "en"), ["write the report", "call mom", "buy milk"], "英文 first / second / third");
  eq(I.splitTasks(HER, "zh", ["制作视频", "运营国际站账号"]).length, 5, "AI 少列了，网页拆出来的更多就用网页的");
  eq(I.splitTasks("随便说说", "zh", ["写周报", "开会", "写周报", " ", "x"]), ["写周报", "开会"], "AI 给的 tasks 去重、去空");
}

// ---------- 2. 多件事进清单 + 一件接一件拆 ----------
{
  const E = makeEnv(), I = E.AIIntent;
  const msg = { role: "assistant", text: "五件事都记下了，先做视频那条。", intent: "todo" };
  I.onReply(msg, HER, "zh");
  eq(E.store.tasks.length, 5, "五件事都进了今日清单");
  eq(msg.tasks.length, 5, "消息里记着这五件");
  eq(msg.taskIds.length, 5, "也记着每件的 id");
  ok(/ai.addedN:5/.test(msg.note), "消息下面有「已放进清单 5 件」", msg.note);
  eq(msg.actions.map((a) => a.id), ["split", "talk"], "两个小按钮：拆小一点 / 聊聊今天");
  ok(/actSplitAll/.test(msg.actions[0].label), "好几件时按钮叫「一件一件拆小」");
  eq(E.sprouts.length, 5, "小岛上冒出五棵小苗");

  // 点「拆小一点」：从第一件开始
  const r = I.act(msg.actions[0], msg, "zh");
  ok(r && r.done, "按钮变成「好，来拆这一件」");
  const ask1 = E.events[E.events.length - 1].detail.text;
  ok(/tasks.splitRequest:制作一条视频/.test(ask1), "发给 AI 的是第一件，不是被截断的整段话", ask1);
  ok(I.pendingSplit() && I.pendingSplit().taskId === msg.taskIds[0], "等着把步骤挂在第一件下面");
  ok(E.AIMode.buildRequest("x", "zh", [{ role: "user", text: "a" }, { role: "user", text: "x" }]).split === true, "这一句发给后端时带着 split 标记");

  // AI 回了步骤（AI 这次把意图判成了 todo 也一样）
  const steps = { role: "assistant", text: "先打开剪辑软件。", intent: "todo", steps: { items: [{ text: "打开剪辑软件", size: "🌱" }, { text: "发出去", size: "🌿" }] } };
  I.onReply(steps, "(拆分)", "zh");
  eq(E.store.tasks.length, 5 + 2, "步骤作为子项挂上去，没有多出一件新任务");
  ok(E.store.tasks.filter((t) => t.parentId === msg.taskIds[0]).length === 2, "子项挂在第一件下面");
  ok(steps.steps.added, "步骤卡片标记为已加入");
  eq(steps.actions.map((a) => a.id), ["splitNext"], "出现「接着拆」按钮");
  eq(steps.actions[0].i, 1, "下一件是第二件");
  ok(/ai.actSplitNext:/.test(steps.actions[0].label) && /国际站|把阿里国际站/.test(steps.actions[0].label), "按钮上写着下一件是什么", steps.actions[0].label);
  eq(I.pendingSplit(), null, "拆完这一件，不再等");

  // 点「接着拆」
  I.act(steps.actions[0], steps, "zh");
  ok(/国际站/.test(E.events[E.events.length - 1].detail.text), "接着拆的是第二件");
  const s2 = { role: "assistant", text: "好", intent: "mine", steps: { items: [{ text: "打开后台", size: "🌱" }] } };
  I.onReply(s2, "x", "zh");
  eq(s2.actions[0].i, 2, "再往下是第三件");

  // 打字说「继续拆」
  const ask = I.rewrite("继续拆");
  ok(ask && /服务一下现有的客户/.test(ask), "打字说「继续拆」→ 拆第三件", ask);
  eq(I.pendingSplit().qi, 2, "队列位置对");
  const s3 = { role: "assistant", text: "好", intent: "mine", steps: { items: [{ text: "列出客户", size: "🌱" }] } };
  I.onReply(s3, "x", "zh");
  ok(/新签客户/.test(I.rewrite("下一个")), "「下一个」→ 第四件");
  I.onReply({ role: "assistant", text: "好", intent: "mine", steps: { items: [{ text: "查名单", size: "🌱" }] } }, "x", "zh");
  const ask5 = I.rewrite("拆第五个");
  ok(/发一些资料/.test(ask5), "「拆第五个」→ 直接跳到第五件");
  const last = { role: "assistant", text: "好", intent: "mine", steps: { items: [{ text: "找资料", size: "🌱" }] } };
  I.onReply(last, "x", "zh");
  ok(last.actions === undefined || last.actions.length === 0, "最后一件拆完：没有下一件的按钮", last.actions);
  ok(/ai.splitAllDone/.test(last.note), "提示都拆完了");
  eq(I.rewrite("继续拆"), null, "都拆完之后，再说「继续拆」不会乱拆");
}

// ---------- 3. 没拆成要能重来；乱说话不被当成「继续拆」 ----------
{
  const E = makeEnv(), I = E.AIIntent;
  const msg = { role: "assistant", text: "好", intent: "todo" };
  I.onReply(msg, HER, "zh");
  I.act(msg.actions[0], msg, "zh");
  const bad = { role: "assistant", text: "我这边卡了一下", intent: "mine" }; // 没有 steps
  I.onReply(bad, "x", "zh");
  eq(bad.actions[0].i, 0, "没拆成：按钮还是第一件，可以再试");
  ok(I.rewrite("今天天气不错，我想出去走走") === null, "无关的话不被当成「继续」");
  ok(I.rewrite("继续") !== null, "「继续」会继续拆");
}

// ---------- 4. 只说一件事：和以前一样 ----------
{
  const E = makeEnv(), I = E.AIIntent;
  const msg = { role: "assistant", text: "好呀，出门吧。", intent: "todo" };
  I.onReply(msg, "今天要出门", "zh");
  eq(E.store.tasks.map((t) => t.text), ["出门"], "一件事就一条");
  eq(msg.actions.map((a) => a.label), ["ai.actSplit", "ai.actTalk"], "按钮还是「拆小一点」");
  ok(!msg.note, "一件事不用写「已放进 N 件」");
  const m2 = { role: "assistant", text: "好", intent: "todo" };
  I.onReply(m2, "今天要出门", "zh");
  eq(E.store.tasks.length, 1, "同一件事不会重复加");
}

// ---------- 5. 网页校验 AI 的 tasks ----------
{
  const E = makeEnv(), S = E.AISchema;
  const v = S.validate({ intent: "todo", reply: "好", tasks: ["写周报", "写周报", "开会", "", 5, "x".repeat(100)].concat(Array(10).fill("很多件事")) });
  ok(v && v.intent === "todo" && Array.isArray(v.tasks), "todo 带 tasks");
  ok(v.tasks.length <= 8 && new Set(v.tasks).size === v.tasks.length, "最多 8 条、去重", v.tasks);
  ok(v.tasks.every((t) => t.length <= 40), "每条不超过 40 字");
  eq(S.validate({ intent: "mine", reply: "好", tasks: ["a b"] }).tasks, undefined, "mine 不带 tasks");
}

// ---------- 6. 带给 AI 的聊天记录和今日清单 ----------
{
  const E = makeEnv();
  E.Tasks.addOne("制作视频"); E.Tasks.addSubItems("t1", ["打开剪辑软件"]);
  const req = E.AIMode.buildRequest("继续拆", "zh", [
    { role: "assistant", text: "嗨，我是小助手", greeting: true },
    { role: "user", text: HER },
    { role: "assistant", text: "五件事都记下了", tasks: ["a1", "a2", "a3"] },
    { role: "user", text: "拆小一点" },
    { role: "assistant", text: "先打开剪辑软件", steps: ["打开剪辑软件", "发出去"] },
    { role: "user", text: "继续拆" },
  ]);
  eq(req.history.length, 4, "带上前面的对话（不含开场白和这一句）");
  ok(/已放进今日清单：a1 \/ a2 \/ a3/.test(req.history[1].text), "助手放进清单的事写在历史里", req.history[1].text);
  ok(/拆出的步骤：打开剪辑软件/.test(req.history[3].text), "拆出的步骤也写在历史里");
  eq(req.today, [{ text: "制作视频", done: false, subs: [{ text: "打开剪辑软件", done: false }] }], "今日清单带着已拆出的小步骤");
  ok(!("split" in req), "平时请求里没有 split");
}

// ---------- 7. Worker ----------
(async () => {
  const W = path.join(root, "worker/src");
  const schema = await import(path.join(W, "schema.js"));
  const prompt = await import(path.join(W, "prompt.js"));

  const req = schema.cleanRequest({
    text: "继续拆", split: true,
    history: [{ role: "user", text: "a" }, { role: "assistant", text: "b" }, { role: "x", text: "" }, ...Array(20).fill({ role: "user", text: "z" })],
    today: [{ text: "制作视频", done: false, subs: [{ text: "打开剪辑软件", done: true }, { text: "" }] }, { text: "" }],
  });
  eq(req.history.length, 10, "后端最多收 10 句历史");
  eq(req.today, [{ text: "制作视频", done: false, subs: [{ text: "打开剪辑软件", done: true }] }], "后端整理今日清单");
  eq(req.split, true, "后端收到拆分标记");
  eq(schema.cleanRequest({ text: "hi" }).history, [], "老版本网页没带历史也不出错");
  ok(schema.cleanRequest({ text: "hi" }).split === false, "没带 split 就是 false");

  const v = schema.validateReply({ intent: "todo", reply: "三件事都放进清单了，先从视频开始。", tasks: ["a b", "a b", "c d"], wins: [{ text: "不该留" }] });
  eq(v.tasks, ["a b", "c d"], "后端 tasks 去重");
  eq(v.wins, [], "todo 的 wins 照旧清空");
  ok(schema.validateReply({ intent: "mine", reply: "好", tasks: ["x y"] }).tasks === undefined, "mine 不带 tasks");

  ok(/tasks/.test(prompt.SYSTEM_PROMPT) && /拆分请求/.test(prompt.SYSTEM_PROMPT) && /刚才的对话/.test(prompt.SYSTEM_PROMPT), "提示词里有 tasks / 拆分请求 / 上下文");
  ok(/第一个就是制作一条视频/.test(prompt.SYSTEM_PROMPT), "提示词里有她这种话的例子");
  ok(/tasks/.test(prompt.FORMAT_NOTE), "格式提醒里有 tasks");

  // buildUserMessage（在 index.js 里；它还 import 了 Durable Object，Node 里可能 import 不了，就换一种方式验）
  try {
    const idx = await import(path.join(W, "index.js"));
    const msg = idx.buildUserMessage(Object.assign({ wins: [], summary: "", lang: "zh", energy: null, time: null }, req));
    ok(/今日清单/.test(msg) && /制作视频/.test(msg) && /✓ 打开剪辑软件/.test(msg), "发给模型的话里有今日清单（含已完成标记）");
    ok(/刚才的对话/.test(msg) && /这是拆分请求：是/.test(msg), "有刚才的对话和拆分标记");
    ok(msg.indexOf("刚才的对话") < msg.indexOf("用户这次说的话"), "上下文在「这次说的话」前面");
  } catch (e) {
    console.log("（index.js 在 Node 里 import 不了，跳过 buildUserMessage 的 3 项：" + String(e.message).split("\n")[0] + "）");
  }

  console.log(`\n${pass} 项通过，${fail} 项失败`);
  process.exit(fail ? 1 : 0);
})();
