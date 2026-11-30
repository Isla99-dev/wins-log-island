/*
 * 小助手的「意图分流」（js/ai/intent.js）
 *
 * AI 每句话都会带一个 intent（在 worker/src/prompt.js 里定的，网页这边在 js/ai/schema.js 校验）：
 *
 *   "todo" —— 用户明确说了一件今天要做的事（「今天要出门」「下午写报告」「继续做核心项目」）
 *             → 网页直接把它放进今日清单，回复下面给两个小按钮（「拆小一点」「聊聊今天」）
 *   "mine" —— 其他情况：迷茫、倾诉、说自己已经做了什么
 *             → 照常挖 Wins；如果助手问「要把 XX 放进清单吗？」，旁边给一个「放进清单」按钮
 *   判断不了按 "mine" 处理。
 *
 * 这个模块只管分流，不碰 3D 画面，也不碰聊天面板的渲染：
 *   - AIIntent.onReply(msg, userText)  AI 回完一句之后：要不要把事情放进清单、给哪些小按钮
 *   - AIIntent.act(action, msg)         用户点了小按钮之后：拆小一点 / 聊聊今天 / 放进清单
 *   - AIIntent.pluck(reply)             从「要把 XX 放进清单吗？」里把 XX 摘出来
 *
 * 界面文字都在 js/ui/i18n.js 里；这个文件里不写死任何中文或英文。
 */
