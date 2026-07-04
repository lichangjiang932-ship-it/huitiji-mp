// scripts/gen-search-tab-icon.js
// 生成「拍照搜题」tabBar 相机图标（微信 tabBar 只能用 PNG）。
// 纯 Node（zlib 手写 PNG），画一个相机轮廓 + 镜头圈，普通态灰 / 选中态绿。
// 产物：miniprogram/assets/tab/search.png、search-on.png（81×81，对齐现有 tab 图标）。
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

const SIZE = 81;

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePNG(rgba, w, h) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8-bit RGBA
  // 每行前置 filter byte 0
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// 在 RGBA 缓冲上画：以坐标判定像素属于图标（不透明上色）还是透明。
function draw(color) {
  const [R, G, B] = color;
  const buf = Buffer.alloc(SIZE * SIZE * 4); // 默认全透明 (0,0,0,0)
  const put = (x, y, a) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    const i = (y * SIZE + x) * 4;
    // 取较大 alpha（多形状叠加时不互相削弱）
    if (a > buf[i + 3]) { buf[i] = R; buf[i + 1] = G; buf[i + 2] = B; buf[i + 3] = a; }
  };
  // 抗锯齿：某点到某几何的「带状」距离 → alpha
  const S = 255;
  // 相机机身：圆角矩形描边（居中），y 稍偏下给顶部凸起留位
  const bodyL = 14, bodyR = SIZE - 14, bodyT = 26, bodyB = SIZE - 16, rad = 9, lw = 4.2;
  const cx = SIZE / 2, cy = (bodyT + bodyB) / 2 + 1;
  // 顶部凸起（取景器）梯形，居中
  const bumpL = cx - 12, bumpR = cx + 12, bumpTop = bodyT - 8;
  // 镜头圈参数
  const lensR = 12, lensLW = 4.0;

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const px = x + 0.5, py = y + 0.5;
      let a = 0;
      // —— 机身圆角矩形描边 ——
      // 到圆角矩形边框的有符号距离近似：先算「内缩矩形」的距离
      const rl = bodyL + rad, rr = bodyR - rad, rt = bodyT + rad, rb = bodyB - rad;
      let dx = Math.max(bodyL - px, px - bodyR, 0);
      let dy = Math.max(bodyT - py, py - bodyB, 0);
      // 角区用圆弧
      let distOut;
      if (px < rl && py < rt) distOut = Math.hypot(px - rl, py - rt) - rad;
      else if (px > rr && py < rt) distOut = Math.hypot(px - rr, py - rt) - rad;
      else if (px < rl && py > rb) distOut = Math.hypot(px - rl, py - rb) - rad;
      else if (px > rr && py > rb) distOut = Math.hypot(px - rr, py - rb) - rad;
      else distOut = Math.max(dx, dy) - 0; // 直边区
      // 内边界（描边宽度）
      let distIn;
      const il = bodyL + lw, ir = bodyR - lw, it = bodyT + lw, ib = bodyB - lw, irad = rad - lw;
      const ril = il + irad, rir = ir - irad, rit = it + irad, rib = ib - irad;
      if (px < ril && py < rit) distIn = Math.hypot(px - ril, py - rit) - irad;
      else if (px > rir && py < rit) distIn = Math.hypot(px - rir, py - rit) - irad;
      else if (px < ril && py > rib) distIn = Math.hypot(px - ril, py - rib) - irad;
      else if (px > rir && py > rib) distIn = Math.hypot(px - rir, py - rib) - irad;
      else distIn = Math.max(Math.max(il - px, px - ir, 0), Math.max(it - py, py - ib, 0)) - 0;
      // 描边区：distOut<=0（在外框内）且 distIn>=0（在内框外）
      const edgeOut = Math.min(1, Math.max(0, 0.5 - distOut));
      const edgeIn = Math.min(1, Math.max(0, 0.5 + distIn));
      const ring = Math.min(edgeOut, edgeIn);
      if (ring > 0) a = Math.max(a, Math.round(ring * S));

      // —— 顶部取景器凸起（小实心圆角块的上边缘，与机身相连处不画）——
      if (py < bodyT + 1 && py > bumpTop - 1 && px > bumpL && px < bumpR) {
        // 只画凸起的三条边（左/上/右），底边接机身
        const nearTop = Math.abs(py - bumpTop) < lw * 0.6;
        const nearL = Math.abs(px - bumpL) < lw * 0.6;
        const nearR = Math.abs(px - bumpR) < lw * 0.6;
        if (nearTop || nearL || nearR) a = Math.max(a, S);
      }

      // —— 镜头圆环 ——
      const dl = Math.hypot(px - cx, py - cy);
      const lensBand = lensLW / 2;
      const lr = Math.min(1, Math.max(0, lensBand + 0.5 - Math.abs(dl - lensR)));
      if (lr > 0) a = Math.max(a, Math.round(lr * S));

      if (a > 0) put(x, y, a);
    }
  }
  return buf;
}

const out = path.join(__dirname, '..', 'miniprogram', 'assets', 'tab');
fs.writeFileSync(path.join(out, 'search.png'), encodePNG(draw([0x99, 0x99, 0x99]), SIZE, SIZE));
fs.writeFileSync(path.join(out, 'search-on.png'), encodePNG(draw([0x3e, 0xc2, 0x8f]), SIZE, SIZE));
console.log('generated search.png + search-on.png (81x81)');
