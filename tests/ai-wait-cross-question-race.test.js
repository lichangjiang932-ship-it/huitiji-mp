// 批次3-P1-11 加固：AI 讲题跨题竞态防护行为测试
// 场景：AI 解题 await 期间用户点「停止等待」→ 切上/下一题 → 旧题结果晚到。
// 防护前：旧结果 updateWrong({id: this.data.id}) 写到新题记录 + setData 污染新题页面。
// 防护后：staleRun()（runId 变化或 this.data.id 变化）拦截——不写库、不展示、不干扰新遮罩。
// 同时覆盖 _startAiWait(runId) 的轮次隔离：旧轮 stage/stop 不得驱动新一轮遮罩。
const assert = require('assert');
const path = require('path');

const MP = path.join(__dirname, '..', 'miniprogram');

// —— mock 全部 detail.js 依赖（保持真实 ai-solve.js 参与链路） ——
function mockRequire(rel, mock) {
  const abs = require.resolve(path.join(MP, rel));
  require.cache[abs] = { id: abs, filename: abs, loaded: true, exports: mock };
}
global.getApp = () => ({ globalData: {} });
let pageDef;
global.Page = def => { pageDef = def; };
global.wx = {
  showToast: () => {},
  showModal: () => {},
  showLoading: () => {},
  hideLoading: () => {},
  setClipboardData: () => {},
  setStorageSync: () => {},
  getStorageSync: () => '',
  setNavigationBarTitle: () => {},
  vibrateShort: () => {},
  previewImage: () => {},
  getFileSystemManager: () => ({ unlink: () => {} })
};

mockRequire('utils/cloud.js', {
  ready: async () => {},
  db: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ data: {} }) }) }) }),
  call: async () => ({}),
  getAll: async () => [],
  fmtDate: () => ({ iso: '', label: '' }),
  _: () => ({})
});
mockRequire('utils/err-msg.js', { friendly: () => '失败' });
mockRequire('utils/image-cache.js', { localOf: async () => '' });
mockRequire('utils/grade-state.js', {
  getGrade: () => '不限年级', shortLabel: () => '',
  currentUserGrade: () => '不限年级', whereClause: () => null, filterList: l => l
});
mockRequire('utils/log.js', { warn: () => {}, error: () => {}, info: () => {} });
mockRequire('utils/constants.js', { SUBJECTS: ['语文', '数学'], QUESTION_TYPES: [], LIST_CAP: 500 });
mockRequire('utils/knowledge-data.js', { ERROR_TYPES: [], DIFFICULTY_LEVELS: [], errorNameOf: () => '' });
mockRequire('utils/access.js', { ensureAccess: () => true });
mockRequire('utils/routes.js', { parseId: () => ({ ok: true, id: 'q1' }) });
mockRequire('utils/review-scheduler.js', {});
mockRequire('utils/mastery.js', { tierOf: () => ({ score: 0 }), tierIndexOf: () => 0, calculateMastery: () => 0 });
mockRequire('utils/format-math.js', { format: s => s, formatList: a => a });
mockRequire('utils/math-render.js', {});
mockRequire('utils/streak.js', {});
mockRequire('utils/local-wrong.js', { readAll: () => [] });
mockRequire('pages/preview/helpers/grade-text.js', {});
mockRequire('utils/book-name.js', { prettyBookName: () => '' });
mockRequire('pages/preview/helpers/print-render.js', { albumSaveErrToText: () => ({}) });
mockRequire('pages/detail/detail-helpers.js', {
  stepsToHtml: () => '', planToHtml: () => '', buildAiBlocks: () => ({ blocks: [], count: 0 })
});

require(path.join(MP, 'pages/detail/detail.js'));
assert.ok(pageDef, 'detail should register via Page()');

const tick = ms => new Promise(r => setTimeout(r, ms || 30));

function makePage() {
  const p = { ...pageDef, data: JSON.parse(JSON.stringify(pageDef.data || {})), __active: true };
  p.setData = function (patch, cb) {
    for (const k of Object.keys(patch)) {
      // 支持点路径 'item.x' / 'aiWaiting.percent'，深拷贝浅实现即可满足本测试
      const keys = k.split('.');
      let obj = this.data;
      for (let i = 0; i < keys.length - 1; i++) {
        if (typeof patch[keys.slice(0, i + 1).join('.')] !== 'undefined' && i === keys.length - 2) break;
        if (obj[keys[i]] == null) obj[keys[i]] = {};
        obj = obj[keys[i]];
      }
      obj[keys[keys.length - 1]] = patch[k];
    }
    cb && cb();
  };
  return p;
}

let calls;
function resetCalls() {
  calls = { updateWrong: [], call: [] };
  const abs = require.resolve(path.join(MP, 'utils/cloud.js'));
  require.cache[abs].exports.call = async (name, data) => {
    calls.call.push({ name, data });
    return {};
  };
}