var AIIntent = (function () {

  // ---------- 从用户这句话里，找出「要做的那件事」 ----------
  var ZH_TIME = /^(?:今天|今日|明天|后天|今天上午|今天下午|今天晚上|上午|下午|晚上|早上|中午|待会|待会儿|等下|等会儿|一会儿)\s*/;
  var ZH_I = /^(?:我(?:今天|明天|要|想|打算|准备|需要)?)\s*/;
  var ZH_MODAL = /^(?:要|想做|想要|想|打算|计划|准备|准备要|需要|得去|该|我会|我将)\s*/;
  var ZH_TAIL = /(?:吧|了|啊|呀|哦|呢|嘛|喔|咯)\s*$/;
  var EN_TIME = /^(?:today|tonight|tomorrow|this (?:morning|afternoon|evening))\s+/i;
  var EN_I = /^i\s+/i;
  var EN_MODAL = /^(?:need to|need|want to|want|wanna|going to|gonna|have to|got to|gotta|should|plan to|planning to|will|would|'m|am)\s+/i;
  var EN_TAIL = /[.!?,;:]+$/;

  function zhTask(text) {
    var s = String(text || "").trim();
    if (!s) return "";
    s = s.replace(/^[，,、。.\s]+/, "");
    for (var i = 0; i < 2; i++) {
      var before = s;
      s = s.replace(ZH_TIME, "").replace(ZH_I, "").replace(ZH_MODAL, "").trim();
      if (s === before) break;
    }
    return s.replace(ZH_TAIL, "").trim();
  }

  function enTask(text) {
    var s = String(text || "").trim();
    if (!s) return "";
    s = s.replace(EN_TIME, "").replace(EN_I, "").replace(EN_MODAL, "").trim();
    return s.replace(EN_TAIL, "").trim();
  }

  // 从用户这句话里抽出「要做的那件事」。抽不干净就退回原话。
  function taskFrom(text, lang) {
    var s = (lang === "en" ? enTask(text) : zhTask(text)) || "";
    if (s.length < 2 || s.length > 40) s = String(text || "").trim().slice(0, 40);
    return s;
  }

  // ---------- 从助手的回复里，摘出「要把 XX 放进清单吗？」里的 XX ----------
  var ASK_ZH = /(清单|放到今天|加到今天|加进今天|记到今天)/;
  var ASK_EN = /(on your list|to your list|in your list|on the list|to the list)/i;

  function quoted(text) {
    var s = String(text || "");
    var re = /[「『]([^「」『』]{1,40})[」』]|“([^”]{1,40})”|"([^"]{1,40})"/g;
    var last = null, m;
    while ((m = re.exec(s))) last = (m[1] || m[2] || m[3] || "").trim();
    return last || "";
  }

  // 助手在问「要不要放进清单」吗？是的话把 XX 摘出来
  function pluck(reply, lang) {
    var s = String(reply || "");
    var asking = lang === "en" ? ASK_EN.test(s) : ASK_ZH.test(s);
    if (!asking) return "";
    var q = quoted(s);
    if (!q || q.length > 40) return "";
    return q;
  }

  // ---------- 放进今日清单（顺便让小岛冒一棵小苗） ----------
  function addToList(text) {
    if (!text) return null;
    var exist = Tasks.findByText ? Tasks.findByText(text) : null;
    var id = exist ? exist.id : Tasks.addOne(text);
    if (window.Island && Island.sprout) Island.sprout(text + id); // 小岛上的「种下」小动画
    return id;
  }

  // ---------- AI 回完一句之后：决定这一句要做什么 ----------
  var pendingSplit = null; // 「拆小一点」之后，等着把小步骤变成子项

  function onReply(msg, userText, lang) {
    if (!msg || msg.safety) return;
    var intent = msg.intent === "todo" ? "todo" : "mine";
    msg.intent = intent;

    // 「拆小一点」之后回来了：把步骤直接变成那件事的小步骤（子项），不用再点一次
    if (pendingSplit) {
      if (msg.steps && msg.steps.items && msg.steps.items.length) {
        var texts = msg.steps.items.map(function (s) { return s.text; });
        if (pendingSplit.taskId) Tasks.addSubItems(pendingSplit.taskId, texts);
        else Tasks.addMany(texts);
        msg.steps.added = true;
      }
      // 这一句就是「拆小一点」的回复：不管有没有拆成，都不再等了
      pendingSplit = null;
    }

    if (intent === "todo") {
      // 用户明确说要做某件事：直接放进今日清单，回复下面给两个小按钮
      var task = taskFrom(userText, lang);
      if (task) {
        msg.taskId = addToList(task);
        msg.task = task;
      }
      msg.actions = msg.task ? [
        { id: "split", label: I18n.t("ai.actSplit") },
        { id: "talk", label: I18n.t("ai.actTalk") }
      ] : [];
      return;
    }

    // intent = mine：照常挖 Wins。助手问「要把 XX 放进清单吗？」就给一个按钮
    var ask = pluck(msg.text, lang);
    if (ask) {
      msg.task = ask;
      msg.actions = [{ id: "add", label: I18n.t("ai.actAdd"), task: ask }];
    }
  }

  // ---------- 用户点了小按钮 ----------
  // 返回 null = 不用改按钮；返回 { label, done } = 把按钮改成这个样子
  function act(action, msg, lang) {
    if (!action || !msg) return null;
    if (action.id === "split") {
      var task = msg.task || "";
      if (!task) return null;
      pendingSplit = { task: task, taskId: msg.taskId || null };
      // 走「请助手把这件事拆小」的既有通道：助手回了步骤，onReply 会自动收成子项
      document.dispatchEvent(new CustomEvent("wins:ask", { detail: { text: I18n.t("tasks.splitRequest", { text: task }) } }));
      return null;
    }
    if (action.id === "talk") {
      // 切到挖掘 Wins：问助手今天已经做到了什么
      document.dispatchEvent(new CustomEvent("wins:ask", { detail: { text: I18n.t("ai.talkTodaySend") } }));
      return null;
    }
    if (action.id === "add") {
      var t = action.task || msg.task;
      if (!t) return null;
      addToList(t);
      msg.actions = [];
      return { label: I18n.t("ai.added"), done: true };
    }
    return null;
  }

  return {
    onReply: onReply,
    act: act,
    taskFrom: taskFrom,
    pluck: pluck,
    pendingSplit: function () { return pendingSplit; }
  };
})();
