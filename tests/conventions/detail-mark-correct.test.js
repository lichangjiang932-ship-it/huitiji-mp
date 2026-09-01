// Batch H · 第五轮（小学生/老师/家长群/网络抖动）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }
function exists(p) { return fs.existsSync(path.join(__dirname, '../..', p)); }

// H1+H3: detail 加做对/做错按钮 + lastCorrect 写入
const dxml = read('miniprogram/pages/detail/detail.wxml');
assert.ok(/markCorrect/.test(dxml) && /markWrong/.test(dxml),
  'detail wxml should have markCorrect + markWrong buttons');
assert.ok(/会了|还要练|做对了|又错了/.test(dxml),
  'detail buttons should use kid-readable text (I batch may soften to 会了/还要练)');
const djs = read('miniprogram/pages/detail/detail.js');
assert.ok(/_recordPractice/.test(djs) && /lastCorrect:\s*!!correct/.test(djs),
  'detail.js should record lastCorrect in patch');

// H5: 分享入口
assert.ok(/onShareAppMessage/.test(read('miniprogram/pages/home/home.js')),
  'home should have onShareAppMessage');
assert.ok(/onShareAppMessage/.test(read('miniprogram/pages/detail/detail.js')),
  'detail should have onShareAppMessage');
assert.ok(/onShareAppMessage/.test(read('miniprogram/packageTool/papers/papers.js')),
  'papers should have onShareAppMessage');
assert.ok(/onShareTimeline/.test(read('miniprogram/pages/home/home.js')),
  'home should have onShareTimeline');

// H6: 删假按钮
const pxml = read('miniprogram/pages/preview/preview.wxml');
assert.ok(!/exportMail/.test(pxml), 'preview wxml should drop fake 邮箱 button');
const pjs = read('miniprogram/pages/preview/preview.js');
const pjsExport = read('miniprogram/pages/preview/helpers/export-menu.js');
assert.ok(!/exportMail\(\)/.test(pjs), 'preview js should drop exportMail method');
assert.ok(/去组卷/.test(pjs + pjsExport), 'exportPdf should real-route to compose flow');

// H9: 友好错误文案
assert.ok(exists('miniprogram/utils/err-msg.js'), 'utils/err-msg.js missing');
const errMsg = read('miniprogram/utils/err-msg.js');
assert.ok(/timeout|504003/.test(errMsg), 'err-msg should translate timeout');
assert.ok(/网络/.test(errMsg) && /AI/.test(errMsg), 'err-msg should have Chinese friendly text');
assert.ok(/friendly\(/.test(djs), 'detail.js should call friendly()');

// H7 PDF 直接预览：print.js 走 wx.cloud.downloadFile + wx.openDocument（已不再依赖 tempURL）
const printJs = read('miniprogram/packageTool/print/print.js');
assert.ok(/wx\.cloud\.downloadFile/.test(printJs) && /wx\.openDocument/.test(printJs),
  'print.js should download fileID via wx.cloud.downloadFile and open via wx.openDocument');

console.log('H batch ok');
