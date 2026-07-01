// tests/generate-paper-crop.test.js
// 组卷「去笔记、像真题」改造：
//   第一档 —— 贴图按用户框选 rect 裁剪（归一化→像素换算 + 3% 外扩 + clamp，全程不越界、fail-open 回退整图）
//   第二档 —— 纯文字题 vs 带图题分流（偏保守，拿不准一律保图）
const assert = require('assert');
const Module = require('module');

// 与其他云函数测试一致：mock wx-server-sdk，让 generatePaper/index.js 可被直接 require
const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic',
      init: () => {},
      database: () => ({ command: { in: () => ({}), lt: () => ({}), inc: () => ({}) }, serverDate: () => new Date() }),
      getWXContext: () => ({ OPENID: 'test' }),
      uploadFile: async () => ({ fileID: 'cloud://x' }),
      getTempFileURL: async () => ({ fileList: [] }),
      deleteFile: async () => ({})
    };
  }
  return orig.apply(this, arguments);
};

const path = require('path');
const gp = require(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'));

Module.prototype.require = orig;

// ============ 1) isUsableRect：rect 合法性 ============
const U = gp._isUsableRect;
assert.strictEqual(U(null), false, 'null → 不可用');
assert.strictEqual(U(undefined), false, 'undefined → 不可用');
assert.strictEqual(U({}), false, '缺 nx/ny/nw/nh → 不可用');
assert.strictEqual(U([0, 0, 1, 1]), false, '数组 → 不可用');
assert.strictEqual(U({ nx: 0.1, ny: 0.1, nw: 0.5, nh: 0.5 }), true, '合法 rect → 可用');
assert.strictEqual(U({ nx: 0, ny: 0, nw: 1, nh: 1 }), true, '满图 rect → 可用');
assert.strictEqual(U({ nx: 0.1, ny: 0.1, nw: 0, nh: 0.5 }), false, 'nw<=0 → 不可用');
assert.strictEqual(U({ nx: 0.1, ny: 0.1, nw: 0.5, nh: 0 }), false, 'nh<=0 → 不可用');
assert.strictEqual(U({ nx: -0.1, ny: 0.1, nw: 0.5, nh: 0.5 }), false, 'nx<0 → 不可用');
assert.strictEqual(U({ nx: 0.1, ny: 1.2, nw: 0.5, nh: 0.5 }), false, 'ny>1 → 不可用');
assert.strictEqual(U({ nx: 0.1, ny: 0.1, nw: 2, nh: 0.5 }), false, 'nw>1 离谱 → 不可用');
assert.strictEqual(U({ nx: NaN, ny: 0.1, nw: 0.5, nh: 0.5 }), false, 'NaN → 不可用');
assert.strictEqual(U({ nx: '0.1', ny: 0.1, nw: 0.5, nh: 0.5 }), false, '字符串(非有限数) → 不可用');

// ============ 2) cropRectToPixels：归一化 → 像素换算（含 3% 外扩 + clamp） ============
const P = gp._cropRectToPixels;

// 2a) 精确换算（pad=0，全用 2 的幂分数，二进制浮点可精确表示，结果零误差）：
// rect=(0.5,0.25,0.25,0.5) on 1000×1000 → x=500 y=250 w=250 h=500
assert.deepStrictEqual(
  P(1000, 1000, { nx: 0.5, ny: 0.25, nw: 0.25, nh: 0.5 }, 0),
  { x: 500, y: 250, w: 250, h: 500 },
  '精确换算：归一化 rect → 像素坐标/宽高'
);

// 2b) 3% 外扩：与 pad=0 基线相比，框应向四周各扩 ≈3%·边长（取居中 rect 避免触发 clamp）。
// 用 ±2px 容差吸收 floor/ceil 处的浮点取整抖动。
const rectMid = { nx: 0.3, ny: 0.3, nw: 0.3, nh: 0.3 };
const boxNo = P(1000, 1000, rectMid, 0);
const boxPad = P(1000, 1000, rectMid, 0.03);
assert.ok(boxPad.x <= boxNo.x, '外扩后左边界应向左（或持平）');
assert.ok(boxPad.y <= boxNo.y, '外扩后上边界应向上（或持平）');
assert.ok(boxPad.x + boxPad.w >= boxNo.x + boxNo.w, '外扩后右边界应向右');
assert.ok(boxPad.y + boxPad.h >= boxNo.y + boxNo.h, '外扩后下边界应向下');
assert.ok(Math.abs((boxNo.x - boxPad.x) - 30) <= 2, '左侧外扩量 ≈ 3%·1000 = 30px');
assert.ok(Math.abs((boxNo.y - boxPad.y) - 30) <= 2, '上侧外扩量 ≈ 30px');

// 2c) clamp 右/下边界：rect 贴右下角 + 外扩会超出 [0,1]，裁剪框必须夹在图内、不越界。
const br = P(100, 100, { nx: 0.9, ny: 0.95, nw: 0.2, nh: 0.2 });
assert.ok(br.x >= 0 && br.y >= 0, '坐标不得为负');
assert.ok(br.x + br.w <= 100 && br.y + br.h <= 100, '裁剪框不得超出右/下边界');
assert.ok(br.w >= 1 && br.h >= 1, '宽高至少 1 像素');

// 2d) clamp 左/上边界：rect 贴左上角（nx=ny=0），外扩为负应夹到 0，起点精确为 0。
const tl = P(1000, 1000, { nx: 0, ny: 0, nw: 0.3, nh: 0.3 });
assert.strictEqual(tl.x, 0, '左上角外扩为负 → x 夹到 0');
assert.strictEqual(tl.y, 0, '左上角外扩为负 → y 夹到 0');
assert.ok(tl.x + tl.w <= 1000 && tl.y + tl.h <= 1000, '不越界');

// 2e) 极小 rect：w/h 至少 1 像素，不得为 0 导致 jimp crop 抛错。
const tiny = P(10, 10, { nx: 0.5, ny: 0.5, nw: 0.001, nh: 0.001 }, 0);
assert.ok(tiny.w >= 1 && tiny.h >= 1, '极小 rect 宽高至少 1 像素');
assert.ok(tiny.x + tiny.w <= 10 && tiny.y + tiny.h <= 10, '极小 rect 不越界');

// 2f) 满图 rect：起点 0、整框不越界。
const full = P(640, 480, { nx: 0, ny: 0, nw: 1, nh: 1 });
assert.ok(full.x === 0 && full.y === 0, '满图 rect 起点为 0');
assert.ok(full.x + full.w <= 640 && full.y + full.h <= 480, '满图 rect 不越界');

// ============ 3) cropBufferByRect：fail-open 回退整图，绝不抛错 ============
// 注：单测环境未安装 jimp（仅云端部署装），require('jimp') 会抛 → 应 fail-open 回退原 buffer。
// 1px PNG（即便 jimp 在场，W=H=1 也会因「图太小」回退），双保险下结果稳定为 cropped:false。
const onePxPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64'
);

