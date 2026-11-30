import re, json, time
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8081/index.html"
import os
SHOTS = os.environ.get("WINSLOG_SHOTS", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "screenshots-3d"))
os.makedirs(SHOTS, exist_ok=True)

# 直接把一块成熟的田塞进存档，专测「点田 → 收割 → +1 小麦」
INIT = """(function(){
  var d=new Date(),p=function(n){return String(n).padStart(2,'0');};
  var k=d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
  var days={}; days[k]={tasks:[],energy:'mid',energyAsked:true};
  localStorage.setItem('winslog-island-v1', JSON.stringify({
    version:3, days:days, meta:{onboarded:Date.now(),energy:'mid'},
    island:{spent:0,rain:true,objs:[],trees:{}},
    farm:{fields:[{id:'f1',x:3,z:0,rot:0,built:true,
                   crop:{type:'wheat',progressMs:600000,stage:2,ready:true,sown:true,tutorial:false}}],
          inventory:{wheat:0},spent:20,tutorial:true}
  }));
  localStorage.setItem('winslog-lang','zh');
  localStorage.setItem('winslog-island3d-tip','1');
})();"""

t0 = time.time()
def log(*a): print("[%5.1fs]" % (time.time()-t0), *a, flush=True)

def modal_open(pg):
    return pg.evaluate("() => { const m=document.getElementById('farm-modal'); return m && !m.hidden; }")

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader","--enable-unsafe-swiftshader","--no-sandbox","--disable-dev-shm-usage"])
    ctx = b.new_context(viewport={"width":390,"height":844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.set_default_timeout(120000)
    pg = ctx.new_page()
    pg.add_init_script(INIT)
    pg.goto(BASE, wait_until="load", timeout=60000)
    pg.wait_for_timeout(26000)
    log("页面加载完成")
    log("田:", pg.evaluate("() => JSON.stringify(Farm.fields())"))

    # ---------- 真实的导航路径：更多 → 农场 ----------
    log("=== 更多 → 农场 ===")
    pg.click('#i3-nav [data-go="more"]', force=True)
    pg.wait_for_timeout(900)
    pg.click('#i3-more [data-more="farm"]', force=True)
    pg.wait_for_timeout(2500)
    log("当前页:", pg.evaluate("() => document.body.dataset.hv"), "| 抽屉:", pg.evaluate("() => Sheet.state()"))
    pg.screenshot(path=f"{SHOTS}/farm-16-more-farm.png", timeout=150000)
    log("截图 farm-16-more-farm.png")
    log("面板上能看见的内容:", pg.evaluate("() => document.getElementById('i3-farm').innerText.replace(/\\n+/g,' | ')"))

    # ---------- 点田收割 ----------
    log("=== 点田 → 收割 ===")
    pg.evaluate("() => Sheet.go('peek')")
    pg.wait_for_timeout(1500)
    pts = pg.evaluate("""() => {
      const api=Island.farm(), s=api.spot('f1'), out=[];
      for (const [dx,dz] of [[0,0],[0,.3],[0,-.3],[.3,0],[-.3,0],[.25,.25],[-.25,-.25],[0,.5],[.5,0]]) {
        const p=api.project(s.x+dx, s.y+0.25, s.z+dz);
        if (p.ok) out.push({x:p.x,y:p.y});
      }
      return out;
    }""")
    log("候选点:", len(pts))
    hit = False
    for i, pt in enumerate(pts):
        pg.mouse.click(pt["x"], pt["y"])
        pg.wait_for_timeout(800)
        if modal_open(pg):
            log(f"  点 #{i+1} 命中")
            hit = True
            break
    if not hit:
        log("!! 没点中田")
        log("射线诊断:", json.dumps(pg.evaluate("() => Island.farm().__ray ? Island.farm().__ray(167,318) : 'no api'"), ensure_ascii=False)[:600])
    else:
        log("弹窗:", pg.evaluate("() => document.getElementById('farm-modal-t').textContent"))
        pg.screenshot(path=f"{SHOTS}/farm-17-harvest-confirm.png", timeout=150000)
        pg.click("#farm-modal-yes", force=True)
        # 连拍：抓金色粒子和「+1 小麦」飘字
        for i in range(9):
            pg.screenshot(path=f"{SHOTS}/farm-18-cut-%d.png" % i, timeout=150000)
            pg.wait_for_timeout(600)
        log("库存小麦 =", pg.evaluate("() => Farm.wheat()"), "作物 =", pg.evaluate("() => JSON.stringify(Farm.fields()[0].crop)"))
    b.close()
log("done")
