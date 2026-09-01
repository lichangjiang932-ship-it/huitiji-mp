// image-mime.js: 由 buffer 前若干字节 magic bytes 推断常见图片 MIME。
//
// 背景：secCheck / aiAnalyzeWrong 早期对 imgSecCheck 硬编码 contentType='image/jpeg'，
// 上传 PNG/WebP 时即按 JPEG 喂检；微信端虽多数能容错但行为未定义、长期来看是脏数据。
// 这里只读前 12 字节，零依赖，未识别一律 fallback（默认 image/jpeg，与既有行为一致）。
//
// 用法：
//   const { inferImageMime } = require('./_shared/image-mime');
//   const mime = inferImageMime(buf);
//
// 识别规则：
//   FF D8                       → image/jpeg
//   89 50 4E 47                 → image/png
//   47 49 46 38                 → image/gif
//   52 49 46 46 .. 57 45 42 50  → image/webp（RIFF....WEBP）
// 其余（含 BMP / 未知）→ fallback

function inferImageMime(buf, fallback = 'image/jpeg') {
  if (!buf || typeof buf.length !== 'number' || buf.length < 4) return fallback;
  // JPEG: FF D8
  if (buf[0] === 0xFF && buf[1] === 0xD8) return 'image/jpeg';
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  // GIF87a / GIF89a: 'GIF8'
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  // WebP: 'RIFF' .... 'WEBP'
  if (buf.length >= 12 &&
      buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) {
    return 'image/webp';
  }
  return fallback;
}

module.exports = { inferImageMime };
