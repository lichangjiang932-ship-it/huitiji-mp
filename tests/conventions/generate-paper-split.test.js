// tests/generate-paper-split.test.js
// 一张多题照片：组卷渲染时按题号拆成多道子题 + 图形只贴对应子题。
// 覆盖：splitRecordIntoQuestions（拆题闸门 / 【N】方括号 / 答案按序 zip）、
//       figureUnitIndex（图形归属）、buildRenderUnits（扁平化 + 单题零回归 + 多题不贴整图）、
//       computeExportHash 含 RENDER_VERSION、云端与 mp 预览拆题逻辑源码一致。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

// mock wx-server-sdk 让 generatePaper/index.js 可直接 require（与其他云函数测试同款）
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
const gp = require(path.join(__dirname, '../..', 'cloudfunctions', 'generatePaper', 'index.js'));
Module.prototype.require = orig;

// ============ 1) splitRecordIntoQuestions：拆题闸门 ============
const S = gp._splitRecordIntoQuestions;
assert.strictEqual(typeof S, 'function', '_splitRecordIntoQuestions 应导出');

// 1a) 用户真实案例：一张照片 5 道题，ocrText 用【337】…【341】编号 → 拆成 5 道
{
  const ocr = '【337】如图，函数y=2x-4与x轴交于点(2,0)，当-4<y<0时，x的取值范围是（ ）'
    + '【338】一次函数y=kx+b的图象不经过第三象限，则（ ）'
    + '【339】已知A(a,b)、B(c,d)是一次函数图象上的两点，则（ ）'
    + '【340】若关于x的一元二次方程有实数根，则k的取值范围为（ ）'
    + '【341】用配方法解一元二次方程x^2+8x-9=0，配方后所得的方程是（ ）';
  const subs = S({ _id: 'w1', ocrText: ocr, aiAnswer: '1. D 2. C 3. B 4. A 5. C' });
  assert.strictEqual(subs.length, 5, '【337】-【341】应拆成 5 道');
  assert.ok(/y=2x-4/.test(subs[0].qText), '第 1 道是 337 题干');
  assert.ok(!/【33/.test(subs[0].qText), '方括号题号标记应被消费掉，不留在题干里');
  // 答案按序 zip：ocr 用 337-341、答案用 1-5，只能按顺序配
  assert.strictEqual(subs[0].answer, 'D', '第 1 道答案 = 答案串第 1 段');
  assert.strictEqual(subs[4].answer, 'C', '第 5 道答案 = 答案串第 5 段');
}

// 1b) aiQuestionCount===1 强制单题（即便文字里有编号也不拆）——修「一道题被拆成多题」
{
  const subs = S({ _id: 'w2', ocrText: '解方程：1. 移项 2. 合并 3. 系数化1', aiQuestionCount: 1 });
  assert.strictEqual(subs.length, 1, 'aiQuestionCount===1 → 强制单题');
}

// 1c) 无权威计数 + 只有裸数字小问(无【N】) → 不拆（防把一道题的 1. 2. 步骤拆散）
{
  const subs = S({ _id: 'w3', ocrText: '已知函数f(x)，求：\n1. 定义域\n2. 值域' });
  assert.strictEqual(subs.length, 1, '无计数且无方括号 → 保守不拆（1.2. 视为小问）');
}

// 1d) 无权威计数但有 ≥2 个【N】方括号 → 拆
{
  const subs = S({ _id: 'w4', ocrText: '【1】第一题内容 【2】第二题内容' });
  assert.strictEqual(subs.length, 2, '≥2 个【N】方括号 → 拆');
}

// 1e) 单题记录（无编号）→ 原样 1 段，零回归
{
  const subs = S({ _id: 'w5', ocrText: '这是一道普通的单题，没有任何题号标记', aiAnswer: 'A' });
  assert.strictEqual(subs.length, 1, '单题 → 1 段');
  assert.strictEqual(subs[0].answer, 'A', '单题答案原样');
}

// 1f) 空/缺 ocrText → 单段不崩
assert.strictEqual(S({ _id: 'w6' }).length, 1, '无 ocrText → 单段');
assert.strictEqual(S(null).length, 1, 'null → 单段(兜底)');

