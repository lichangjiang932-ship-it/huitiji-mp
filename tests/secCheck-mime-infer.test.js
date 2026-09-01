// tests/secCheck-mime-infer.test.js
// H5: secCheck / aiAnalyzeWrong 不再硬编码 contentType='image/jpeg'，
// 改为按 magic bytes 推断。这里直接验证共享模块 inferImageMime 的三档识别 + 兜底。
const assert = require('assert');
const { inferImageMime } = require('../cloudfunctions/common/lib/image-mime.js');

// JPEG: FF D8 FF E0 ...
const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]);
assert.strictEqual(inferImageMime(jpeg), 'image/jpeg', 'JPEG magic → image/jpeg');

// PNG: 89 50 4E 47 0D 0A 1A 0A
const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
assert.strictEqual(inferImageMime(png), 'image/png', 'PNG magic → image/png');

// WebP: 'RIFF' .... 'WEBP'
const webp = Buffer.from([
  0x52, 0x49, 0x46, 0x46, // RIFF
  0x24, 0x00, 0x00, 0x00, // chunk size
  0x57, 0x45, 0x42, 0x50, // WEBP
]);
assert.strictEqual(inferImageMime(webp), 'image/webp', 'WebP magic → image/webp');

// 未知 / GIF / BMP → 兜底 image/jpeg（与既有行为一致）
const gif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]); // GIF89a
assert.strictEqual(inferImageMime(gif), 'image/gif', 'GIF magic → image/gif');

// RIFF 头但非 WEBP（如 wav）→ 兜底
const wav = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
assert.strictEqual(inferImageMime(wav), 'image/jpeg', 'RIFF 非 WEBP → 兜底 jpeg');

// 自定义兜底参数
assert.strictEqual(inferImageMime(null, 'image/png'), 'image/png', 'null → 自定义兜底');

// 太短的 buffer → 兜底
assert.strictEqual(inferImageMime(Buffer.from([0xFF])), 'image/jpeg', '过短 buffer → 兜底');

console.log('secCheck-mime-infer ok');
