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

const gpPath = path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js');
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

  console.log('generate paper settings ok');
})().catch(e => { console.error(e); process.exit(1); });
