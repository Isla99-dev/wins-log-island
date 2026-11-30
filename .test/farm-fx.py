import re, json, time
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8081/index.html"
import os
SHOTS = os.environ.get("WINSLOG_SHOTS", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "screenshots-3d"))
os.makedirs(SHOTS, exist_ok=True)

def init_js(crop):
    return """(function(){
  var d=new Date(),p=function(n){return String(n).padStart(2,'0');};
  var k=d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
  var days={}; days[k]={tasks:[],energy:'mid',energyAsked:true};
  localStorage.setItem('winslog-island-v1', JSON.stringify({
    version:3, days:days, meta:{onboarded:Date.now(),energy:'mid'},
    island:{spent:0,rain:false,objs:[],trees:{}},
    farm:{fields:[{id:'f1',cell:387,rot:0,built:true,crop:%s}],inventory:{wheat:0},spent:20,tutorial:true}
  }));
  localStorage.setItem('winslog-lang','zh');
  localStorage.setItem('winslog-island3d-tip','1');
})();""" % (crop or "null")

t0 = time.time()
def log(*a): print("[%5.1fs]" % (time.time()-t0), *a, flush=True)

def modal_open(pg):
    return pg.evaluate("() => { const m=document.getElementById('farm-modal'); return m && !m.hidden; }")

def field_point(pg, dy):
    return pg.evaluate("(d) => { const api=Island.farm(), s=api.spot('f1'); const p=api.project(s.x, s.y+d, s.z); return p.ok ? {x:p.x,y:p.y} : null; }", dy)

def click_field(pg):
    for dy in (0.02, 0.25, 0.45, -0.02):
        pt = field_point(pg, dy)
        if not pt: continue
        pg.mouse.click(pt["x"], pt["y"])
        pg.wait_for_timeout(800)
        if modal_open(pg): return True
    return False

def freeze_time(pg):
    """把 performance.now() 钉死：粒子停在半空、飘字停住，但画面的循环还在跑（投影照常更新）"""
    pg.evaluate("""() => {
      if (window.__frozen) return;
      const orig = performance.now.bind(performance);
      const v = orig();
      const f = () => v;                       // 注意：要返回函数，不能返回数字
      Object.defineProperty(performance, 'now', { configurable: true, get: () => f });
      window.__frozen = true;
    }""")

def slow_mo(pg, ratio=10):
    """把时间流速放慢：粒子慢慢飘、飘字多活好几秒，截图来得及（画面循环照常跑）"""
    pg.evaluate("""(r) => {
      if (window.__slow) return;
      const orig = performance.now.bind(performance);
      const base = orig();
      const f = () => base + (orig() - base) / r;   // 注意：要返回函数，不能返回数字
      Object.defineProperty(performance, 'now', { configurable: true, get: () => f });
      window.__slow = true;
    }""", ratio)

