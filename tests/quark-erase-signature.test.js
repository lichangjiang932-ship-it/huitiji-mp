// tests/quark-erase-signature.test.js
// 夸克「图像去手写」(handwriting_remover) 纯逻辑测试：签名逐位对上官方文档参考代码（无需真实账号），
// 请求参数走 serviceOption=scan / function_option=handwriting_remover、关掉 auto_crop/auto_rotate，
// 结果解析能从 ImageInfo[0].ImageBase64 取出去手写后的干净整页图。
const assert = require('assert');
const path = require('path');
const crypto = require('crypto');
const QE = require(path.join(__dirname, '..', 'cloudfunctions', 'eraseHandwriting', 'quark-erase.js'));

// === 1a. 算法证明：node 'sha3-256' 是标准 FIPS-202（空串标准向量）===
assert.strictEqual(
  crypto.createHash('sha3-256').update('').digest('hex'),
  'a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a',
  "node 'sha3-256' 必须是标准 FIPS-202 SHA3-256"
);

// === 1b. 公式证明：buildSignature 严格等于文档参考代码的拼串+摘要（与 quark-vision 同账号同算法）===
const raw = 'test_vision_SHA3-256_091e00880df24ca0965f9416931b253c_1694152918888_6zGXp1QZ6GcLWoEn';
const expected = crypto.createHash('sha3-256').update(raw, 'utf8').digest('hex').toLowerCase();
const sig = QE.buildSignature({
  clientId: 'test',
  clientSecret: '6zGXp1QZ6GcLWoEn',
  signNonce: '091e00880df24ca0965f9416931b253c',
  timestamp: '1694152918888',
  signMethod: 'SHA3-256'
});
assert.strictEqual(sig, expected, 'buildSignature 应实现文档参考代码的拼串+SHA3-256 摘要');

// === 2. buildRequestParam：去手写专用入参 ===
const param = QE.buildRequestParam({
  imgBase64: '/9j/AAA',
  clientId: 'test',
  clientSecret: '6zGXp1QZ6GcLWoEn',
  signNonce: 'n1',
  timestamp: '1700000000000'
});
assert.strictEqual(param.serviceOption, 'scan', 'serviceOption=scan');
const inCfg = JSON.parse(param.inputConfigs);
assert.strictEqual(inCfg.function_option, 'handwriting_remover', '子服务=图像去手写');
// 不传 auto_crop / auto_rotate → 用夸克默认(去手写+自动矫正+裁切)，与官方 demo 一致
assert.strictEqual(inCfg.auto_crop, undefined, '不应再强制 auto_crop（用默认对齐 demo）');
assert.strictEqual(inCfg.auto_rotate, undefined, '不应再强制 auto_rotate（用默认对齐 demo）');
assert.strictEqual(param.inputConfigs, '{"function_option":"handwriting_remover"}', 'inputConfigs 应与文档示例完全一致');
assert.strictEqual(param.outputConfigs, '{"need_return_image":"True"}', 'outputConfigs 要返回图');
assert.strictEqual(param.dataType, 'image');
assert.strictEqual(param.dataBase64, '/9j/AAA');
assert.strictEqual(
  param.signature,
  QE.buildSignature({ clientId: 'test', clientSecret: '6zGXp1QZ6GcLWoEn', signNonce: 'n1', timestamp: '1700000000000' }),
  'param.signature 应与同参签名一致'
);

// === 3. parseRemoved：从 ImageInfo[0].ImageBase64 取干净整页图 ===
const ok = QE.parseRemoved({
  ImageInfo: [{ Angle: 0, Height: 3072, Width: 1315, ImageBase64: '/9j/4AAQSkZJR' }]
});
assert.strictEqual(ok.ok, true, '顶层 ImageInfo 应解析成功');
assert.strictEqual(ok.imageBase64, '/9j/4AAQSkZJR', '取到去手写后的图片 base64');
assert.strictEqual(ok.width, 1315);
assert.strictEqual(ok.height, 3072);

// 兼容嵌套：data.ImageInfo
const nested = QE.parseRemoved({ code: '00000', data: { ImageInfo: [{ ImageBase64: 'ZmFrZQ==' }] } });
assert.strictEqual(nested.ok, true, 'data 嵌套也能解析');
assert.strictEqual(nested.imageBase64, 'ZmFrZQ==');

// === 4. 业务错误码 / 空图兜底 ===
const bad = QE.parseRemoved({ code: 'A0100', message: '访问未授权' });
assert.strictEqual(bad.ok, false, '非 00000 判失败');
assert.strictEqual(bad.code, 'A0100');

const noImg = QE.parseRemoved({ code: '00000', ImageInfo: [{ Angle: 0 }] });
assert.strictEqual(noImg.ok, false, '无 ImageBase64 判失败');
assert.strictEqual(noImg.code, 'no_image');

assert.strictEqual(QE.parseRemoved(null).ok, false, 'null 安全');

console.log('quark-erase signature + parse ok');
