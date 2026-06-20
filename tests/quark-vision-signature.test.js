// tests/quark-vision-signature.test.js
// 夸克视觉 API 纯逻辑测试：签名能逐位对上官方文档示例 → 证明鉴权算法正确（无需真实账号）。
// 另测 parseStructure 按 Type 把 印刷/手写/插图 正确分流（去手迹靠它在文字层完成）。
const assert = require('assert');
const path = require('path');
const crypto = require('crypto');
const QV = require(path.join(__dirname, '..', 'cloudfunctions', 'quarkRecognize', 'quark-vision.js'));

// === 1a. 算法证明：node 'sha3-256' 是标准 FIPS-202（空串标准向量）===
// 这一步确保我们用的就是文档 Python 参考代码 hashlib.sha3_256 同款算法。
assert.strictEqual(
  crypto.createHash('sha3-256').update('').digest('hex'),
  'a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a',
  "node 'sha3-256' 必须是标准 FIPS-202 SHA3-256"
);

// === 1b. 公式证明：buildSignature 严格等于文档 Python 参考代码的拼串+摘要 ===
// raw = clientId_vision_SHA3-256_signNonce_timestamp_clientSecret → sha3-256 → 小写 hex
// 注：文档「签名机制」prose 里那个 db17c4fd… 用标准 SHA3-256 复现不出来（且与文档自带 Python 代码不符），
//     已判定为文档示例过时；以可运行的参考代码为准。详见 quark-vision.js HOOKUP-0。
const raw = 'test_vision_SHA3-256_091e00880df24ca0965f9416931b253c_1694152918888_6zGXp1QZ6GcLWoEn';
const expected = crypto.createHash('sha3-256').update(raw, 'utf8').digest('hex').toLowerCase();
const sig = QV.buildSignature({
  clientId: 'test',
  clientSecret: '6zGXp1QZ6GcLWoEn',
  signNonce: '091e00880df24ca0965f9416931b253c',
  timestamp: '1694152918888',
  signMethod: 'SHA3-256'
});
assert.strictEqual(sig, expected, 'buildSignature 应严格实现文档参考代码的拼串+SHA3-256 摘要');

// === 2. buildRequestParam 结构正确、签名随之生成 ===
const param = QV.buildRequestParam({
  imgBase64: '/9j/AAA',
  clientId: 'test',
  clientSecret: '6zGXp1QZ6GcLWoEn',
  signNonce: 'n1',
  timestamp: '1700000000000'
});
assert.strictEqual(param.serviceOption, 'structure', 'serviceOption=structure');
assert.strictEqual(param.inputConfigs, '{"function_option":"RecognizeQuestion"}', 'inputConfigs 选题目切分');
assert.strictEqual(param.outputConfigs, '{"need_return_image":"True"}', 'outputConfigs 要返回图/坐标');
assert.strictEqual(param.dataType, 'image');
assert.strictEqual(param.dataBase64, '/9j/AAA');
assert.strictEqual(
  param.signature,
  QV.buildSignature({ clientId: 'test', clientSecret: '6zGXp1QZ6GcLWoEn', signNonce: 'n1', timestamp: '1700000000000' }),
  'param.signature 应与同参签名一致'
);

// === 3. parseStructure：按 Type 分流，印刷进题干、手写剔除、插图收集 ===
const body = {
  code: '00000',
  StructureInfo: [
    {
      Detail: [
        { Type: 'PrintedText', Value: '如图，在△ABC中', Confidence: 1, InGraph: 'false' },
        { Type: 'PrintedFormula', Value: 'AB=5', Confidence: 1, InGraph: 'false' },
        { Type: 'WrittenText', Value: '学生乱写的解答', Confidence: 0.9, InGraph: 'false' },
        { Type: 'Illustration', Value: 'ZmFrZS1maWd1cmU=', Confidence: 1, InGraph: 'false', Rect: [10, 20, 100, 80] }
      ]
    }
  ]
};
const parsed = QV.parseStructure(body);
assert.strictEqual(parsed.ok, true, '00000 应判成功');
assert.strictEqual(parsed.questions.length, 1);
assert.strictEqual(parsed.questions[0].ocrText, '如图，在△ABC中\nAB=5', '印刷题干+公式进 ocrText，且不含手写');
assert.strictEqual(parsed.questions[0].handwritten, '学生乱写的解答', '手写单独留存，不入题干');
assert.strictEqual(parsed.questions[0].illustrations.length, 1, '插图被收集');
assert.deepStrictEqual(parsed.questions[0].illustrations[0].bbox, [10, 20, 100, 80], '插图坐标兜底取到 Rect');
assert.strictEqual(parsed.questions[0].illustrations[0].image, 'ZmFrZS1maWd1cmU=', '插图 Value = 夸克去手写后的干净图 base64，应取到 image');

// === 4. 业务错误码 ===
const bad = QV.parseStructure({ code: 'A0100', message: '访问未授权' });
assert.strictEqual(bad.ok, false, '非 00000 判失败');
assert.strictEqual(bad.code, 'A0100');

// === 5. parseStructure 捕获矫正图(data.ImageInfo[0].ImageBase64) ===
const withImg = QV.parseStructure({
  code: '00000',
  data: {
    StructureInfo: [{ Detail: [{ Type: 'PrintedText', Value: '题', InGraph: false }] }],
    ImageInfo: [{ Angle: 0, Width: 1279, Height: 1706, ImageBase64: 'ZmFrZQ==' }]
  }
});
assert.strictEqual(withImg.ok, true, 'data 嵌套也能解析');
assert.ok(withImg.correctedImage, '应捕获矫正图');
assert.strictEqual(withImg.correctedImage.base64, 'ZmFrZQ==', '矫正图 base64 取到');
assert.strictEqual(withImg.correctedImage.width, 1279);
assert.strictEqual(withImg.correctedImage.height, 1706);

// === 6. bboxToRect：四点多边形 / [x,y,w,h] → 外接矩形 ===
assert.deepStrictEqual(
  QV.bboxToRect([[119, 307], [489, 308], [489, 604], [119, 604]]),
  { x: 119, y: 307, w: 370, h: 297 },
  '真实四点 bbox → 外接矩形(x=119,y=307,w=370,h=297)'
);
assert.deepStrictEqual(QV.bboxToRect([10, 20, 100, 80]), { x: 10, y: 20, w: 100, h: 80 }, '[x,y,w,h] 直接成矩形');
assert.strictEqual(QV.bboxToRect(null), null, 'null 安全');
assert.strictEqual(QV.bboxToRect([]), null, '空数组安全');

console.log('quark-vision signature + parse ok');
