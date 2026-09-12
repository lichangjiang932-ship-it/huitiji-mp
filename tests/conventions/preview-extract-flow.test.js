// tests/preview-extract-flow.test.js
// 错题收集主流程回归：裁剪 → 框选 → 选科目 → 保存 → 成功页（不单题直跳详情页）。
//
// 2026-09：原先本文件还覆盖「试题提取」两条通道（fillExtractViaQuark 夸克图像去手写 /
// fillExtractViaAI 百度去手迹→DeepSeek 讲题，dispatcher fillExtractTitles 按 EXTRACT_CHANNEL 选）。
// 那套通道**零调用方**——preview.js 自 2026-06 起只拍照 + 保存图片，去手写改为用户在详情页手动点。
// 代码已作为死代码删除，对应测试一并移除；这里保留一条「不得复活」的守卫。

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SP = require(path.join(__dirname, '../..', 'miniprogram', 'pages', 'preview', 'helpers', 'save-pipeline.js'));

function testDeadExtractChannelStaysRemoved() {
  const src = fs.readFileSync(
    path.join(__dirname, '../..', 'miniprogram', 'pages', 'preview', 'helpers', 'save-pipeline.js'),
    'utf8'
  );
  assert.ok(!/fillExtract/.test(src) && !/EXTRACT_CHANNEL/.test(src),
    '已删除的试题提取通道不应复活（要恢复该能力请重写，不要恢复旧码）');
  assert.strictEqual(SP.fillExtractTitles, undefined);
  assert.strictEqual(SP.fillExtractViaAI, undefined);
  assert.strictEqual(SP.fillExtractViaQuark, undefined);
}

async function testSaveHelpersKeepManualTitleInPairs() {
  const C = {
    uploadImage: async (p) => 'cloud://fid-' + p,
    call: async (fn, args) => {
      if (fn === 'addWrong') return { id: 'wid-' + args.title };
      return {};
    }
  };
  const ctx = {
    bookId: '',
    subject: '数学',
    gradeStr: '七年级',
    gradeMeta: { grade: '七年级', gradeBase: '初中', term: '' },
    sharedLabel: ''
  };

  const s = await SP.saveSingleRects(C, 'imgpath', [
    { x: 0, y: 0, w: 100, h: 100, label: '手写标题' },
    { x: 0, y: 0, w: 100, h: 100, label: '' }
  ], ctx);
  assert.strictEqual(s.pairs[0].manualTitle, '手写标题');
  assert.strictEqual(s.pairs[1].manualTitle, '');

  const m = await SP.saveMultiPages(C, ['a', 'b'], { ...ctx, sharedLabel: '跨页题' });
  assert.ok(m.pairs[0].manualTitle, 'multi-page pair should expose the title already saved');
}

// 框选=真裁剪：每个裁好的框各上传一张图、各存一道错题，整张即该题(不再传裁剪框)。
async function testSaveCroppedRects() {
  const calls = [];
  const C = {
    uploadImage: async (p) => 'cloud://crop-' + p,
    call: async (fn, args) => {
      calls.push({ fn, args });
      if (fn === 'addWrong') return { id: 'w-' + args.imageFileID };
      return {};
    }
  };
  const ctx = { bookId: '', subject: '数学', gradeStr: '七年级', gradeMeta: { grade: '七年级', gradeBase: '初中', term: '' } };
  const r = await SP.saveCroppedRects(C, [
    { tempFilePath: 't1', label: '题314' },
    { tempFilePath: 't2', label: '' }
  ], ctx);
  assert.strictEqual(r.ids.length, 2, '两个框各存一道错题');
  const adds = calls.filter(c => c.fn === 'addWrong');
  assert.strictEqual(adds.length, 2);
  assert.strictEqual(adds[0].args.imageFileID, 'cloud://crop-t1', '每道题用自己裁好的图');
  assert.strictEqual(adds[0].args.title, '题314');
  assert.strictEqual(adds[0].args.source, '框选');
  assert.deepStrictEqual(adds[0].args.rect, { x: 0, y: 0, w: 0, h: 0 }, '已裁好，整张即该题，不再传裁剪框');
  assert.strictEqual(r.pairs[0].fileID, 'cloud://crop-t1');
  // 2026-09：新增部分失败上报——全成功时 expected 与 ids 等长、failures 为空
  assert.strictEqual(r.expected, 2, 'expected 应等于实际参与保存的框数');
  assert.deepStrictEqual(r.failures, [], '全部成功时不应有 failures');
}