def shot_around(pg, name, cx, cy, w=320, h=280):
    x = max(0, min(390 - w, cx - w // 2)); y = max(0, min(844 - h, cy - h // 2))
    pg.screenshot(path=f"{SHOTS}/{name}.png", clip={"x": x, "y": y, "width": w, "height": h}, timeout=180000)
    log("截图", name, "clip", x, y, w, h)

def dump_state(pg, tag):
    s = pg.evaluate("""() => ({
      coins: Store.coins(), spent: Store.farm().spent, inv: Store.farm().inventory,
      field: (Store.farm().fields[0]||{}).crop, statusCoins: (document.getElementById('st-coins')||{}).textContent,
      statusWheat: (document.getElementById('st-wheat')||{}).textContent
    })""")
    log(tag, json.dumps(s, ensure_ascii=False))

def new_page(p, crop):
    b = p.chromium.launch(args=["--use-gl=swiftshader","--enable-unsafe-swiftshader","--no-sandbox","--disable-dev-shm-usage"])
    ctx = b.new_context(viewport={"width":390,"height":844}, device_scale_factor=1, is_mobile=True, has_touch=True)
    ctx.set_default_timeout(120000)
    pg = ctx.new_page()
    pg.add_init_script(init_js(crop))
    pg.goto(BASE, wait_until="load", timeout=60000)
    pg.wait_for_timeout(24000)
    return b, pg

def stage_sow(p):
    log("=== 播种（种子洒落）===")
    b, pg = new_page(p, None)
    dump_state(pg, "播种前:")
    if not click_field(pg):
        log("!! 没点中田"); b.close(); return
    log("弹窗:", pg.evaluate("() => document.getElementById('farm-modal-t').textContent"))
    pg.click("#farm-modal-yes", force=True)
    # 等幼苗真的冒出来（田块里 crop.sown = true）
    pg.wait_for_function("() => { const f=(Store.farm().fields[0]||{}); return f.crop && f.crop.sown; }", timeout=60000)
    pg.wait_for_timeout(1400)          # 等长高动画（900ms）走完
    dump_state(pg, "播种后:")
    # 撒一把种子（金色小点），停在半空
    pg.evaluate("() => { Island.farm().burst(3, 0, 'seeds', 16); }")
    pg.wait_for_timeout(320)
    freeze_time(pg)
    pt = field_point(pg, 0.45)
    shot_around(pg, "fx-seeds", pt["x"], pt["y"] - 6)
    b.close()

def stage_cut(p):
    log("=== 收割（金色粒子 +「+1 小麦」）===")
    b, pg = new_page(p, "{type:'wheat',progressMs:600000,stage:2,ready:true,sown:true,tutorial:false}")
    dump_state(pg, "收割前:")
    if not click_field(pg):
        log("!! 没点中田"); b.close(); return
    log("弹窗:", pg.evaluate("() => document.getElementById('farm-modal-t').textContent"))
    pg.click("#farm-modal-yes", force=True)
    # 飘字只活 1.5 秒，来回调用会赶不上 —— 所以整个「等飘字 → 撒金色粒子 → 冻住画面」在页面里一次做完
    # 说明：无头浏览器软件渲染一帧要 ~1 秒，飘字常常还没被摆好位置就过期了。
    #      下面两个补丁只在这个测试页面里生效（不碰产品代码）：让飘字不被删掉、保持不透明。
    info = pg.evaluate("""() => new Promise(res => {
      const st = document.createElement('style');
      st.textContent = '.i3-plus{opacity:1 !important}';
      document.head.appendChild(st);
      const origRemove = Element.prototype.remove;
      Element.prototype.remove = function () {
        if (this.classList && this.classList.contains('i3-plus')) return;
        return origRemove.call(this);
      };
      const t0 = Date.now();
      const wait = () => {
        const e = document.querySelector('.i3-plus');
        if (e && e.style.left) {                 // 已经摆好位置了
          Island.farm().burst(3, 0, 'gold', 24);  // 撒一把金色粒子
          // 关键：冻画面必须和撒粒子在同一个任务里做。
          // 下一帧（已经排好了）会把粒子放大到正常大小并画出来，之后循环就停住 —— 粒子留在了画面上。
          // 要是拖到 rAF 回调里再冻，会多跑一帧把粒子清掉（空档浏览器一帧 2.2 秒，粒子只活 1.15 秒）。
          window.requestAnimationFrame = () => 0;
          const r = e.getBoundingClientRect();
          res({ x: r.left + r.width / 2, y: r.top + r.height / 2, text: e.innerText, cam: Island.camInfo() });
          return;
        }
        if (Date.now() - t0 > 60000) { res(null); return; }
        setTimeout(wait, 10);
      };
      wait();
    })""")
    log("飘字", info)
    dump_state(pg, "收割后:")
    pt = field_point(pg, 0.45)
    cx = info["x"] if info else pt["x"]
    cy = (info["y"] - 30) if info else (pt["y"] - 60)
    shot_around(pg, "fx-gold", cx, cy, 360, 320)
    # 再来一张整页的，看清镜头到底在哪
    pg.screenshot(path=f"{SHOTS}/fx-gold-full.png", timeout=180000)
    log("截图 fx-gold-full")
    b.close()

if __name__ == "__main__":
    import sys
    only = sys.argv[1] if len(sys.argv) > 1 else "all"
    with sync_playwright() as p:
        if only in ("all", "sow"): stage_sow(p)
        if only in ("all", "cut"): stage_cut(p)
    log("done")