// 1g) 答案段数少于题干段数：多余子题答案留空，不重复整串
{
  const ocr = '【1】题一 【2】题二 【3】题三';
  const subs = S({ _id: 'w7', ocrText: ocr, aiAnswer: '只有一段答案没有编号' });
  assert.strictEqual(subs.length, 3, '题干 3 段');
  assert.strictEqual(subs[0].answer, '只有一段答案没有编号', '答案不足 → 首题拿整串');
  assert.strictEqual(subs[1].answer, '', '答案不足 → 其余子题留空(不重复整串)');
  assert.strictEqual(subs[2].answer, '', '答案不足 → 其余子题留空');
}

// ============ 2) figureUnitIndex：图形归属（一个 figureRect → 只贴一道子题）============
const FI = gp._figureUnitIndex;
assert.strictEqual(typeof FI, 'function', '_figureUnitIndex 应导出');

// 2a) 只有一道题含「如图」关键词 → 图贴给它
{
  const subs = [
    { qText: '如图，函数y=2x-4的图象与x轴交于' },
    { qText: '一次函数不经过第三象限则' },
    { qText: '用配方法解一元二次方程' }
  ];
  assert.strictEqual(FI(subs, { ny: 0.02, nh: 0.1 }), 0, '唯一含「如图」的子题 → 贴第 0 道');
}

// 2b) 无关键词候选：用 figureRect 框顶 ny 定位（floor(ny*n)）
{
  const subs = [{ qText: '题一' }, { qText: '题二' }, { qText: '题三' }, { qText: '题四' }];
  assert.strictEqual(FI(subs, { ny: 0.75, nh: 0.1 }), 3, '框顶 0.75 → floor(0.75*4)=3');
  assert.strictEqual(FI(subs, { ny: 0.0, nh: 0.1 }), 0, '框顶 0 → 第 0 索引');
}

// 2b') ★ 真实回归（用户 337-341 卷）：第1题「如图」+第2题「图象」都含关键词（2 候选），
// 图形框在顶部(ny=0.06)但框很高(nh=0.38)。用框顶定位 floor(0.06*10)=0 → 离候选{0,1}最近的是 0（第1题）。
// 旧逻辑用中心 (0.06+0.19)*10=2.5→2，会把图误判给第2题下面（正是用户截图的 bug）。
{
  const subs = Array.from({ length: 10 }, (_, i) => ({ qText: '第' + (i + 1) + '题占位' }));
  subs[0].qText = '如图，函数y=2x-4与x轴y轴交于点';       // 第1题：如图
  subs[1].qText = '一次函数y=kx+b的图象不经过第三象限';   // 第2题：图象
  assert.strictEqual(FI(subs, { ny: 0.06, nh: 0.38 }), 0,
    '顶部图 + 第1题「如图」第2题「图象」双候选 → 应归第1题(索引0)，不再被高框中心带偏到第2题');
}

// 2b'') 多候选 + 图在靠下：选离框顶最近的候选
{
  const subs = Array.from({ length: 6 }, (_, i) => ({ qText: '题' + (i + 1) }));
  subs[0].qText = '如图甲';   // 候选 0
  subs[4].qText = '看图乙';   // 候选 4
  assert.strictEqual(FI(subs, { ny: 0.7, nh: 0.1 }), 4, '框顶 0.7→floor=4，候选{0,4}里最近的是 4');
}

// 2b''') ★ 强/弱信号分级（用户 6/7 题错位 bug）：第1题「如图…坐标系」是强信号，
// 第2题「函数图象不经过…」只是提了「图象」术语(弱信号)。即便 figureRect 的 ny 偏下(误落第2题)，
// 强信号唯一 → 图必须归第1题(索引0)，不被弱信号+位置估算带偏。
{
  const subs = Array.from({ length: 5 }, (_, i) => ({ qText: '第' + (i + 1) + '题纯文字' }));
  subs[0].qText = '如图，函数y=2x-4与x轴y轴交于点，坐标系';   // 强信号
  subs[1].qText = '一次函数y=kx+b的图象不经过第三象限';       // 弱信号(图象术语)
  // ny 故意偏下(0.3→floor(0.3*5)=1，落到第2题)，验证强信号仍压过位置估算
  assert.strictEqual(FI(subs, { ny: 0.3, nh: 0.2 }), 0,
    '强信号「如图/坐标系」唯一 → 图归第1题，不被「图象」弱信号+偏下的 ny 带偏');
}

