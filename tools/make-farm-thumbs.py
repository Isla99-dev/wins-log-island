#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成农场缩略图（js/data/farm-thumbs.js）—— 可以重复跑，跑多少次结果都一样。

    python3 tools/make-farm-thumbs.py

做法：
  1. 开一个本地静态服务（只服务仓库根目录），打开 tools/render-farm-thumbs.html；
  2. 那个页面用 js/ui/furn-view.js + js/scene/farm-props.js 渲每个模型：
     240×180（4:3）+ 4 倍超采样 + 卡通材质 + #1b2133 轮廓线，和详情页实时渲染同一份代码；
  3. 读回 PNG → PIL 转 WebP q85 → base64 写进 js/data/farm-thumbs.js。

js/data/farm-thumbs.js 是**生成文件**，不要手改；要改图就改 tools/ 里的脚本再跑一遍。
"""
import base64, functools, http.server, io, json, os, socketserver, sys, threading
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "js", "data", "farm-thumbs.js")
# 缩略图的键 → 渲哪个模型（种子卡要的是麦穗那张）
ALIAS = {"wheat": "wheat4"}
# 小麦的其它阶段只是备选，不进文件
WHEAT_STAGES = ["wheat1", "wheat2", "wheat3", "wheat4", "wheatCrop"]

def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    httpd.socket.setsockopt(1, 2, 1)          # SO_REUSEADDR
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port

def main():
    httpd, port = serve()
    url = "http://127.0.0.1:%d/tools/render-farm-thumbs.html" % port
    data, errs = {}, []
    with sync_playwright() as p:
        br = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader",
                                     "--no-sandbox", "--disable-dev-shm-usage"])
        ctx = br.new_context(viewport={"width": 400, "height": 400}, device_scale_factor=1)
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)[:300]))
        pg.on("console", lambda m: errs.append("console: " + m.text[:200]) if m.type == "error" else None)
        pg.goto(url, wait_until="domcontentloaded", timeout=300000)
        pg.wait_for_function("window.__ready === true", timeout=600000)
        print("要渲的模型数:", pg.evaluate("() => window.__count"), flush=True)
        data = pg.evaluate("() => window.__renderAll()")
        br.close()
    httpd.shutdown()
    if errs:
        print("页面报错:", errs[:5], flush=True)

    # PNG → WebP q85 → base64
    thumbs = {}
    for k, v in sorted(data.items()):
        raw = base64.b64decode(v.split(",", 1)[1])
        im = Image.open(io.BytesIO(raw)).convert("RGBA")
        buf = io.BytesIO()
        im.save(buf, "WEBP", quality=85, method=6)
        thumbs[k] = base64.b64encode(buf.getvalue()).decode("ascii")
    for alias, src in ALIAS.items():
        if src in thumbs:
            thumbs[alias] = thumbs[src]
    # 小麦的其它阶段只是备选，不写进文件
    for k in WHEAT_STAGES:
        thumbs.pop(k, None)
    if not thumbs:
        print("一张都没渲出来 —— 先看上面的报错", flush=True)
        sys.exit(1)

    lines = [
        "/* 农场缩略图（M5 第 3 步 · D）· 240×180（4:3）· 透明背景 · 每件按自己的包围盒自动取景",
        " *   卡通材质 + #1b2133 轮廓线 + 和岛上一样的调色（见 js/ui/furn-view.js）——",
        " *   和详情页实时渲染的大图是同一份代码，所以两边颜色一致。",
        " *   开发期用 tools/make-farm-thumbs.py 渲染好的，运行时不再加载模型；",
        " *   家园面板要用时才加载这个文件。**生成文件，别手改。**",
        " *   key = 商品 id（和 js/game/farm-config.js 里 SHOP.ITEMS 对得上）；",
        " *   wheat = 小麦种子（麦穗那张）。 */",
        "var FARM_THUMBS = {"
    ]
    keys = sorted(thumbs.keys())
    for i, k in enumerate(keys):
        lines.append('  %s: "data:image/webp;base64,%s"%s'
                     % (json.dumps(k, ensure_ascii=False), thumbs[k], "," if i < len(keys) - 1 else ""))
    lines.append("};")
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("缩略图已写：%d 张 -> %s（%.1f KB）" % (len(keys), OUT, os.path.getsize(OUT) / 1024.0), flush=True)

if __name__ == "__main__":
    main()
