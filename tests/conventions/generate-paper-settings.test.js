// tests/generate-paper-settings.test.js
// PDF export must honor print-page settings that the UI exposes.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic',
      init() {},
      database: () => ({ command: { in: () => ({}), lt: () => ({}), inc: () => ({}) }, serverDate: () => new Date() }),
      getWXContext: () => ({ OPENID: 'test' }),
      uploadFile: async () => ({ fileID: 'cloud://x' }),
      deleteFile: async () => ({})
    };
  }
  return orig.apply(this, arguments);
};

const gpPath = path.join(__dirname, '../..', 'cloudfunctions', 'generatePaper', 'index.js');
const gp = require(gpPath);
Module.prototype.require = orig;

function mediaBox(buf) {
  const m = buf.toString('latin1').match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
  assert.ok(m, 'PDF should expose MediaBox');
  return { width: Number(m[1]), height: Number(m[2]) };
}

(async () => {
  const a5 = mediaBox(await gp._renderPDF({ title: 'A5', settings: { size: 'A5' } }, [{ _id: 'q1', ocrText: 'Q' }]));
  assert.ok(a5.width < 500 && a5.height < 700, `A5 MediaBox should be smaller than A4, got ${a5.width}x${a5.height}`);

  const src = fs.readFileSync(gpPath, 'utf8');
  assert.ok(/cols/.test(src) && /column/i.test(src), 'generatePaper should consume cols for multi-column layout');
  assert.ok(/withImage/.test(src) && /doc\.image/.test(src), 'generatePaper should render original images when withImage=true');

  const onePxPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
    'base64'
  );
  const withImage = await gp._renderPDF(
    { title: 'Image', settings: { withImage: true } },
    [{ _id: 'q1', ocrText: 'Q', _imageBuffer: onePxPng }]
  );
  assert.strictEqual(withImage.slice(0, 4).toString(), '%PDF');

  // stripFigureNotes：贴图时去掉题干里的「【图：…】」文字描述（半/全角冒号都吃），无图描述时原样返回
  assert.strictEqual(
    gp._stripFigureNotes('如图，直线相交。【图：两条直线在A、B之间】求解集。'),
    '如图，直线相交。求解集。',
    'stripFigureNotes 应去掉【图：…】文字描述'
  );
  assert.strictEqual(gp._stripFigureNotes('A【图:x】B'), 'AB', '半角冒号也应吃掉');
  assert.strictEqual(gp._stripFigureNotes('纯文字无图'), '纯文字无图', '无图描述时原样返回');

  // shortLabel：图为主排版时题号后只跟简短 title；过长(像把整段 OCR 当标题)则不显示
  assert.strictEqual(gp._shortLabel({ title: '二次函数最值' }), '二次函数最值', '短标题应保留');
  assert.strictEqual(gp._shortLabel({ title: '如图，直线 y=kx+b 与 y=mx+n 分别交 x 轴于点 A、B，求不等式解集为多少' }), '', '过长标题不显示');
  assert.strictEqual(gp._shortLabel({}), '', '无标题返回空');

  // 图为主：含题图(_imageBuffer)的题应能出整张大图 PDF（不再渲染 OCR 文字墙）
  const imgPrimary = await gp._renderPDF(
    { title: 'ImgPrimary', settings: { withImage: true } },
    [{ _id: 'q1', ocrText: '如图…【图：两线相交】求解集', title: '一次函数', _imageBuffer: onePxPng }]
  );
  assert.strictEqual(imgPrimary.slice(0, 4).toString(), '%PDF', '图为主也应正常出 PDF');

  // cropWhiteSpace：去手写图裁四周空白，非 buffer / 空 buffer 一律 fail-open 不裁
  assert.strictEqual((await gp._cropWhiteSpace(null)).cropped, false, '非 buffer 不裁');
  assert.strictEqual((await gp._cropWhiteSpace(Buffer.from(''))).cropped, false, '空 buffer 不裁');

  // paper-settings 组件必须把 withImage 暴露成可切换设置并随 confirm 上报，
  // 否则 generatePaper 永远收不到 withImage=true、题目配图永远不贴（本次 bug 根因）。
  const ps = fs.readFileSync(path.join(__dirname, '../..', 'miniprogram', 'components', 'paper-settings', 'index.js'), 'utf8');
  assert.ok(/withImage\s*:\s*true/.test(ps), 'paper-settings data 应默认 withImage:true');
  assert.ok(/triggerEvent\('confirm',[\s\S]*\bwithImage\b/.test(ps), 'paper-settings confirm 应上报 withImage');
  const psWxml = fs.readFileSync(path.join(__dirname, '../..', 'miniprogram', 'components', 'paper-settings', 'index.wxml'), 'utf8');
  assert.ok(/checked="\{\{withImage\}\}"/.test(psWxml), 'paper-settings wxml 应有 withImage 开关');

  console.log('generate paper settings ok');
})().catch(e => { console.error(e); process.exit(1); });