// 2b'''') 两个强信号候选 → 才用 iPos 在强候选里选最近
{
  const subs = Array.from({ length: 4 }, (_, i) => ({ qText: '题' + (i + 1) }));
  subs[0].qText = '如图甲';        // 强
  subs[2].qText = '看图丙坐标系';  // 强
  subs[3].qText = '函数图象性质';  // 弱(不参与，因为有强候选)
  assert.strictEqual(FI(subs, { ny: 0.6, nh: 0.1 }), 2, '两强候选{0,2}，ny=0.6→floor=2，最近的是 2');
}

// 2b''''') 只有弱信号候选（无强信号）→ 退回弱信号候选
{
  const subs = [{ qText: '函数图象题' }, { qText: '纯文字' }, { qText: '图像分析' }];
  assert.strictEqual(FI(subs, { ny: 0.0, nh: 0.1 }), 0, '无强信号，弱候选{0,2}，ny=0→最近的是 0');
}

// STRONG_FIGURE_RE 已导出（供上层复用/校验）
assert.strictEqual(typeof gp._STRONG_FIGURE_RE, 'object', '_STRONG_FIGURE_RE 应导出(正则)');
assert.ok(gp._STRONG_FIGURE_RE.test('如图所示'), '「如图」是强信号');
assert.ok(gp._STRONG_FIGURE_RE.test('平面直角坐标系'), '「坐标系」是强信号');
assert.ok(!gp._STRONG_FIGURE_RE.test('函数图象不经过第三象限'), '「图象」不是强信号(只是术语)');

// 2c) 单题（n<=1）→ 恒 0；无 rect 无关键词 → 退 0
assert.strictEqual(FI([{ qText: 'x' }], null), 0, '单子题 → 0');
assert.strictEqual(FI([{ qText: 'a' }, { qText: 'b' }], null), 0, '无 rect 无关键词 → 退第 0');
// 多候选但无 figureRect → 取最靠前的候选
assert.strictEqual(FI([{ qText: '如图a' }, { qText: '题b' }, { qText: '见图c' }], null), 0,
  '多候选无 rect → 取最靠前候选(索引0)');

// ============ 3) buildRenderUnits：扁平化 + 单题零回归 + 多题图形只挂一道 ============
const B = gp._buildRenderUnits;
assert.strictEqual(typeof B, 'function', '_buildRenderUnits 应导出');

// 3a) 单题记录原样透传（=== 同一对象引用，绝对零回归）
{
  const w = { _id: 's1', ocrText: '普通单题无编号', questionType: '单选' };
  const units = B([w]);
  assert.strictEqual(units.length, 1, '单题 → 1 个 unit');
  assert.strictEqual(units[0], w, '单题 unit === 原对象（零回归）');
}

// 3b) 多题记录展开成多 unit，图形 buffer 只挂到归属子题、其余子题清空且不带整图回退
{
  const fakeBuf = Buffer.from('FAKEJPEG');
  const w = {
    _id: 'm1',
    ocrText: '【337】如图，函数y=2x-4的图象 【338】一次函数不过第三象限 【339】方程有实数根',
    aiAnswer: '1. D 2. C 3. B',
    questionType: '单选',
    figureRect: { nx: 0.5, ny: 0.02, nw: 0.4, nh: 0.15 }, // 顶部 → 归属第 0 道(也含「如图」)
    _figureBuffer: fakeBuf,
    _imageBuffer: fakeBuf,      // 整张多题照片：绝不能出现在任何子题上
    _croppedBuffer: fakeBuf
  };
  const units = B([w]);
  assert.strictEqual(units.length, 3, '多题 → 3 个 unit');
  // 图形只挂第 0 道
  assert.strictEqual(units[0]._figureBuffer, fakeBuf, '图形挂到归属子题(第 0 道)');
  assert.strictEqual(units[1]._figureBuffer, null, '其余子题无图形');
  assert.strictEqual(units[2]._figureBuffer, null, '其余子题无图形');
  // 关键：所有子题都不得携带整图回退 buffer（否则会贴整张多题照片 = 用户抱怨的 bug）
  units.forEach((u, i) => {
    assert.strictEqual(u._imageBuffer, null, `子题${i} 不得带 _imageBuffer(整图回退)`);
    assert.strictEqual(u._croppedBuffer, null, `子题${i} 不得带 _croppedBuffer(整图回退)`);
    assert.ok(u._isSubQuestion, `子题${i} 应打 _isSubQuestion 标记`);
  });
  // 题干已按题拆开
  assert.ok(/y=2x-4/.test(units[0].ocrText), '子题 0 题干 = 337');
  assert.ok(!/【33/.test(units[0].ocrText), '子题题干不含方括号题号');
}

