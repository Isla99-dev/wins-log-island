import re, json, time, os
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8081/index.html"
SHOTS = os.environ.get("WINSLOG_SHOTS", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "screenshots-3d"))
os.makedirs(SHOTS, exist_ok=True)

INIT = """(function(){
  var d=new Date(),p=function(n){return String(n).padStart(2,'0');};
  var k=d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
  var days={}; days[k]={tasks:[{id:'seed1',text:'写周报',createdAt:Date.now(),doneAt:null}],energy:'mid',energyAsked:true};
  localStorage.setItem('winslog-island-v1', JSON.stringify({
    version:3, days:days, meta:{onboarded:Date.now(),energy:'mid'},
    island:{spent:0,rain:true,objs:[],trees:{}},
    farm:{fields:[],inventory:{wheat:0},spent:0,tutorial:false}
  }));
  localStorage.setItem('winslog-lang','zh');
  localStorage.setItem('winslog-island3d-tip','1');
})();"""

t0 = time.time()
def log(*a): print("[%5.1fs]" % (time.time()-t0), *a, flush=True)

def shot(pg, name, wait=0):
    if wait: pg.wait_for_timeout(wait)
    pg.screenshot(path=f"{SHOTS}/{name}.png", timeout=150000)
    log(f"截图 {name}.png")

def drawer(pg, state):
    pg.evaluate("(s) => { if (window.Sheet) Sheet.go(s); }", state)
    pg.wait_for_timeout(700)

def tab(pg, page):
    pg.evaluate("(p) => { const b=document.querySelector('.i3-tab[data-page=\"'+p+'\"]'); if(b) b.click(); }", page)
    pg.wait_for_timeout(700)

def modal_open(pg):
    return pg.evaluate("() => { const m=document.getElementById('farm-modal'); return m && !m.hidden; }")

def modal_title(pg):
    return pg.evaluate("() => document.getElementById('farm-modal-t').textContent")

def open_more(pg):
    """打开「更多」菜单"""
    pg.evaluate("() => document.querySelector('#i3-nav [data-go=\"more\"]').click()")
    pg.wait_for_timeout(700)

def start_dig(pg):
    """更多 → 开垦新田（进选位置模式）"""
    open_more(pg)
    pg.evaluate("() => document.querySelector('#i3-more [data-more=\"farm\"]').click()")
    pg.wait_for_timeout(1200)

def pick_spot(pg, cands):
    """在岛上点一块空地，返回点中了没有"""
    pos = pg.evaluate("""(cands) => {
       const api = Island.farm(); if (!api) return null;
       for (const [x,z] of cands) {
         const p = api.project(x, 0.06, z);
         if (p.ok && p.x > 24 && p.x < innerWidth-24 && p.y > 110 && p.y < innerHeight-150) return {x:p.x,y:p.y,cx:x,cz:z};
       }
       return null;
    }""", cands)
    if not pos: return None
    pg.mouse.click(pos["x"], pos["y"])
    pg.wait_for_timeout(1300)
    return pos if modal_open(pg) else None

def click_field(pg, tries=8):
    """点那块田：小人可能挡在前面，所以多试几个位置"""
    diag = pg.evaluate("""() => {
      const api = Island.farm(); if (!api) return null;
      const list = Farm.fields(); const f = list[list.length-1]; if (!f) return null;
      const s = api.spot(f.id);
      const me = api.project(s.x, s.y+0.02, s.z);
      return { field: me.ok ? {x:Math.round(me.x),y:Math.round(me.y)} : null, spot: s };
    }""")
    log("田的位置:", diag)
    pts = pg.evaluate("""() => {
      const api = Island.farm(); if (!api) return [];
      const list = Farm.fields(); const f = list[list.length-1]; if (!f) return [];
      const s = api.spot(f.id); const out = [];
      const offs = [[0,0],[0,.3],[0,-.3],[.3,0],[-.3,0],[.25,.25],[-.25,-.25],[0,.45]];
      for (const [dx,dz] of offs) {
        const p = api.project(s.x+dx, s.y+0.02, s.z+dz);
        if (p.ok) out.push({x:p.x,y:p.y});
      }
      return out;
    }""")
    for pt in pts:
        pg.mouse.click(pt["x"], pt["y"])
        pg.wait_for_timeout(900)
        if modal_open(pg):
            log("点中田了")
            return True
    log(f"没点中田，试了 {len(pts)} 个位置")
    return False

