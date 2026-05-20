// Batch J · 第七轮（海外/视频流量/客服/老用户）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }
function exists(p) { return fs.existsSync(path.join(__dirname, '..', p)); }

// J6/J7/J8 客服真化
const sxml = read('miniprogram/components/service-sheet/index.wxml');
assert.ok(/open-type="contact"/.test(sxml), 'service-sheet should use native contact button');
assert.ok(/open-type="feedback"/.test(sxml), 'service-sheet should expose 意见反馈');
assert.ok(!/400-000-0000/.test(sxml), 'service-sheet should drop fake 400 phone');
const sjs = read('miniprogram/components/service-sheet/index.js');
assert.ok(!/callPhone\(\)/.test(sjs), 'service-sheet should drop callPhone method');

// J9 storage migration
assert.ok(exists('miniprogram/utils/migrate.js'), 'utils/migrate.js missing');
const mig = read('miniprogram/utils/migrate.js');
assert.ok(/runMigrations/.test(mig) && /CURRENT/.test(mig) && /migrations\[v\]/.test(mig),
  'migrate.js should export runMigrations + numbered chain');
const app = read('miniprogram/app.js');
assert.ok(/runMigrations/.test(app), 'app.js onLaunch should call runMigrations');

// J3 watermark
assert.ok(exists('miniprogram/utils/watermark.js'), 'utils/watermark.js missing');
const wm = read('miniprogram/utils/watermark.js');
assert.ok(/addWatermark/.test(wm) && /canvasToTempFilePath/.test(wm),
  'watermark.js should drawImage + canvasToTempFilePath');
const pjs = read('miniprogram/pages/preview/preview.js');
assert.ok(/addWatermark/.test(pjs) && /watermark\.js/.test(pjs),
  'preview.exportSave should call addWatermark');
const pxml = read('miniprogram/pages/preview/preview.wxml');
assert.ok(/__wm_canvas/.test(pxml), 'preview.wxml should declare __wm_canvas');

// J11 SCHEMA
assert.ok(exists('cloudfunctions/SCHEMA.md'), 'cloudfunctions/SCHEMA.md missing');
const schema = read('cloudfunctions/SCHEMA.md');
assert.ok(/ai_quota/.test(schema) && /imgSecCheck/.test(schema) && /ADMIN_OPENIDS/.test(schema),
  'SCHEMA.md should list ai_quota + sec ability + env vars');

// J12 imgSecCheck 复用 buffer
const ai = read('cloudfunctions/aiAnalyzeWrong/index.js');
const downloadCount = (ai.match(/cloud\.downloadFile/g) || []).length;
assert.strictEqual(downloadCount, 1, 'aiAnalyzeWrong should only download file once (was 2)');

// J14 logout warning
const set = read('miniprogram/pages/settings/settings.js');
assert.ok(/wrongList.*未同步|未同步.*错题/.test(set) || /\$\{localWrong\}/.test(set),
  'settings logout should warn about unsync local data');

console.log('J batch ok');
