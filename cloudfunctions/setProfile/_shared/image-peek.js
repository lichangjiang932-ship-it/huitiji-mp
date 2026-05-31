// image-peek.js: 不解码全图、仅读文件头探测图片宽高，用于巨图守门。
//
// 背景：jimp 的 Jimp.read 会把整图解码进内存。攻击者上传 8000×8000 PNG（解码 ~256MB）
// 可触发云函数 OOM 把进程打挂，导致 refund/配额回滚不跑。下游应在解码前先 peek，
// 单边超过 MAX_DECODE_PIXEL 即拒绝或降级，避免薅羊毛黑洞。
//
// 用法：
//   const { peekImageDimensions, MAX_DECODE_PIXEL } = require('./_shared/image-peek');
//   const dim = peekImageDimensions(buf);
//   if (dim && (dim.w > MAX_DECODE_PIXEL || dim.h > MAX_DECODE_PIXEL)) { ...拒绝/降级 }

// 单边像素超过此阈值即视为"巨图"。与 aiAnalyzeWrong 的守门阈值保持一致。
const MAX_DECODE_PIXEL = 4000;

function peekImageDimensions(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG: 8 字节签名 + IHDR(13)；宽高位于 16..23
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  // GIF: bytes 6..9 width/height (little-endian)
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  }
  // WebP (RIFF....WEBP): VP8X / VP8L / VP8 三种 chunk 解法不同
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf.length >= 30 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) {
    const chunk = buf.slice(12, 16).toString('ascii');
    if (chunk === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8L') {
      const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
      return { w: 1 + (((b1 & 0x3F) << 8) | b0), h: 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6)) };
    }
    if (chunk === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3FFF, h: buf.readUInt16LE(28) & 0x3FFF };
    return null;
  }
  // JPEG: 扫描 SOFn 标记（0xFFC0..0xFFCF 除 0xFFC4/C8/CC），紧随其后第 4-5 字节高度，6-7 宽度
  if (buf[0] === 0xFF && buf[1] === 0xD8) {
    let i = 2;
    const len = buf.length;
    while (i < len - 9) {
      if (buf[i] !== 0xFF) { i++; continue; }
      // 跳过填充 0xFF
      while (i < len && buf[i] === 0xFF) i++;
      if (i >= len) return null;
      const marker = buf[i]; i++;
      // SOI / EOI / RSTn 没有长度
      if (marker === 0xD8 || marker === 0xD9 || (marker >= 0xD0 && marker <= 0xD7)) continue;
      if (i + 1 >= len) return null;
      const segLen = buf.readUInt16BE(i);
      // SOFn（除 DHT=0xC4 / JPG=0xC8 / DAC=0xCC）
      if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
        if (i + 7 >= len) return null;
        return { h: buf.readUInt16BE(i + 3), w: buf.readUInt16BE(i + 5) };
      }
      i += segLen;
    }
    return null;
  }
  return null;
}

module.exports = { peekImageDimensions, MAX_DECODE_PIXEL };