(async () => {
  // 1) 正常路径（不切题）：结果照常展示
  resetCalls();
  const page = makePage();
  page.data.id = 'qA';
  page.data.item = { _id: 'qA', imageFileID: 'cloud://a.jpg' };
  // 真实 analyze：mock cloud.call 返回成功链路
  {
    const abs = require.resolve(path.join(MP, 'utils/cloud.js'));
    require.cache[abs].exports.call = async (name, data) => {
      calls.call.push({ name, data });
      if (data && data.op === 'visionExtract') return { ok: true, jobId: 'j1' };
      if (data && data.op === 'solveExtracted') return { ok: true, answer: '42', explain: 'e', steps: [], questionCount: 1 };
      return {};
    };
  }
  await page.aiAnalyze();
  assert.strictEqual(page.data.analyzing, false, '正常完成后 analyzing 复位');
  assert.strictEqual(page.data.aiWaiting.visible, false, '遮罩关闭');
  assert.strictEqual(page.data.item.aiAnswer, '42', '本题结果正常展示');

  // 2) 跨题竞态：解题 await 期间切到题 B（this.data.id 变化），旧结果不得写入
  resetCalls();
  const page2 = makePage();
  page2.data.id = 'qA';
  page2.data.item = { _id: 'qA', imageFileID: 'cloud://a.jpg' };
  let resolveSolve;
  {
    const abs = require.resolve(path.join(MP, 'utils/cloud.js'));
    require.cache[abs].exports.call = async (name, data) => {
      calls.call.push({ name, data });
      if (data && data.op === 'visionExtract') return { ok: true, jobId: 'j1' };
      if (data && data.op === 'solveExtracted') {
        await new Promise(r => { resolveSolve = r; }); // 挂起解题，等测试切题
        return { ok: true, answer: 'OLD-A', explain: 'e', steps: [], questionCount: 1 };
      }
      return {};
    };
  }
  const run = page2.aiAnalyze();
  await tick(); // 等 vision 完成、进入 solving
  assert.ok(page2.data.aiWaiting && page2.data.aiWaiting.visible, '解题中遮罩可见');
  // 模拟用户取消等待后切到下一道题 B
  page2.onCancelAiWait();
  page2.data.id = 'qB'; // goNext 后 this.data.id 已变
  page2.data.item = { _id: 'qB', imageFileID: 'cloud://b.jpg' };
  resolveSolve();
  await run;
  await tick();
  const upw = calls.call.filter(x => x.name === 'updateWrong');
  assert.strictEqual(upw.length, 0, '旧结果不得 updateWrong 写库（防写到新题 qB）');
  assert.notStrictEqual(page2.data.item.aiAnswer, 'OLD-A', '新题页面不得显示旧题答案');
  assert.strictEqual(page2.data.analyzing, false, '旧轮返回后 analyzing 复位，不卡死按钮');

  // 3) 轮次隔离：重新发起讲题后，旧轮 stage/stop 不得干扰新遮罩
  resetCalls();
  const page3 = makePage();
  page3.data.id = 'qA';
  page3.data.item = { _id: 'qA', imageFileID: 'cloud://a.jpg' };
  const w1 = page3._startAiWait(1); // 第一轮
  assert.ok(page3.data.aiWaiting.visible);
  w1.stage('solving', 0.5);
  assert.strictEqual(page3.data.aiWaiting.stage, 'solving');
  // 第二轮启动（用户重试等）
  const w2 = page3._startAiWait(2);
  assert.strictEqual(page3.data.aiWaiting.stage, 'vision', '新轮遮罩回到 vision 阶段');
  w1.stage('done', 1);       // 旧轮晚到的 stage
  assert.strictEqual(page3.data.aiWaiting.stage, 'vision', '旧轮 stage 不得覆盖新遮罩');
  w1.stop();                 // 旧轮晚到的 stop
  assert.ok(page3.data.aiWaiting.visible, '旧轮 stop 不得关闭新遮罩');
  w2.stop();                 // 新轮正常关闭
  assert.strictEqual(page3.data.aiWaiting.visible, false, '新轮 stop 正常关闭遮罩');

  // 4) 取消标记在阶段间隙生效：vision 后 isCancelled 为 true → analyze 返回 cancelled
  resetCalls();
  const page4 = makePage();
  page4.data.id = 'qA';
  page4.data.item = { _id: 'qA', imageFileID: 'cloud://a.jpg' };
  {
    const abs = require.resolve(path.join(MP, 'utils/cloud.js'));
    require.cache[abs].exports.call = async (name, data) => {
      calls.call.push({ name, data });
      if (data && data.op === 'visionExtract') return { ok: true, jobId: 'j1' };
      return {};
    };
  }
  page4.onCancelAiWait(); // 遮罩未开时是 no-op，先开遮罩再取消
  const w4 = page4._startAiWait(1);
  page4.onCancelAiWait(); // 置 _aiWaitCancelled = true
  const r4 = await require(path.join(MP, 'utils/ai-solve.js')).analyze(
    { call: async (n, d) => { calls.call.push({ name: n, data: d }); return { ok: true, jobId: 'j1' }; } },
    { fileID: 'x' },
    { onStage: (s, b) => w4.stage(s, b), isCancelled: () => !!page4._aiWaitCancelled }
  );
  assert.strictEqual(r4.code, 'cancelled', '取消标记应在 vision→solving 间隙生效');
  w4.stop();

  console.log('ai wait cross-question race ok');
})().catch(e => { console.error(e); process.exit(1); });
