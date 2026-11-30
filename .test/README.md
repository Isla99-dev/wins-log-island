# 测试

农场（经营玩法第 1 期）的测试。两种，分开跑。

## 1. 单元测试（不需要浏览器）

```bash
node .test/farm.test.js
```

64 项。重点盯这三条：

- 金币只来自「做完清单任务」
- 作物只按「一起做」的专注时间生长（现实时间不算、离线不算）
- 存档刷新后不丢（田、进度、库存都在）

## 2. 端到端（需要浏览器）

要装 Playwright，并且先在本地起一个静态服务：

```bash
pip install playwright && playwright install chromium
python3 -m http.server 8081          # 在仓库根目录跑
```

然后另开一个终端：

```bash
python3 .test/farm-e2e.py            # 完整流程：得金币 → 开田 → 种 → 计时 → 成熟 → 收割
python3 .test/farm-harvest.py        # 走「更多 → 农场」导航 + 收割
python3 .test/farm-fx.py             # 抓特效截图（种子洒落 / 金色粒子 / 「+1 小麦」）
python3 .test/farm-fx.py cut         # 只跑收割那一场
```

截图默认存到仓库根目录的 `screenshots-3d/`（不进 git）。想换个地方就设环境变量：

```bash
WINSLOG_SHOTS=/tmp/my-shots python3 .test/farm-e2e.py
```

脚本里的小岛地址默认是 `http://127.0.0.1:8081/index.html`，端口不一样的话改脚本顶部的 `BASE`。

> 提示：无头浏览器的软件渲染很慢，整条用例 3~8 分钟，别以为卡住了。超时给到 90~150 秒。
