// 批次3-P1-11 补齐：paper-analysis AI 批改等待条行为测试
// 场景：analyze() 从「静态 showLoading」升级为「页面内分阶段等待条」——
//   1) 云调用期间 aiWaiting.visible=true 且文案随阶段推进（vision → solving）
//   2) 成功/失败路径等待条都必须关闭
//   3) 进度定时器在 stop 后清空（无泄漏 setData）
//   4) onUnload 兜底关等待条 + 清定时器
const assert = require('assert');
const path = require('path');

const MP = path.join(__dirname, '..', 'miniprogram');

// —— mock 全部 paper-analysis.js 依赖 ——
function mockRequire(rel, mock) {
  const abs = require.resolve(path.join(MP, rel));
  require.cache[abs] = { id: abs, filename: abs, loaded: true, exports: mock };
}
global.getApp = () => ({ globalData: {} });
let pageDef;
global.Page = def => { pageDef = def; };

let loadingVisible = 0, hideLoadingCount = 0;
global.wx = {
  showToast: () => {},
  showModal: (o) => { o && o.success && o.success({ confirm: true }); },
  showLoading: () => { loadingVisible++; },
  hideLoading: () => { hideLoadingCount++; },
  getStorageSync: () => '',
  setStorageSync: () => {},
  removeStorageSync: () => {},
  navigateBack: () => {},
  pageScrollTo: () => {}
};

mockRequire('utils/cloud.js', { call: async () => ({}), ready: async () => {}, uploadImage: async (p) => p });
mockRequire('utils/grade-state.js', { getGrade: () => '不限年级' });
mockRequire('utils/err-msg.js', { friendly: () => '失败' });
mockRequire('utils/log.js', { warn: () => {}, error: () => {}, info: () => {} });

require(path.join(MP, 'packageTool/paper-analysis/paper-analysis.js'));
assert.ok(pageDef, 'paper-analysis should register via Page()');

const tick = ms => new Promise(r => setTimeout(r, ms));

function makePage() {
  const p = { ...pageDef, data: JSON.parse(JSON.stringify(pageDef.data || {})), __active: true };
  p.setData = function (patch, cb) {
    for (const k of Object.keys(patch)) {
      const keys = k.split('.');
      let obj = this.data;
      for (let i = 0; i < keys.length - 1; i++) {
        if (obj[keys[i]] == null) obj[keys[i]] = {};
        obj = obj[keys[i]];
      }
      obj[keys[keys.length - 1]] = patch[k];
    }
    cb && cb();
  };
  return p;
}

function setCloudHandler(fn) {
  const abs = require.resolve(path.join(MP, 'utils/cloud.js'));
  require.cache[abs].exports.call = fn;
}

(async () => {
  // 1) 成功路径：云调用挂起期间等待条可见（vision 阶段），resolve 前文案已推进
  {
    loadingVisible = 0; hideLoadingCount = 0;
    const page = makePage();
    page.data.images = ['/tmp/a.jpg'];
    page.data.credits = 1;
    let releaseCall;
    setCloudHandler(async (name, data) => {
      if (name === 'vipOrder') return { ok: true, credits: 0 };
      if (data && data.op === 'paperDiagnose') {
        // 挂起期间观察等待条
        await tick(50);
        assert.strictEqual(page.data.aiWaiting.visible, true, '云调用期间等待条可见');
        assert.ok(/识别试卷/.test(page.data.aiWaiting.text), '初始为读图阶段文案: ' + page.data.aiWaiting.text);
        await new Promise(r => { releaseCall = r; });
        return { ok: true, report: { total: 1, correct: 1, wrong: 0, questions: [], weakKnowledge: [], suggestions: [] } };
      }
      return {};
    });
    const done = page.analyze();
    await tick(120);
    // 等待条仍在（AI 阶段无 showLoading）
    assert.strictEqual(page.data.aiWaiting.visible, true, 'await 期间等待条持续可见');
    releaseCall();
    await done;
    assert.strictEqual(page.data.aiWaiting.visible, false, '成功后等待条关闭');
    assert.ok(page.data.report && page.data.report.total === 1, '报告正常下发');
    assert.strictEqual(page.data.analyzing, false, 'analyzing 复位');
    assert.strictEqual(page._aiWaitTimer, null, '定时器已清空（无泄漏）');
    assert.strictEqual(loadingVisible, 1, '仅上传阶段用 showLoading: ' + loadingVisible);
    assert.strictEqual(hideLoadingCount, 1, 'showLoading 成对关闭');
  }

  // 2) 失败路径：等待条同样关闭
  {
    const page = makePage();
    page.data.images = ['/tmp/a.jpg'];
    page.data.credits = 1;
    setCloudHandler(async (name, data) => {
      if (name === 'vipOrder') return { ok: true, credits: 0 };
      if (data && data.op === 'paperDiagnose') return { ok: false, code: 'ai_error', msg: '批改失败' };
      return {};
    });
    await page.analyze();
    assert.strictEqual(page.data.aiWaiting.visible, false, '失败后等待条关闭');
    assert.strictEqual(page._aiWaitTimer, null, '失败路径定时器也清空');
  }

  // 3) 异常路径（throw）：finally + catch 双兜底，等待条关闭
  {
    const page = makePage();
    page.data.images = ['/tmp/a.jpg'];
    page.data.credits = 1;
    setCloudHandler(async () => { throw new Error('network down'); });
    await page.analyze();
    assert.strictEqual(page.data.aiWaiting.visible, false, '异常后等待条关闭');
    assert.strictEqual(page._aiWaitTimer, null, '异常路径定时器清空');
  }

  // 4) 进度缓升：600ms 步进 +2%，封顶当前阶段 cap，不越过 100%
  {
    const page = makePage();
    page._startAiWait();
    const p0 = page.data.aiWaiting.percent;
    assert.ok(p0 >= 1 && p0 < 40, '初始进度在阶段起点附近: ' + p0);
    await tick(1300);
    const p1 = page.data.aiWaiting.percent;
    assert.ok(p1 > p0, '进度随时间缓升: ' + p0 + ' -> ' + p1);
    assert.ok(p1 <= 38, 'vision 阶段封顶 38%，不提前到 100%: ' + p1);
    page._stopAiWait();
    assert.strictEqual(page._aiWaitTimer, null, 'stop 后定时器清空');
    assert.strictEqual(page.data.aiWaiting.visible, false, 'stop 后等待条隐藏');
  }

  // 5) onUnload 兜底
  {
    const page = makePage();
    page._startAiWait();
    assert.strictEqual(page.data.aiWaiting.visible, true);
    page.onUnload();
    assert.strictEqual(page._aiWaitTimer, null, 'onUnload 清定时器');
    assert.strictEqual(page.data.aiWaiting.visible, false, 'onUnload 关等待条');
  }

  console.log('paper-analysis ai-wait behavior ok');
})().catch((e) => { console.error(e); process.exit(1); });
