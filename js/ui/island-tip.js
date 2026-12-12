/*
 * 新岛的「欢迎回到小岛」说明（怎么转镜头、平移、缩放）
 *
 * 规则：
 *  - 每天第一次打开时弹出来（按本机日期算「每天」）；点「开始」后，今天不再弹，明天早上再弹。
 *  - 点「不再提醒」：以后都不弹了。想再看：设置 → 镜头和手势里的「再看一次操作说明」，或者网址后面加 #tip 。
 *  - 它关掉之后，才轮到「今天的电量」卡片（js/ui/energy.js 会等它关掉；那张卡片仍是每天第一次打开才问）。
 *  - 全新用户（第一次打开）先走 onboarding，等它说完（onboarding:done）再弹。
 *  - 只给新岛用；旧岛（?world=old）有它自己的那一套（island3d.js）。
 *  - 偏好只存在这台电脑的浏览器里：winslog-i3-tip-day（最后一次点「开始」的日期）、winslog-i3-tip-never（"1" = 不再提醒）。
 * 说明里的手势要和 js/world/gesture.js 的实际手感一致；改了手势，记得同步改 i18n 里的 i3.tipL1～L4。
 */
var IslandTip = (function () {
  var KEY_DAY = "winslog-i3-tip-day", KEY_NEVER = "winslog-i3-tip-never";
  var $ = function (id) { return document.getElementById(id); };

  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function today() {
    var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  // 今天该不该弹：没点过「不再提醒」，并且今天还没点过「开始」
  function due() { return get(KEY_NEVER) !== "1" && get(KEY_DAY) !== today(); }

  function show() { var t = $("i3-tip"); if (t) { t.hidden = false; var b = $("i3-tipok"); if (b) setTimeout(function () { b.focus(); }, 50); } }
  function hide() { var t = $("i3-tip"); if (t) t.hidden = true; }

  function init() {
    if (!$("i3-tip")) return;
    if (/[?&]world=old/.test(location.search)) return; // 旧岛自己管
    $("i3-tipok").addEventListener("click", function () { set(KEY_DAY, today()); hide(); });
    var never = $("i3-tipnever");
    if (never) never.addEventListener("click", function () { set(KEY_NEVER, "1"); set(KEY_DAY, today()); hide(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("i3-tip").hidden) { set(KEY_DAY, today()); hide(); } });

    if (/[#&]tip\b/.test(location.hash)) { show(); return; } // 截图检查 / 想再看一次
    if (!due()) return;
    // 全新用户：先走第一次打开的流程，说完再弹
    if (window.Onboarding && Onboarding.isActive()) {
      document.addEventListener("onboarding:done", function () { if (due()) setTimeout(show, 1200); }, { once: true });
      return;
    }
    show();
  }

  // 设置里「再看一次操作说明」用：不改任何偏好，只是弹出来；关掉时当天算看过
  function replay() { show(); }

  return { init: init, replay: replay, due: due };
})();
