import re, json, time
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8081/index.html"
import os
SHOTS = os.environ.get("WINSLOG_SHOTS", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "screenshots-3d"))
os.makedirs(SHOTS, exist_ok=True)

# 直接把田塞进存档，跳过挖地，专测「点田 → 播种 → 收割」
INIT = """(function(){
  var d=new Date(),p=function(n){return String(n).padStart(2,'0');};
  var k=d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
  var days={}; days[k]={tasks:[],energy:'mid',energyAsked:true};
  localStorage.setItem('winslog-island-v1', JSON.stringify({
    version:3, days:days, meta:{onboarded:Date.now(),energy:'mid'},
    island:{spent:0,rain:true,objs:[],trees:{}},
    farm:{fields:[{id:'f1',cell:253,rot:0,built:true,crop:null}],inventory:{wheat:0},spent:15,tutorial:false}
  }));
  localStorage.setItem('winslog-lang','zh');
  localStorage.setItem('winslog-island3d-tip','1');
  window.__hits = [];
  document.addEventListener('farm:field', e => window.__hits.push('field:'+e.detail.id));
  document.addEventListener('farm:site', e => window.__hits.push('site:'+e.detail.x+','+e.detail.z));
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

    # 田在不在 3D 里
    log("田的 3D 位置:", pg.evaluate("() => JSON.stringify(Island.farm().spot('f1'))"))
    log("田的投影:", pg.evaluate("""() => {
       const api=Island.farm(), s=api.spot('f1');
       const out=[];
       for (const dy of [0.02, 0.11, 0.16]) {
         const p=api.project(s.x, s.y+dy, s.z);
         out.push({dy:dy, x:Math.round(p.x), y:Math.round(p.y), ok:p.ok});
       }
       return JSON.stringify(out);
    }"""))

    pts = pg.evaluate("""() => {
      const api=Island.farm(), s=api.spot('f1'), out=[];
      for (const [dx,dz] of [[0,0],[0,.3],[0,-.3],[.3,0],[-.3,0],[.25,.25],[-.25,-.25]]) {
        const p=api.project(s.x+dx, s.y+0.02, s.z+dz);
        if (p.ok) out.push({x:p.x,y:p.y});
      }
      return out;
    }""")
    log("候选点击点:", pts)
    for i, pt in enumerate(pts):
        pg.mouse.click(pt["x"], pt["y"])
        pg.wait_for_timeout(700)
        hits = pg.evaluate("() => window.__hits")
        log(f"  点 #{i+1} ({int(pt['x'])},{int(pt['y'])}) → 事件 {hits}  弹窗 {modal_open(pg)}")
        if modal_open(pg):
            log("命中！")
            break
    b.close()
log("done")