// 3c) 混合列表：单题 + 多题，units 数 = 1 + 3 = 4，且单题仍是原对象
{
  const single = { _id: 'g1', ocrText: '单题无编号', questionType: '填空' };
  const multi = { _id: 'g2', ocrText: '【1】甲题 【2】乙题 【3】丙题', questionType: '单选' };
  const units = B([single, multi]);
  assert.strictEqual(units.length, 4, '1 单题 + 3 子题 = 4 units');
  assert.strictEqual(units[0], single, '单题仍是原对象');
}

// ============ 4) renderPDF smoke：多题记录能渲成合法 PDF（编号连续、不崩）============
(async () => {
  const multi = {
    _id: 'p1',
    ocrText: '【337】如图函数题 【338】一次函数题 【339】方程题 【340】范围题 【341】配方题',
    aiAnswer: '1. D 2. C 3. B 4. A 5. C',
    questionType: '单选'
  };
  const buf = await gp._renderPDF({ title: '多题卷', settings: { groupByType: true } }, [multi]);
  assert.ok(Buffer.isBuffer(buf) && buf.slice(0, 4).toString() === '%PDF', '多题记录 → 合法 PDF');
  assert.ok(buf.length > 500, 'PDF 体积 > 500B');

  // 卷末答案模式也能跑
  const buf2 = await gp._renderPDF(
    { title: 'T', settings: { answerPos: '卷末', withExplain: true } },
    [multi]
  );
  assert.ok(Buffer.isBuffer(buf2) && buf2.slice(0, 4).toString() === '%PDF', '卷末答案多题 → 合法 PDF');

  // ============ 5) computeExportHash 含 RENDER_VERSION ============
  // RENDER_VERSION 导出且为正整数；改渲染逻辑必须 +1，否则老 paper 命中缓存返回旧 PDF。
  assert.strictEqual(typeof gp._RENDER_VERSION, 'number', 'RENDER_VERSION 应导出为数字');
  assert.ok(gp._RENDER_VERSION >= 2, 'RENDER_VERSION 已升到 ≥2（本次多题拆分修复）');
  // 源码里 computeExportHash 的 sig 必须含版本位，防止有人回退忘了带
  const gpSrc = fs.readFileSync(
    path.join(__dirname, '../..', 'cloudfunctions', 'generatePaper', 'index.js'), 'utf8'
  );
  assert.ok(/v:\s*RENDER_VERSION/.test(gpSrc), 'exportHash 的 sig 必须含 v: RENDER_VERSION');

  // ============ 6) 拆题函数共享模块一致性 ============
  // 4 个核心拆题函数已抽取到共享模块（common/lib/question-split.js），
  // 云端和前端各自 require，不再字节复制。question-split-sync.test.js 守护两份字节一致。
  const printSrc = fs.readFileSync(
    path.join(__dirname, '../..', 'miniprogram', 'packageTool', 'print', 'print.js'), 'utf8'
  );
  // 两处都 require 共享模块
  assert.ok(/require\(.*question-split/.test(gpSrc), '云端应 require question-split 共享模块');
  assert.ok(/require\(.*question-split/.test(printSrc), 'mp 预览应 require question-split 共享模块');
  // 拆题函数名两处都在（splitRecordIntoQuestions 各自保留，实现不同）
  assert.ok(/function splitRecordIntoQuestions\(w\)/.test(gpSrc), '云端有 splitRecordIntoQuestions');
  assert.ok(/function splitRecordIntoQuestions\(w\)/.test(printSrc), 'mp 有 splitRecordIntoQuestions');

  console.log('generate-paper split & figure-attribution ok');
})().catch(e => { console.error(e); process.exit(1); });