// 2026-09 新增：addWrong 业务失败必须被记录（此前静默跳过 → 「框 5 道入库 3 道」还提示成功）
async function testPartialFailureIsReported() {
  let n = 0;
  const C = {
    uploadImage: async (p) => 'cloud://crop-' + p,
    call: async (fn, args) => {
      if (fn !== 'addWrong') return {};
      n++;
      // 第 2 道失败：模拟云端限流
      if (n === 2) return { ok: false, code: 'rate_limited', msg: '操作过于频繁' };
      return { id: 'w-' + args.imageFileID };
    }
  };
  const ctx = { bookId: '', subject: '数学', gradeStr: '七年级', gradeMeta: { grade: '七年级', gradeBase: '初中', term: '' } };
  const r = await SP.saveCroppedRects(C, [
    { tempFilePath: 't1', label: 'a' },
    { tempFilePath: 't2', label: 'b' },
    { tempFilePath: 't3', label: 'c' }
  ], ctx);
  assert.strictEqual(r.expected, 3);
  assert.strictEqual(r.ids.length, 2, '两道成功');
  assert.strictEqual(r.failures.length, 1, '失败必须被记录，不能静默吞掉');
  assert.strictEqual(r.failures[0].code, 'rate_limited', '透传云端 code 供上层翻译文案');
}

// 抛异常的入库也必须被记录（弱网 / 云函数未部署）
async function testThrownAddWrongIsReported() {
  const C = {
    uploadImage: async (p) => 'cloud://crop-' + p,
    call: async (fn) => {
      if (fn !== 'addWrong') return {};
      const e = new Error('network down');
      e.code = 'network';
      throw e;
    }
  };
  const ctx = { bookId: '', subject: '数学', gradeStr: '七年级', gradeMeta: { grade: '七年级', gradeBase: '初中', term: '' } };
  const r = await SP.saveCroppedRects(C, [{ tempFilePath: 't1', label: 'a' }], ctx);
  assert.strictEqual(r.ids.length, 0);
  assert.strictEqual(r.expected, 1);
  assert.strictEqual(r.failures.length, 1);
  assert.strictEqual(r.failures[0].code, 'network');
}

function testPreviewUsesSameCollectionFlow() {
  const src = fs.readFileSync(
    path.join(__dirname, '../..', 'miniprogram', 'pages', 'preview', 'preview.js'),
    'utf8'
  );
  assert.ok(!/SP\.fillExtractTitles\s*\(/.test(src),
    '试题提取改为只拍照+保存图片：preview.js 不再自动调 fillExtractTitles（去手写改为详情页手动）');
  assert.ok(!/SP\.runExtractAi\s*\(/.test(src),
    'preview.js should not run full AI answer extraction in extract flow');
  assert.ok(!/\/pages\/detail\/detail\?id=/.test(src),
    'extract flow should not redirect single saved item to detail');
  assert.ok(/mode:\s*['"]select['"]/.test(src) && /openNativeCrop\(\{\s*returnMode:\s*['"]select['"]\s*\}\)/.test(src),
    'preview should enter select mode after crop for the shared collection flow');
  assert.ok(!/flow\s*===\s*['"]extract['"][\s\S]{0,160}['"]editor['"]/.test(src),
    'extract flow should not branch into editor mode');
  // 2026-09：部分失败必须显式告知，且仅当全部成功才清多页草稿
  assert.ok(/saveResult\.expected/.test(src) && /lost\s*>\s*0/.test(src),
    'preview 必须按 saveResult.expected 判定部分失败');
  assert.ok(/if\s*\(this\.data\.isMulti\s*&&\s*lost\s*===\s*0\)\s*this\._clearMultiDraft\(\)/.test(src),
    '仅当全部保存成功才清草稿');
}

(async () => {
  testDeadExtractChannelStaysRemoved();
  await testSaveHelpersKeepManualTitleInPairs();
  await testSaveCroppedRects();
  await testPartialFailureIsReported();
  await testThrownAddWrongIsReported();
  testPreviewUsesSameCollectionFlow();
  console.log('preview extract flow ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
