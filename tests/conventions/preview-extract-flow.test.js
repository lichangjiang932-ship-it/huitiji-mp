// tests/preview-extract-flow.test.js
// 试题提取两条通道（dispatcher fillExtractTitles 按 EXTRACT_CHANNEL 选，当前默认 quark）：
//   fillExtractViaQuark：夸克图像去手写，干净整页图作组卷图(erasedFileID)，不调 AI、不写 ocrText/讲题。
//   fillExtractViaAI：百度去手迹 → DeepSeek，写 标题+题目原文(含【图：…】)+完整讲题。
// 复用错题收集主流程：裁剪→框选→选科目→保存→成功页；仍不单题直跳详情页。

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SP = require(path.join(__dirname, '../..', 'miniprogram', 'pages', 'preview', 'helpers', 'save-pipeline.js'));

async function testFillExtractTitlesWritesAiTeaching() {
  const calls = [];
  const C = {
    call: async (fn, args) => {
      calls.push({ fn, args });
      // 去手迹成功 → 干净图(erasedFileID)应被喂给 AI，而非原图
      if (fn === 'eraseHandwriting') return { ok: true, erasedFileID: 'cloud://erased-1' };
      if (fn === 'aiAnalyzeWrong') {
        if (args.op === 'visionExtract') return { ok: true, jobId: 'job-1' };
        return {
          ok: true,
          title: '二次函数最值问题',
          answer: 'x=1 时取最小值 -2',
          explain: '配方法求顶点',
          steps: ['配方', '读顶点'],
          plan: ['复习二次函数', '限时练 5 道'],
          questionCount: 1,
          questionType: '解答',
          knowledge: ['二次函数', '最值'],
          ocrText: '求二次函数最值【图：开口向上的抛物线，顶点(1,-2)】'
        };
      }
      if (fn === 'updateWrong') return { ok: true };
      return {};
    }
  };

  const r = await SP.fillExtractViaAI(C, [
    { id: 'w1', fileID: 'cloud://fid-1', manualTitle: '' }
  ], { gradeStr: '七年级' });

  assert.deepStrictEqual(r, { successCount: 1, total: 1 });
  const ai = calls.filter(c => c.fn === 'aiAnalyzeWrong');
  const updates = calls.filter(c => c.fn === 'updateWrong');
  assert.strictEqual(ai.length, 2, 'should use one vision call and one solve call per saved wrong');
  assert.strictEqual(ai[0].args.userGrade, '七年级');
  // 去手迹 → AI：喂给 aiAnalyzeWrong 的应是去手迹后的干净图（保留几何图形）
  assert.strictEqual(ai[0].args.fileID, 'cloud://erased-1',
    '应把去手迹后的 erasedFileID 喂给 aiAnalyzeWrong，而非原图');
  assert.strictEqual(ai[1].args.jobId, 'job-1');
  assert.strictEqual(updates.length, 1, 'should update saved wrong with extracted content');
  // 试题提取 = 去手迹 + AI识别讲题：标题 + 题目原文(含图) + 完整讲题字段都要写库
  assert.deepStrictEqual(updates[0].args.patch, {
    title: '二次函数最值问题',
    ocrText: '求二次函数最值【图：开口向上的抛物线，顶点(1,-2)】',
    aiAnswer: 'x=1 时取最小值 -2',
    aiExplain: '配方法求顶点',
    aiHint: '配方法求顶点',
    aiSteps: ['配方', '读顶点'],
    aiPlan: ['复习二次函数', '限时练 5 道'],
    aiQuestionCount: 1,
    knowledge: ['二次函数', '最值'],
    tags: ['二次函数', '最值'],
    knowledgePoints: ['二次函数', '最值'],
    questionType: '解答'
  }, 'extract flow 应写 标题 + 题目原文(含图) + 完整 AI 讲题');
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

  const r = await SP.fillExtractViaAI(C, [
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

// 夸克通道：图像去手写一调到位，干净整页图作组卷图(erasedFileID)；不调结构化识别/AI，不写 ocrText/讲题。
async function testFillExtractViaQuark() {
  const calls = [];
  const C = {
    call: async (fn, args) => {
      calls.push({ fn, args });
      if (fn === 'eraseHandwriting') return { ok: true, erasedFileID: 'cloud://erased-1' };
      if (fn === 'updateWrong') return { ok: true };
      return {};
    }
  };
  const r = await SP.fillExtractViaQuark(C, [
    { id: 'w1', fileID: 'cloud://fid-1', manualTitle: '' }
  ], { gradeStr: '七年级' });

  assert.deepStrictEqual(r, { successCount: 1, total: 1 });
  assert.strictEqual(calls.filter(c => c.fn === 'eraseHandwriting').length, 1, '应调一次图像去手写');
  assert.strictEqual(calls.filter(c => c.fn === 'quarkRecognize').length, 0, '不再调夸克结构化识别');
  assert.strictEqual(calls.filter(c => c.fn === 'aiAnalyzeWrong').length, 0, '夸克通道不调 AI');
  const updates = calls.filter(c => c.fn === 'updateWrong');
  assert.strictEqual(updates.length, 1);
  assert.deepStrictEqual(updates[0].args.patch, { erasedFileID: 'cloud://erased-1' },
    '夸克通道只把干净整页图存为 erasedFileID（组卷图），不写 ocrText/讲题');

  // 单图多 rect：去手写按 fileID 去重只调一次，两道题各自 updateWrong 写同一张干净图
  const calls2 = [];
  const C2 = {
    call: async (fn, args) => {
      calls2.push({ fn, args });
      if (fn === 'eraseHandwriting') return { ok: true, erasedFileID: 'cloud://erased-x' };
      if (fn === 'updateWrong') return { ok: true };
      return {};
    }
  };
  const r2 = await SP.fillExtractViaQuark(C2, [
    { id: 'a', fileID: 'cloud://same', manualTitle: '' },
    { id: 'b', fileID: 'cloud://same', manualTitle: '' }
  ], {});
  assert.deepStrictEqual(r2, { successCount: 2, total: 2 });
  assert.strictEqual(calls2.filter(c => c.fn === 'eraseHandwriting').length, 1, '同图多题去手写只调一次');
  assert.strictEqual(calls2.filter(c => c.fn === 'updateWrong').length, 2, '两道题各写一次 erasedFileID');
}

// dispatcher 当前默认通道必须是 quark（图像去手写）
async function testDispatcherDefaultsToQuark() {
  const calls = [];
  const C = {
    call: async (fn) => {
      calls.push(fn);
      if (fn === 'eraseHandwriting') return { ok: true, erasedFileID: 'cloud://e' };
      if (fn === 'updateWrong') return { ok: true };
      return {};
    }
  };
  await SP.fillExtractTitles(C, [{ id: 'w1', fileID: 'cloud://f', manualTitle: '' }], {});
  assert.ok(calls.includes('eraseHandwriting'), 'dispatcher 默认应走夸克图像去手写');
  assert.ok(!calls.includes('quarkRecognize') && !calls.includes('aiAnalyzeWrong'),
    'dispatcher 默认不应走结构化识别/AI');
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
}

(async () => {
  await testFillExtractViaQuark();
  await testDispatcherDefaultsToQuark();
  await testFillExtractTitlesWritesAiTeaching();
  await testFillExtractTitlesSkipsManualTitlesAndFailures();
  await testSaveHelpersKeepManualTitleInPairs();
  await testSaveCroppedRects();
  testPreviewUsesSameCollectionFlow();
  console.log('preview extract flow ok');
})().catch(e => { console.error(e); process.exit(1); });
