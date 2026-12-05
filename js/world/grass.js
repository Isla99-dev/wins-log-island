/* 草的实例组合并。
   —— 为什么：art-spec 的 grassField 每片草铺 6 个颜色变体 = 6 个实例网格 = 6 个 draw call，
      全场 5 片草就是 30 个 draw call（占整场七分之一）。
   —— 怎么合：变体之间差的只有「颜色」和「一点造型」。
      颜色搬到 instanceColor（每个实例一个颜色），造型保留 2 份（两种草叶轮流用）。
   —— 颜色为什么不变：一片草的顶点色 = 「这一片叶子的颜色」= 基准色 + 每片叶子的明暗差。
      把顶点色除以基准色（基准色取该变体顶点色的中位数，差 1~2% 肉眼看不出），
      再把基准色放进 instanceColor，渲染出来还是原来那个颜色。
   —— ⚠️ 坑（three.js r128）：合并后的实例网格必须用「自己的材质」。
      r128 的 setProgram 不会因为 instanceColor 从 null 变成有值就换程序；
      这个材质是全场景共用的（三叶草 art-spec.js:1172 也是同一份参数），
      谁先渲染谁定程序 —— 三叶草先用它，程序里就没有 USE_INSTANCING_COLOR，
      于是合并后的草颜色全丢，渲染成白色（被日光照成奶油白、背光处照成淡紫）。
      克隆一份材质，它就会单独编译带 USE_INSTANCING_COLOR 的程序。 */
window.WorldGrass = (function () {
  var T = window.THREE;

  var SHAPES = 2;          // 每片草保留几种造型

  // 合并后的实例网格专用材质（见文件头注释：r128 不会因为 instanceColor 自动换程序）
  var _instMats = {};
  function instMat(src) {
    if (!_instMats[src.id]) {
      var m = src.material.clone();
      m.needsUpdate = true;      // 让它单独编译带 USE_INSTANCING_COLOR 的程序
      _instMats[src.id] = m;
    }
    return _instMats[src.id];
  }

  // 取一组颜色里的中位数（线性空间；srgb 转换是单调的，所以中位数可以这样取）
  function median(arr) {
    var a = Array.prototype.slice.call(arr);
    a.sort(function (x, y) { return x - y; });
    return a[(a.length - 1) >> 1];
  }
  function baseColor(geo) {
    var col = geo.attributes && geo.attributes.color;
    if (!col) return null;
    var n = col.count, r = [], g = [], b = [];
    for (var i = 0; i < n; i++) {
      r.push(col.getX(i)); g.push(col.getY(i)); b.push(col.getZ(i));
    }
    return { r: median(r), g: median(g), b: median(b) };
  }

  // 把一片草（grassField 返回的 Group）合并成 SHAPES 个实例网格
  function merge(field) {
    var ims = [];
    field.traverse(function (o) { if (o.isInstancedMesh) ims.push(o); });
    if (ims.length < 2) return 0;

    var variants = ims.map(function (im) {
      return { im: im, base: baseColor(im.geometry) };
    }).filter(function (v) {
      return v.base && v.base.r > 0 && v.base.g > 0 && v.base.b > 0;
    });
    if (variants.length < 2) return 0;

    var buckets = [];
    for (var s = 0; s < SHAPES; s++) buckets.push({ items: [] });
    variants.forEach(function (v, idx) { buckets[idx % SHAPES].items.push(v); });

    var made = 0;
    buckets.forEach(function (b) {
      if (!b.items.length) return;
      var src = b.items[0].im;
      var total = 0;
      b.items.forEach(function (v) { total += v.im.count; });
      if (!total) return;
      // 这一组的造型：用第一个变体的几何体，顶点色除以它的基准色
      var geo = src.geometry.clone();
      var col = geo.attributes.color;
      if (col) {
        var arr = col.array, base = b.items[0].base;
        for (var i = 0; i < arr.length; i += 3) {
          arr[i] = arr[i] / base.r;
          arr[i + 1] = arr[i + 1] / base.g;
          arr[i + 2] = arr[i + 2] / base.b;
        }
        col.needsUpdate = true;
      }
      var im = new T.InstancedMesh(geo, instMat(src), total);
      var ca = new Float32Array(total * 3);
      var m = new T.Matrix4(), k = 0;
      b.items.forEach(function (v) {
        for (var i = 0; i < v.im.count; i++) {
          v.im.getMatrixAt(i, m);
          im.setMatrixAt(k, m);
          ca[k * 3] = v.base.r; ca[k * 3 + 1] = v.base.g; ca[k * 3 + 2] = v.base.b;
          k++;
        }
      });
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor = new T.InstancedBufferAttribute(ca, 3);
      im.castShadow = src.castShadow;
      im.receiveShadow = true;
      im.frustumCulled = false;
      im.position.copy(src.position);
      im.quaternion.copy(src.quaternion);
      im.scale.copy(src.scale);
      field.add(im);
      made++;
    });
    // 原来的变体网格撤掉
    variants.forEach(function (v) { if (v.im.parent) v.im.parent.remove(v.im); });
    return made;
  }

  return { merge: merge, SHAPES: SHAPES };
})();
