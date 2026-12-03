/* 镜头的基本几何（第 7 步拆出来给自动测试用）
   —— 相机位置：目标点 + 球坐标（th 方位角、ph 俯仰、d 距离）
   —— 缩放锚点：以屏幕上某一点（捏合中心 / 屏幕中心）为基准缩放，
      缩放前后那个点下面的世界位置不变（画面不跳）
   —— island-v3.js 和自动测试脚本用的是同一份，免得测试跟实物对不上。 */
window.WorldCamMath = (function () {

  /* 相机在哪儿：目标点 + 方位角 th + 俯仰 ph + 距离 d */
  function pos(t, d, th, ph) {
    var cp = Math.cos(ph), sp = Math.sin(ph);
    return [
      t[0] + Math.sin(th) * cp * d,
      t[1] + sp * d,
      t[2] + Math.cos(th) * cp * d
    ];
  }

  /* 缩放锚点
     o = { th, x, y, z, d(旧距离), dNew(新距离), ph, fov, vw, vh, sx, sy }
     返回目标点要挪的水平位移 {dx, dz}（挪完以后，那个屏幕点还指着同一个世界位置）
     算不出来就返回 null（调用方跳过即可） */
  function anchor(o) {
    var dOld = o.d, dNew = o.dNew;
    if (!dOld || dOld === dNew) return null;
    var vw = Math.max(1, o.vw || 1), vh = Math.max(1, o.vh || 1);
    var cp = Math.cos(o.ph || 0), sp = Math.sin(o.ph || 0);
    var cx = o.x + Math.sin(o.th) * cp * dOld;
    var cy = o.y + sp * dOld;
    var cz = o.z + Math.cos(o.th) * cp * dOld;
    var fx = o.x - cx, fy = o.y - cy, fz = o.z - cz;      // 视线方向（相机 → 目标）
    var fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    var rx = Math.cos(o.th), rz = -Math.sin(o.th);       // 屏幕右方（水平）
    var ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;   // 屏幕上方 = 右 × 前
    var ndcX = (o.sx / vw) * 2 - 1;
    var ndcY = 1 - (o.sy / vh) * 2;
    var tanV = Math.tan((o.fov || 46) * Math.PI / 360);
    var tanH = tanV * (vw / vh);
    var dx = fx + rx * ndcX * tanH + ux * ndcY * tanV;
    var dy = fy + uy * ndcY * tanV;
    var dz = fz + rz * ndcX * tanH + uz * ndcY * tanV;
    var dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
    /* 射线和「过目标点、垂直于视线」的平面求交 → 世界点 W */
    var t = fl / (dx * fx + dy * fy + dz * fz);
    if (!isFinite(t) || t <= 0) return null;
    var ox = cx + dx * t - o.x, oy = cy + dy * t - o.y, oz = cz + dz * t - o.z;
    var sR = ox * rx + oz * rz;              // 右方向的屏幕偏移
    var sU = ox * ux + oy * uy + oz * uz;     // 上方向的屏幕偏移
    var k = 1 - dNew / dOld;                 // 距离变了 → 同样的世界偏移在屏幕上会变大/变小
    return { dx: k * (sR * rx + sU * ux), dz: k * (sR * rz + sU * uz) };
  }

  return { pos: pos, anchor: anchor };
})();
