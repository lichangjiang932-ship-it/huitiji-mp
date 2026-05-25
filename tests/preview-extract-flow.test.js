// tests/preview-extract-flow.test.js · audit5 Batch B
// 验证 save-pipeline.runExtractAi 行为：
//   - pairs 串行调 aiAnalyzeWrong（每次拿 fileID）
//   - 单条失败不拦其他
//   - 返回 { successCount, total }
// 以及验证 preview.js 在 flow=extract 时确实接入了 runExtractAi。

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SP = require(path.join(__dirname, '..', 'miniprogram', 'pages', 'preview', 'helpers', 'save-pipeline.js'));

// === 1) runExtractAi 串行 + 单条失败不拦 ===
async function test1() {
  const calls = [];
  const C = {
    call: async (fn, args) => {
      calls.push({ fn, args });
      if (fn === 'aiAnalyzeWrong') {
        if (args.fileID === 'cloud://fid-2') throw new Error('mock fail');
        return { ok: true, title: '题' + args.fileID, answer: 'A', explain: 'e', ocrText: 't', knowledge: ['k'] };
      }
      if (fn === 'updateWrong') return { ok: true };
      return {};
    }
  };
  const pairs = [
    { id: 'w1', fileID: 'cloud://fid-1' },
    { id: 'w2', fileID: 'cloud://fid-2' },
    { id: 'w3', fileID: 'cloud://fid-3' }
  ];
  const r = await SP.runExtractAi(C, pairs, { gradeStr: '七年级' });
  assert.strictEqual(r.total, 3, 'total = pairs.length');
  assert.strictEqual(r.successCount, 2, '只 fid-1/fid-3 成功（含写库）');
  // 3 次 aiAnalyzeWrong + 2 次 updateWrong（失败的不写库）
  const aiCalls = calls.filter(c => c.fn === 'aiAnalyzeWrong');
  const upCalls = calls.filter(c => c.fn === 'updateWrong');
  assert.strictEqual(aiCalls.length, 3, '串行调 3 次 AI');
  assert.strictEqual(upCalls.length, 2, '成功的 2 条写库');
  assert.strictEqual(aiCalls[0].args.fileID, 'cloud://fid-1');
  assert.strictEqual(aiCalls[0].args.userGrade, '七年级');
  // 写库包含 ocrText/aiAnswer 等关键字段
  assert.ok(upCalls[0].args.patch.ocrText, 'patch 含 ocrText');
  assert.ok(upCalls[0].args.patch.aiAnswer, 'patch 含 aiAnswer');
}

// === 2) runExtractAi 防御性：空 / 缺 fileID ===
async function test2() {
  const C = { call: async () => { throw new Error('不该调'); } };
  const r1 = await SP.runExtractAi(C, [], { gradeStr: '' });
  assert.deepStrictEqual(r1, { successCount: 0, total: 0 });

  let callCount = 0;
  const C2 = { call: async (fn) => { if (fn === 'aiAnalyzeWrong') callCount++; return { ok: true, answer: 'A' }; } };
  const r2 = await SP.runExtractAi(C2, [
    { id: 'w1', fileID: '' },
    { id: 'w2', fileID: 'cloud://ok' }
  ], { gradeStr: '高一' });
  assert.strictEqual(callCount, 1, '空 fileID 跳过 AI');
  assert.strictEqual(r2.successCount, 1);
  assert.strictEqual(r2.total, 2);
}

// === 3) saveMultiPages / saveSingleRects 返回 pairs ===
async function test3() {
  const C = {
    uploadImage: async (p) => 'cloud://fid-' + p,
    call: async (fn, args) => {
      if (fn === 'addWrong') return { id: 'wid-' + args.imageFileID };
      return {};
    }
  };
  const ctx = {
    bookId: '', subject: '数学', gradeStr: '七年级',
    gradeMeta: { grade: '七年级', gradeBase: '初中', term: '' },
    sharedLabel: ''
  };
  const m = await SP.saveMultiPages(C, ['a', 'b'], ctx);
  assert.ok(Array.isArray(m.pairs), 'multi 返回 pairs');
  assert.strictEqual(m.pairs.length, 2);
  assert.strictEqual(m.pairs[0].id, 'wid-cloud://fid-a');
  assert.strictEqual(m.pairs[0].fileID, 'cloud://fid-a');
  assert.strictEqual(m.ids.length, 2, 'ids 与 pairs 同步');

  const s = await SP.saveSingleRects(C, 'imgpath', [
    { x: 0, y: 0, w: 100, h: 100, label: 'r1' },
    { x: 0, y: 0, w: 100, h: 100, label: 'r2' }
  ], ctx);
  assert.ok(Array.isArray(s.pairs));
  assert.strictEqual(s.pairs.length, 2);
  assert.strictEqual(s.pairs[0].fileID, s.pairs[1].fileID);
  assert.strictEqual(s.firstFileID, s.pairs[0].fileID);
}

// === 4) preview.js 必须在 isExtract 时调 runExtractAi ===
function test4() {
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'miniprogram', 'pages', 'preview', 'preview.js'),
    'utf8'
  );
  assert.ok(/SP\.runExtractAi\s*\(/.test(src),
    'preview.js should call SP.runExtractAi');
  assert.ok(/flow\s*===\s*['"]extract['"]/.test(src),
    'preview.js should gate by flow==="extract"');
  assert.ok(/redirectTo[\s\S]{0,80}\/pages\/detail\/detail/.test(src),
    'preview.js extract single should redirect to detail');
}

(async () => {
  await test1();
  await test2();
  await test3();
  test4();
  console.log('preview extract flow ok');
})().catch(e => { console.error(e); process.exit(1); });
