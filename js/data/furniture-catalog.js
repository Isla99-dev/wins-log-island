/* 家具商品目录（M5 第 2 步 · 商品化）
 *   —— 一件家具一条记录：id / 中英文名 / 系列 / 分类 / 摆放方式 / 价格 / 占地格数 / 缩略图 / 来源与许可
 *   —— 缩略图在 js/data/furn-thumbs.js（base64，240×180 四比三，透明背景），面板要用时才加载那个文件
 *   —— 模型在 js/scene/furn-<系列>.js，进小屋时才加载；这里只存数据，不碰模型
 *   —— 摆放格：1 格 = 0.5 米 × 0.5 米（按缩放后的真实尺寸往上取整），值都写在这一个文件里
 *   —— 价格是占位值（第 3 步接上金币再调）
 *   —— inRoom = 这件已经摆进小屋了
 */
window.FurnitureCatalog = (function () {

  /* 摆放格：1 格多少米 */
  var GRID = { cell: 0.5 };

  /* 三个素材包：来源、许可、模型文件 */
  var SERIES = {
    "kenney": {
      name: "Kenney",
      pack: "Furniture Kit (2.0)",
      author: "Kenney",
      url: "https://kenney.nl/assets/furniture-kit",
      license: "CC0",
      file: "js/scene/furn-kenney.js",
      source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit"
    },
    "kaykit": {
      name: "KayKit",
      pack: "KayKit : Furniture Bits (1.0)",
      author: "Kay Lousberg",
      url: "https://kaylousberg.itch.io/furniture-bits",
      license: "CC0",
      file: "js/scene/furn-kaykit.js",
      source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits"
    },
    "sjolle": {
      name: "Squareish",
      pack: "Low poly house items 01",
      author: "sjolle",
      url: "https://sjolle.itch.io/low-poly-house-items-1",
      license: "CC0",
      file: "js/scene/furn-sjolle.js",
      source: "sjolle · Low poly house items 01 · https://sjolle.itch.io/low-poly-house-items-1"
    },
  };

  /* 分类 / 摆放方式（枚举，顺序就是面板里的显示顺序） */
  var CATS = ["bed", "table", "chair", "sofa", "storage", "lamp", "plant", "decor"];
  var PLACES = ["floor", "wall", "desk"];

  /* 全部商品（35 件） */
  var ITEMS = [
    { id: "bedDouble", nameZh: "双人床", nameEn: "Double bed", series: "kenney", cat: "bed", place: "wall", price: 160, cells: [5, 6], size: [2.199, 0.862, 2.587], thumb: "bedDouble", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: false },
    { id: "table", nameZh: "餐桌", nameEn: "Dining table", series: "kenney", cat: "table", place: "floor", price: 80, cells: [4, 3], size: [1.935, 0.751, 1.029], thumb: "table", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: false },
    { id: "chair", nameZh: "木椅", nameEn: "Wooden chair", series: "kenney", cat: "chair", place: "floor", price: 45, cells: [1, 1], size: [0.460, 1.081, 0.460], thumb: "chair", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "chairCushion", nameZh: "软垫椅", nameEn: "Cushioned chair", series: "kenney", cat: "chair", place: "floor", price: 55, cells: [1, 1], size: [0.460, 1.058, 0.460], thumb: "chairCushion", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: false },
    { id: "loungeSofa", nameZh: "双人沙发", nameEn: "Two-seat sofa", series: "kenney", cat: "sofa", place: "wall", price: 120, cells: [5, 2], size: [2.254, 1.058, 0.943], thumb: "loungeSofa", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "loungeChair", nameZh: "单人沙发", nameEn: "Armchair", series: "kenney", cat: "sofa", place: "floor", price: 85, cells: [3, 2], size: [1.127, 1.058, 0.943], thumb: "loungeChair", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: false },
    { id: "bookcaseOpen", nameZh: "开放书架", nameEn: "Open bookcase", series: "kenney", cat: "storage", place: "wall", price: 100, cells: [2, 2], size: [0.920, 2.024, 0.575], thumb: "bookcaseOpen", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "cabinetBed", nameZh: "床头柜", nameEn: "Bedside cabinet", series: "kenney", cat: "storage", place: "floor", price: 40, cells: [2, 1], size: [0.612, 0.536, 0.495], thumb: "cabinetBed", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "lampRoundFloor", nameZh: "落地灯", nameEn: "Floor lamp", series: "kenney", cat: "lamp", place: "floor", price: 55, cells: [1, 1], size: [0.350, 1.978, 0.404], thumb: "lampRoundFloor", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "lampRoundTable", nameZh: "圆台灯", nameEn: "Round table lamp", series: "kenney", cat: "lamp", place: "desk", price: 35, cells: [1, 1], size: [0.350, 0.723, 0.404], thumb: "lampRoundTable", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "pottedPlant", nameZh: "大绿植", nameEn: "Potted plant", series: "kenney", cat: "plant", place: "floor", price: 45, cells: [1, 2], size: [0.488, 1.504, 0.555], thumb: "pottedPlant", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "plantSmall2", nameZh: "小盆栽", nameEn: "Small potted plant", series: "kenney", cat: "plant", place: "desk", price: 20, cells: [1, 1], size: [0.218, 0.322, 0.218], thumb: "plantSmall2", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "books", nameZh: "一摞书", nameEn: "Stack of books", series: "kenney", cat: "decor", place: "desk", price: 15, cells: [1, 1], size: [0.346, 0.239, 0.217], thumb: "books", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "desk", nameZh: "书桌", nameEn: "Writing desk", series: "kenney", cat: "table", place: "wall", price: 90, cells: [4, 2], size: [1.689, 0.884, 0.902], thumb: "desk", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "laptop", nameZh: "笔记本电脑", nameEn: "Laptop", series: "kenney", cat: "decor", place: "desk", price: 60, cells: [2, 2], size: [0.607, 0.372, 0.552], thumb: "laptop", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "rugRound", nameZh: "圆地毯", nameEn: "Round rug", series: "kenney", cat: "decor", place: "floor", price: 40, cells: [5, 5], size: [2.116, 0.023, 2.116], thumb: "rugRound", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "tableCoffeeSquare", nameZh: "方茶几", nameEn: "Square coffee table", series: "kenney", cat: "table", place: "floor", price: 50, cells: [2, 2], size: [0.920, 0.529, 0.920], thumb: "tableCoffeeSquare", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: true },
    { id: "pillow", nameZh: "枕头", nameEn: "Pillow", series: "kenney", cat: "decor", place: "floor", price: 15, cells: [2, 1], size: [0.529, 0.511, 0.204], thumb: "pillow", file: "js/scene/furn-kenney.js", license: "CC0", source: "Kenney · Furniture Kit (2.0) · https://kenney.nl/assets/furniture-kit", inRoom: false },
    { id: "bed_single_A", nameZh: "单人床", nameEn: "Single bed", series: "kaykit", cat: "bed", place: "wall", price: 110, cells: [4, 6], size: [1.600, 1.000, 3.000], thumb: "bed_single_A", file: "js/scene/furn-kaykit.js", license: "CC0", source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits", inRoom: true },
    { id: "table_medium", nameZh: "方桌", nameEn: "Medium table", series: "kaykit", cat: "table", place: "floor", price: 70, cells: [4, 4], size: [1.700, 0.850, 1.700], thumb: "table_medium", file: "js/scene/furn-kaykit.js", license: "CC0", source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits", inRoom: false },
    { id: "chair_B", nameZh: "餐椅", nameEn: "Dining chair", series: "kaykit", cat: "chair", place: "floor", price: 50, cells: [2, 2], size: [0.637, 1.070, 0.718], thumb: "chair_B", file: "js/scene/furn-kaykit.js", license: "CC0", source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits", inRoom: false },
    { id: "couch", nameZh: "三人沙发", nameEn: "Couch", series: "kaykit", cat: "sofa", place: "wall", price: 130, cells: [6, 3], size: [2.550, 1.040, 1.360], thumb: "couch", file: "js/scene/furn-kaykit.js", license: "CC0", source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits", inRoom: false },
    { id: "cabinet_medium", nameZh: "储物柜", nameEn: "Storage cabinet", series: "kaykit", cat: "storage", place: "wall", price: 75, cells: [4, 2], size: [1.700, 0.850, 0.851], thumb: "cabinet_medium", file: "js/scene/furn-kaykit.js", license: "CC0", source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits", inRoom: false },
    { id: "lamp_standing", nameZh: "立式落地灯", nameEn: "Standing floor lamp", series: "kaykit", cat: "lamp", place: "floor", price: 60, cells: [2, 2], size: [0.850, 2.142, 0.850], thumb: "lamp_standing", file: "js/scene/furn-kaykit.js", license: "CC0", source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits", inRoom: false },
    { id: "cactus_medium_A", nameZh: "仙人掌", nameEn: "Cactus", series: "kaykit", cat: "plant", place: "floor", price: 30, cells: [2, 2], size: [0.748, 0.703, 0.711], thumb: "cactus_medium_A", file: "js/scene/furn-kaykit.js", license: "CC0", source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits", inRoom: false },
    { id: "book_set", nameZh: "一摞书", nameEn: "Book set", series: "kaykit", cat: "decor", place: "desk", price: 15, cells: [2, 1], size: [0.663, 0.425, 0.310], thumb: "book_set", file: "js/scene/furn-kaykit.js", license: "CC0", source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits", inRoom: true },
    { id: "table_low", nameZh: "矮桌", nameEn: "Low table", series: "kaykit", cat: "table", place: "floor", price: 45, cells: [5, 3], size: [2.040, 0.425, 1.275], thumb: "table_low", file: "js/scene/furn-kaykit.js", license: "CC0", source: "Kay Lousberg · KayKit : Furniture Bits (1.0) · https://kaylousberg.itch.io/furniture-bits", inRoom: false },
    { id: "lamp01", nameZh: "小夜灯", nameEn: "Little lamp", series: "sjolle", cat: "lamp", place: "desk", price: 25, cells: [1, 1], size: [0.201, 0.297, 0.201], thumb: "lamp01", file: "js/scene/furn-sjolle.js", license: "CC0", source: "sjolle · Low poly house items 01 · https://sjolle.itch.io/low-poly-house-items-1", inRoom: false },
    { id: "vase01", nameZh: "花瓶", nameEn: "Vase", series: "sjolle", cat: "decor", place: "desk", price: 20, cells: [1, 1], size: [0.252, 0.375, 0.265], thumb: "vase01", file: "js/scene/furn-sjolle.js", license: "CC0", source: "sjolle · Low poly house items 01 · https://sjolle.itch.io/low-poly-house-items-1", inRoom: false },
    { id: "tablecupwood01", nameZh: "木杯", nameEn: "Wooden cup", series: "sjolle", cat: "decor", place: "desk", price: 10, cells: [1, 1], size: [0.086, 0.117, 0.090], thumb: "tablecupwood01", file: "js/scene/furn-sjolle.js", license: "CC0", source: "sjolle · Low poly house items 01 · https://sjolle.itch.io/low-poly-house-items-1", inRoom: true },
    { id: "book01", nameZh: "一本小书", nameEn: "Pocket book", series: "sjolle", cat: "decor", place: "desk", price: 12, cells: [1, 1], size: [0.168, 0.229, 0.077], thumb: "book01", file: "js/scene/furn-sjolle.js", license: "CC0", source: "sjolle · Low poly house items 01 · https://sjolle.itch.io/low-poly-house-items-1", inRoom: false },
    { id: "tableplate01", nameZh: "盘子", nameEn: "Plate", series: "sjolle", cat: "decor", place: "desk", price: 12, cells: [1, 1], size: [0.290, 0.010, 0.305], thumb: "tableplate01", file: "js/scene/furn-sjolle.js", license: "CC0", source: "sjolle · Low poly house items 01 · https://sjolle.itch.io/low-poly-house-items-1", inRoom: false },
    { id: "candlestick01", nameZh: "烛台", nameEn: "Candlestick", series: "sjolle", cat: "decor", place: "desk", price: 18, cells: [1, 1], size: [0.121, 0.194, 0.121], thumb: "candlestick01", file: "js/scene/furn-sjolle.js", license: "CC0", source: "sjolle · Low poly house items 01 · https://sjolle.itch.io/low-poly-house-items-1", inRoom: false },
    { id: "tablechest02", nameZh: "收纳箱", nameEn: "Storage chest", series: "sjolle", cat: "storage", place: "wall", price: 35, cells: [1, 1], size: [0.449, 0.303, 0.388], thumb: "tablechest02", file: "js/scene/furn-sjolle.js", license: "CC0", source: "sjolle · Low poly house items 01 · https://sjolle.itch.io/low-poly-house-items-1", inRoom: false },
    { id: "pictureframetable01", nameZh: "桌面相框", nameEn: "Table picture frame", series: "sjolle", cat: "decor", place: "desk", price: 20, cells: [1, 1], size: [0.057, 0.070, 0.091], thumb: "pictureframetable01", file: "js/scene/furn-sjolle.js", license: "CC0", source: "sjolle · Low poly house items 01 · https://sjolle.itch.io/low-poly-house-items-1", inRoom: false },
  ];

  function item(id) {
    for (var i = 0; i < ITEMS.length; i++) if (ITEMS[i].id === id) return ITEMS[i];
    return null;
  }
  function ids() { return ITEMS.map(function (i) { return i.id; }); }
  function bySeries(s) { return ITEMS.filter(function (i) { return i.series === s; }); }
  function byCat(c) { return ITEMS.filter(function (i) { return i.cat === c; }); }
  function byPlace(p) { return ITEMS.filter(function (i) { return i.place === p; }); }
  function inRoom() { return ITEMS.filter(function (i) { return i.inRoom; }); }
  function notInRoom() { return ITEMS.filter(function (i) { return !i.inRoom; }); }
  function cats() { return CATS.slice(); }
  function places() { return PLACES.slice(); }
  function totalPrice() {
    var n = 0;
    ITEMS.forEach(function (i) { n += i.price; });
    return n;
  }

  return {
    VERSION: 1, GRID: GRID, SERIES: SERIES, ITEMS: ITEMS,
    item: item, ids: ids, bySeries: bySeries, byCat: byCat, byPlace: byPlace,
    inRoom: inRoom, notInRoom: notInRoom, cats: cats, places: places, totalPrice: totalPrice
  };
})();
