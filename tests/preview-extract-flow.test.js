// tests/preview-extract-flow.test.js
// 试题提取应复用错题收集主流程：裁剪后进入框选/选科目/保存/成功页。
// 唯一增强是保存后用 AI 补标题；不自动写答案解析，也不单题直跳详情页。

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SP = require(path.join(__dirname, '..', 'miniprogram', 'pages', 'preview', 'helpers', 'save-pipeline.js'));

async function testFillExtractTitlesTitleOnly() {
  const calls = [];
  const C = {
    call: async (fn, args) => {
      calls.push({ fn, args });
      if (fn === 'aiAnalyzeWrong') {
        return {
          ok: true,
          title: '二次函数最值问题',
          answer: 'A',            // 不应写入（提取≠讲题）
          explain: '不应写入',
          ocrText: '求二次函数最值【图：开口向上的抛物线，顶点(1,-2)】'  // 应写入（含图描述）
        };
      }
      if (fn === 'updateWrong') return { ok: true };
      return {};
    }
  };

  const r = await SP.fillExtractTitles(C, [
    { id: 'w1', fileID: 'cloud://fid-1', manualTitle: '' }
  ], { gradeStr: '七年级' });

  assert.deepStrictEqual(r, { successCount: 1, total: 1 });
  const ai = calls.filter(c => c.fn === 'aiAnalyzeWrong');
  const updates = calls.filter(c => c.fn === 'updateWrong');
  assert.strictEqual(ai.length, 1, 'should ask AI once per untitled saved wrong');
  assert.strictEqual(ai[0].args.userGrade, '七年级');
  assert.strictEqual(updates.length, 1, 'should update saved wrong with extracted title');
  assert.deepStrictEqual(updates[0].args.patch,
    { title: '二次函数最值问题', ocrText: '求二次函数最值【图：开口向上的抛物线，顶点(1,-2)】' },
    'extract flow 应写 title + ocrText(含图描述), 但不写 answer/explain/steps/plan');
}

async function testFillExtractTitlesSkipsManualTitlesAndFailures() {
  const calls = [];
  const C = {
    call: async (fn, args) => {
      calls.push({ fn, args });
      if (fn === 'aiAnalyzeWrong') throw new Error('mock fail');
      return {};
    }
  };

  const r = await SP.fillExtractTitles(C, [
    { id: 'manual', fileID: 'cloud://manual', manualTitle: '用户已写标题' },
    { id: 'fail', fileID: 'cloud://fail', manualTitle: '' },
    { id: 'empty', fileID: '', manualTitle: '' }
  ], { gradeStr: '高一' });

  assert.deepStrictEqual(r, { successCount: 0, total: 3 });
  // 有 fileID 的题都调 AI 提取题目原文(含图)——含手动命名的(manual)，只是不覆盖其标题；
  // 仅缺 fileID 的(empty)跳过。AI 全 throw 故都失败、零写入。
  assert.strictEqual(calls.filter(c => c.fn === 'aiAnalyzeWrong').length, 2,
    'manual+fail 都有 fileID 应调 AI 提取原文；empty 无 fileID 跳过');
  assert.strictEqual(calls.filter(c => c.fn === 'updateWrong').length, 0,
    'failed AI extraction should not write anything');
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

function testPreviewUsesSameCollectionFlow() {
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'miniprogram', 'pages', 'preview', 'preview.js'),
    'utf8'
  );
  assert.ok(/SP\.fillExtractTitles\s*\(/.test(src),
    'preview.js should call fillExtractTitles for extract flow');
  assert.ok(!/SP\.runExtractAi\s*\(/.test(src),
    'preview.js should not run full AI answer extraction in extract flow');
  assert.ok(!/\/pages\/detail\/detail\?id=/.test(src),
    'extract flow should not redirect single saved item to detail');
  assert.ok(/mode:\s*['"]select['"]/.test(src) && /openNativeCrop\(\{\s*returnMode:\s*['"]select['"]\s*\}\)/.test(src),
    'preview should enter select mode after crop for the shared collection flow');
  assert.ok(!/flow\s*===\s*['"]extract['"][\s\S]{0,160}['"]editor['"]/.test(src),
    'extract flow should not branch into editor mode');
}

(async () => {
  await testFillExtractTitlesTitleOnly();
  await testFillExtractTitlesSkipsManualTitlesAndFailures();
  await testSaveHelpersKeepManualTitleInPairs();
  testPreviewUsesSameCollectionFlow();
  console.log('preview extract flow ok');
})().catch(e => { console.error(e); process.exit(1); });