(async () => {
  // 合法 rect + 真图 buffer：jimp 缺失 → fail-open，返回原 buffer，cropped:false，不抛错
  const r1 = await gp._cropBufferByRect(onePxPng, { nx: 0.1, ny: 0.1, nw: 0.5, nh: 0.5 });
  assert.strictEqual(r1.cropped, false, 'jimp 缺失/图太小 → 不裁剪');
  assert.ok(Buffer.isBuffer(r1.buffer), '回退应仍是 Buffer');

  // rect 为 null → 直接回退整图（buffer 原样返回）
  const r2 = await gp._cropBufferByRect(onePxPng, null);
  assert.strictEqual(r2.cropped, false, 'null rect → 回退整图');
  assert.strictEqual(r2.buffer, onePxPng, 'null rect 应原样返回同一 buffer');

  // rect 缺字段 → 回退整图
  const r3 = await gp._cropBufferByRect(onePxPng, { nx: 0.1 });
  assert.strictEqual(r3.cropped, false, '缺字段 rect → 回退整图');

  // rect 数值越界（nw>1）→ 回退整图
  const r4 = await gp._cropBufferByRect(onePxPng, { nx: 0.1, ny: 0.1, nw: 5, nh: 0.5 });
  assert.strictEqual(r4.cropped, false, '越界 rect → 回退整图');

  // 入参非 Buffer → 回退，不抛错
  const r5 = await gp._cropBufferByRect(null, { nx: 0.1, ny: 0.1, nw: 0.5, nh: 0.5 });
  assert.strictEqual(r5.cropped, false, '非 Buffer 入参 → 回退');

  // ============ 4) isTextOnlyQuestion：纯文字 vs 带图分流（偏保守） ============
  const T = gp._isTextOnlyQuestion;

  // 纯文字题：实质 ocrText（≥10 字）、非图形依赖题型、无引用图线索 → 不贴图
  assert.strictEqual(
    T({ ocrText: '下列词语中加点字读音完全正确的一项是', questionType: '单选' }),
    true, '长文字单选、无图线索 → 纯文字'
  );
  assert.strictEqual(
    T({ ocrText: '请用关联词把下面两句话合并成一句话写在横线上', questionType: '填空' }),
    true, '长文字填空、无图线索 → 纯文字'
  );

  // 带图题/拿不准 → 保留图（返回 false）
  assert.strictEqual(T({ ocrText: '太短', questionType: '单选' }), false, 'ocrText 太短 → 保图');
  assert.strictEqual(T({ ocrText: '', questionType: '单选' }), false, 'ocrText 空 → 保图');
  assert.strictEqual(T({ questionType: '单选' }), false, '无 ocrText → 保图');
  assert.strictEqual(T(null), false, 'null → 保图');
  assert.strictEqual(
    T({ ocrText: '如图所示，在平面直角坐标系中点A的坐标是', questionType: '单选' }),
    false, '题干含「如图/坐标系」→ 保图（关键：防丢图形）'
  );
  assert.strictEqual(
    T({ ocrText: '观察右图三角形ABC，求它的面积是多少平方厘米', questionType: '填空' }),
    false, '题干含「右图/三角形」→ 保图'
  );
  assert.strictEqual(
    T({ ocrText: '小明买了若干苹果和香蕉一共花了多少钱请列式计算', questionType: '计算' }),
    false, '计算题（强依赖图形类）→ 一律保图'
  );
  assert.strictEqual(
    T({ ocrText: '某工程队修一条公路第一天修了全长的几分之几', questionType: '应用' }),
    false, '应用题 → 一律保图'
  );
  assert.strictEqual(
    T({ ocrText: '已知函数解答下列各小题并写出完整推理过程步骤', questionType: '解答' }),
    false, '解答题 → 一律保图'
  );

  // ============ 5) pickFigureSource：图形源选择（夸克切图 > 原图+figureRect > 无） ============
  const PF = gp._pickFigureSource;
  const OPENID = 'oUSER123';
  // 属主路径：含一段精确等于 openid（与 path-guard.isOwnedPath 同口径）
  const ownFig = `cloud://e.x/quark-figure/${OPENID}/123.jpg`;
  const ownImg = `cloud://e.x/wrong/${OPENID}/abc.jpg`;
  const otherImg = `cloud://e.x/wrong/oOTHER999/abc.jpg`;
  const goodRect = { nx: 0.2, ny: 0.3, nw: 0.4, nh: 0.25 };

  // 5a) figureFileID 属主 → 优先用它，crop=null（夸克已切好，只裁白边）
  {
    const r = PF({ figureFileID: ownFig, imageFileID: ownImg, figureRect: goodRect }, OPENID);
    assert.ok(r && r.fileID === ownFig && r.crop === null, '夸克切图优先，crop=null');
  }
  // 5b) 无 figureFileID，但 imageFileID 属主 + figureRect 可用 → 裁原图
  {
    const r = PF({ imageFileID: ownImg, figureRect: goodRect }, OPENID);
    assert.ok(r && r.fileID === ownImg, '退原图');
    assert.deepStrictEqual(r.crop, goodRect, 'crop=figureRect');
  }
  // 5c) 有原图但 figureRect 非法 → null（无图形可裁，组卷只印文字）
  assert.strictEqual(
    PF({ imageFileID: ownImg, figureRect: { nx: 0.1 } }, OPENID), null,
    'figureRect 缺字段 → 无图形源'
  );
  assert.strictEqual(
    PF({ imageFileID: ownImg }, OPENID), null,
    '无 figureRect → 无图形源（纯文字题靠文字组卷）'
  );
  // 5d) figureRect 可用但图非本人 → null（越权图不裁）
  assert.strictEqual(
    PF({ imageFileID: otherImg, figureRect: goodRect }, OPENID), null,
    '非属主原图 → 不裁'
  );
  // 5e) figureFileID 非属主、原图属主+rect 可用 → 退原图（不被越权 figureFileID 卡住）
  {
    const r = PF({ figureFileID: otherImg, imageFileID: ownImg, figureRect: goodRect }, OPENID);
    assert.ok(r && r.fileID === ownImg, '越权 figureFileID 跳过 → 退原图裁剪');
  }
  // 5f) 啥都没有 → null
  assert.strictEqual(PF({}, OPENID), null, '无任何图源 → null');

  console.log('generate paper crop & text-only split ok');
})().catch(e => { console.error(e); process.exit(1); });
