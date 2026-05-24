const assert = require('assert');
const fs = require('fs');

const preview = fs.readFileSync('miniprogram/pages/preview/preview.js', 'utf8');

assert.ok(!preview.includes("C.call('ocrImage'"), 'preview save flow should not call ocrImage when OCR is disabled');
assert.ok(!/\bbgOcr\b/.test(preview), 'preview should not keep bgOcr background OCR hook');

for (const file of ['docs/archive/CLOUD_SETUP.md', 'DEPLOY.md']) {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!/TENCENT_SECRET_ID|TENCENT_SECRET_KEY/.test(text), `${file} should not ask users to configure OCR secrets`);
  assert.ok(!/- `ocrImage`/.test(text), `${file} should not list ocrImage as a deploy target`);
}

console.log('no OCR flow ok');
