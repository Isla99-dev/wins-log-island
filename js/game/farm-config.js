/*
 * 经营玩法（第 1 期）· 全部数值都在这个文件里
 *
 * 规则（照抄在这里，改的时候记得一起改）：
 *   - 金币只来自「做完清单任务」。种地、收割本身不产金币。
 *   - 作物生长只按「一起做」的专注时间算。现实时间不算，离线不算。
 *   - 第一株小麦是新手引导：1 分钟成熟；之后默认 10 分钟成熟。
 *
 * 时间单位一律 ms（毫秒）。生长时长是「专注毫秒」，不是现实时间。
 *
 * 逻辑（js/game/farm.js）、界面（js/game/farm-ui.js）、3D 画面（js/scene/island3d.js）
 * 都不写死数字 —— 要改价、改时长，改这里就行。以后换画风只换 3D 那边的模型，这里的数字不用动。
 */
var FarmConfig = {
  VERSION: 1,

  // 金币
  COINS: {
    START: 60,     // 开局送的金币
    PER_TASK: 10   // 每做完一件清单任务 +10
  },

  // 开田：花金币在岛上空地开一块田。第一块便宜，之后每块贵一点。
  FIELD: {
    FIRST_PRICE: 15,  // 第一块田的价格
    PRICE_STEP: 10,   // 之后每开一块涨这么多
    MAX: 6,           // 最多几块田
    SIZE: 1.15        // 田块边长（3D 用的）
  },

  // 作物（现在只有小麦；以后加别的作物就在这里加一项）
  CROP: {
    wheat: {
      id: "wheat",
      price: 5,                 // 种子价格
      nameKey: "farm.wheat",    // 名字（去 i18n.js 取）
      noteKey: "farm.wheatNote",
      TUTORIAL_GROW_MS: 60 * 1000,    // 第一株：1 分钟成熟（新手引导）
      GROW_MS: 10 * 60 * 1000,        // 之后默认 10 分钟成熟
      YIELD: 1,                       // 收一次得几个
      STAGES: 3,                      // 阶段数：幼苗 → 长高 → 成熟
      STAGE_AT: [0, .34, .67]         // 各阶段的分界（进度 0~1）
    }
  },

  /* ================= 商店（C 轮）====================
     卖的是 A 轮接进农场区的那 15 个模型（商品 id 和 farm-props.js 里的 id 一致）。
     价格 / 上限 / 占几格 / 前置条件 **全在这里** —— 逻辑、界面、3D 里一个数字都不写死。

     占格：宽 × 深，单位 = 格（1 格 = 1.75m，和田片区同一格）。
     前置条件 needs：要先有其中任意一个模型才能买（鸡鸭要鸡舍，牛羊猪要任一谷仓）。
     ENABLE_ANIMALS_IN_PROD：动物的许可还没最终确认（models-incoming/SOURCES.md），
     false 时线上发布版不显示「动物」这一类。 */
  SHOP: {
    REFUND: 0,                  // 「收起」退回来多少（0 = 不退）
    ENABLE_ANIMALS_IN_PROD: false,
    CATS: [
      { id: "build",  nameKey: "farm.shopCatBuild" },
      { id: "fence",  nameKey: "farm.shopCatFence" },
      { id: "animal", nameKey: "farm.shopCatAnimal" }
    ],
    ITEMS: {
      /* —— 建筑 —— */
      barn:        { id: "barn",        cat: "build", price: 120, limit: 2,  fw: 3, fd: 3, needs: null },
      smallBarn:   { id: "smallBarn",   cat: "build", price: 80,  limit: 2,  fw: 3, fd: 3, needs: null },
      bigBarn:     { id: "bigBarn",     cat: "build", price: 200, limit: 1,  fw: 3, fd: 3, needs: null },
      openBarn:    { id: "openBarn",    cat: "build", price: 100, limit: 2,  fw: 3, fd: 3, needs: null },
      silo:        { id: "silo",        cat: "build", price: 90,  limit: 2,  fw: 2, fd: 2, needs: null },
      chickenCoop: { id: "chickenCoop", cat: "build", price: 60,  limit: 2,  fw: 2, fd: 2, needs: null },
      well:        { id: "well",        cat: "build", price: 40,  limit: 2,  fw: 1, fd: 1, needs: null },
      windmill:    { id: "windmill",    cat: "build", price: 150, limit: 1,  fw: 3, fd: 1, needs: null },
      /* —— 围栏 —— */
      fence:       { id: "fence",       cat: "fence", price: 12,  limit: 24, fw: 4, fd: 1, needs: null },
      fence2:      { id: "fence2",      cat: "fence", price: 12,  limit: 24, fw: 4, fd: 1, needs: null },
      /* —— 动物（线上发布版先不显示）—— */
      chicken:     { id: "chicken",     cat: "animal", price: 30,  limit: 6, fw: 1, fd: 1, needs: ["chickenCoop"] },
      duck:        { id: "duck",        cat: "animal", price: 30,  limit: 6, fw: 1, fd: 1, needs: ["chickenCoop"] },
      cow:         { id: "cow",         cat: "animal", price: 120, limit: 4, fw: 1, fd: 2, needs: ["barn", "smallBarn", "bigBarn", "openBarn"] },
      pig:         { id: "pig",         cat: "animal", price: 80,  limit: 4, fw: 1, fd: 1, needs: ["barn", "smallBarn", "bigBarn", "openBarn"] },
      sheep:       { id: "sheep",       cat: "animal", price: 70,  limit: 6, fw: 1, fd: 1, needs: ["barn", "smallBarn", "bigBarn", "openBarn"] }
    }
  },

  TICK_MS: 1000   // 多久检查一次生长
};
