const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');

async function savePipelineStoresNormalizedRect() {
  const SP = require(path.join(ROOT, 'miniprogram', 'pages', 'preview', 'helpers', 'save-pipeline.js'));
  const calls = [];
  const C = {
    uploadImage: async () => 'cloud://env/wrongs/oTEST/photo.jpg',
    call: async (name, payload) => {
      calls.push({ name, payload });
      return { id: 'wrong_1' };
    }
  };
  await SP.saveSingleRects(C, '/tmp/photo.jpg', [
    { x: 50, y: 10, w: 100, h: 50, label: 'Q1' }
  ], {
    bookId: '',
    subject: '数学',
    gradeStr: '三年级',
    gradeMeta: { gradeBase: '三年级', term: '' },
    canvasW: 200,
    canvasH: 100
  });

  const addWrong = calls.find(x => x.name === 'addWrong');
  assert.ok(addWrong, 'saveSingleRects should call addWrong');
  assert.deepStrictEqual(
    {
      nx: addWrong.payload.rect.nx,
      ny: addWrong.payload.rect.ny,
      nw: addWrong.payload.rect.nw,
      nh: addWrong.payload.rect.nh
    },
    { nx: 0.25, ny: 0.1, nw: 0.5, nh: 0.5 },
    'rect should include normalized coordinates for cloud-side crop'
  );
}

(function detailPassesRectToAiAnalyzeWrong() {
  const src = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'detail', 'detail.js'), 'utf8');
  const start = src.indexOf('AISolve.analyze(C,');
  assert.ok(start > 0, 'detail should call the split AI helper');
  assert.ok(/rect:\s*item\.rect/.test(src.slice(start, start + 1200)),
    'detail aiAnalyze should pass current wrong rect');
})();

(function extractTitlePassesRectToo() {
  const src = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'preview', 'helpers', 'save-pipeline.js'), 'utf8');
  assert.ok(/pairs\.push\(\{ id: rsp\.id, fileID, manualTitle: title, rect/.test(src), 'single-rect save pairs should carry rect');
  assert.ok(/payload\.rect = p\.rect/.test(src), 'AI title extraction should pass rect');
})();

(function addWrongPreservesNormalizedRect() {
  const src = fs.readFileSync(path.join(ROOT, 'cloudfunctions', 'addWrong', 'index.js'), 'utf8');
  assert.ok(src.includes("pickNorm('nx')"), 'addWrong cleanRect should preserve nx');
  assert.ok(src.includes("pickNorm('ny')"), 'addWrong cleanRect should preserve ny');
  assert.ok(src.includes("pickNorm('nw')"), 'addWrong cleanRect should preserve nw');
  assert.ok(src.includes("pickNorm('nh')"), 'addWrong cleanRect should preserve nh');
})();

(function aiAnalyzeCropsByRect() {
  const src = fs.readFileSync(path.join(ROOT, 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'), 'utf8');
  assert.ok(/rect:\s*cleanRectInput\(event && event\.rect\)/.test(src), 'aiAnalyzeWrong should parse rect input');
  assert.ok(/cropImageBufferForRect\(imgBuf\.fileContent,\s*input\.rect\)/.test(src), 'aiAnalyzeWrong should crop image buffer by rect before AI');
  assert.ok(/require\('jimp'\)/.test(src), 'aiAnalyzeWrong crop helper should use jimp');
})();

savePipelineStoresNormalizedRect()
  .then(() => console.log('multi-question AI rect crop ok'))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