CANDS = [[3,0],[0,-2],[-1,-3],[4,1],[5,0],[-3,-4],[0,-1],[3,-2]]

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader","--enable-unsafe-swiftshader","--no-sandbox","--disable-dev-shm-usage"])
    ctx = b.new_context(viewport={"width":390,"height":844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.set_default_timeout(120000)
    pg = ctx.new_page()
    pg.add_init_script(INIT)
    pg.goto(BASE, wait_until="load", timeout=60000)
    pg.wait_for_timeout(26000)
    log("页面加载完成")
    log("没有农场页:", pg.evaluate("() => !document.getElementById('i3-farm') && !document.querySelector('.i3-tab[data-page=\"farm\"]')"))
    log("可开田的格子数:", pg.evaluate("() => Island.farm().tillable().length"))

    # ---------- 1. 做完一个清单任务 → 得金币 ----------
    log("=== 第 1 步：做完一个任务得金币 ===")
    drawer(pg, "full")
    tab(pg, "tasks")
    pg.click("#todo li .check", force=True)
    pg.wait_for_timeout(900)
    drawer(pg, "peek")
    shot(pg, "farm2-1-coin", wait=300)
    log("金币 =", pg.evaluate("() => Store.coins()"), "今日 Wins =", pg.evaluate("() => Store.winsOf().length"))

    # ---------- 2. 开田（更多 → 开垦新田 → 点岛上空地） ----------
    log("=== 第 2 步：点空地开田 ===")
    start_dig(pg)
    shot(pg, "farm2-2-dig-hint")
    pos = pick_spot(pg, CANDS)
    if not pos:
        log("!! 没点中空地")
    else:
        log("选的位置:", pos)
        shot(pg, "farm2-3-dig-confirm")
        log("弹窗标题:", modal_title(pg))
        pg.click("#farm-modal-yes", force=True)
        log("开始挖…")
        shot(pg, "farm2-4-dig-anim", wait=2500)
        pg.wait_for_timeout(7000)
        shot(pg, "farm2-5-field")
        log("田:", pg.evaluate("() => JSON.stringify(Farm.fields().map(f=>({cell:f.cell,built:f.built})))"),
            "金币 =", pg.evaluate("() => Store.coins()"))

    # ---------- 3. 点田 → 选种子 ----------
    log("=== 第 3 步：点田选种子 ===")
    if not click_field(pg):
        log("这块田被挡住，换个空地再挖一块")
        start_dig(pg)
        pos = pick_spot(pg, CANDS[1:])
        if pos:
            pg.click("#farm-modal-yes", force=True)
            pg.wait_for_timeout(12000)
            log("  又挖了一块", pos)
            click_field(pg)
    if modal_open(pg):
        shot(pg, "farm2-6-seed-chooser")
        log("弹窗标题:", modal_title(pg))
        log("种子选项:", pg.evaluate("() => Array.from(document.querySelectorAll('.farm-seed')).map(b=>b.innerText.replace(/\\n/g,' / ')).join(' | ')"))
        pg.click("#farm-modal-opts .farm-seed", force=True)   # 选小麦
        pg.wait_for_timeout(3000)
        shot(pg, "farm2-7-sow-anim")
        pg.wait_for_timeout(6000)
        shot(pg, "farm2-8-seedling")
        log("作物:", pg.evaluate("() => { const l=Farm.fields(); return JSON.stringify(l[l.length-1].crop); }"))

    # ---------- 4. 一起做计时 → 生长 ----------
    log("=== 第 4 步：一起做计时，作物生长 ===")
    drawer(pg, "full")
    pg.evaluate("() => document.dispatchEvent(new CustomEvent('companion:start', {detail:{text:'写周报'}}))")
    pg.wait_for_timeout(1200)
    pg.click('.comp-scene[data-scene="farm"]', force=True)
    pg.wait_for_timeout(500)
    pg.click('#comp-mins [data-min="0"]', force=True)   # 不计时
    pg.wait_for_timeout(400)
    pg.click("#comp-go", force=True)
    pg.wait_for_timeout(4000)
    log("计时开始，场景 =", pg.evaluate("() => Companion.state() && Companion.state().scene"))
    shot(pg, "farm2-9-focus-start")
    pg.wait_for_timeout(22000)
    shot(pg, "farm2-10-growing")
    log("进度:", pg.evaluate("() => JSON.stringify({p:(()=>{const l=Farm.fields(),f=l[l.length-1];return {p:Farm.progressOf(f),stage:f.crop.stage,ready:f.crop.ready}})()})"))
    pg.wait_for_timeout(40000)
    shot(pg, "farm2-11-mature")
    log("进度:", pg.evaluate("() => JSON.stringify({p:(()=>{const l=Farm.fields(),f=l[l.length-1];return {p:Farm.progressOf(f),stage:f.crop.stage,ready:f.crop.ready}})()})"))

    # ---------- 5. 收割 ----------
    log("=== 第 5 步：点田收割 ===")
    pg.click("#comp-quit", force=True)
    pg.wait_for_timeout(3000)
    if click_field(pg):
        shot(pg, "farm2-12-harvest-confirm")
        log("弹窗标题:", modal_title(pg))
        pg.click("#farm-modal-yes", force=True)
        pg.wait_for_timeout(3000)
        shot(pg, "farm2-13-cut-anim")
        pg.wait_for_timeout(6000)
        shot(pg, "farm2-14-harvested")
    log("库存小麦 =", pg.evaluate("() => Farm.wheat()"), "金币 =", pg.evaluate("() => Store.coins()"))
    log("顶栏小麦 =", pg.evaluate("() => document.getElementById('st-wheat').textContent"),
        "顶栏金币 =", pg.evaluate("() => document.getElementById('st-coins').textContent"))
    b.close()
log("done")
