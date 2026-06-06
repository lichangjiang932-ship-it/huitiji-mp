// Regression: queued feedback must preserve screenshots across partial upload failures.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const storage = {
  __reports_pending: [{
    reason: '功能异常',
    desc: '弱网提交',
    imageCount: 2,
    localImages: ['/tmp/a.jpg', '/tmp/b.jpg'],
  }],
};

global.wx = {
  getStorageSync: (key) => storage[key],
  setStorageSync: (key, value) => { storage[key] = value; },
  removeStorageSync: (key) => { delete storage[key]; },
};

delete require.cache[require.resolve('../miniprogram/utils/report-queue.js')];
const ReportQueue = require('../miniprogram/utils/report-queue.js');

const legacy = ReportQueue.getQueue()[0];
assert.deepStrictEqual(legacy.images, [
  { localPath: '/tmp/a.jpg', fileID: '' },
  { localPath: '/tmp/b.jpg', fileID: '' },
], 'legacy localImages queue entries should normalize to image refs');

ReportQueue.pushQueue({
  reason: '功能异常',
  images: [
    { localPath: '/tmp/c.jpg', fileID: '' },
    { localPath: '', fileID: 'cloud://env/report/openid/d.jpg' },
  ],
});
const queued = ReportQueue.getQueue()[0];
assert.strictEqual(queued.images[0].localPath, '/tmp/c.jpg');
assert.strictEqual(queued.images[1].fileID, 'cloud://env/report/openid/d.jpg');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const app = read('miniprogram/app.js');
const report = read('miniprogram/packageHelp/report/report.js');

assert.ok(/uploadImage\([^)]*localPath[^)]*['"]report['"]\)/.test(app),
  'pending report replay should upload image refs that lack file IDs');
assert.ok(/images:\s*fileIDs/.test(app),
  'pending report replay should write uploaded file IDs to reports.images');
assert.ok(/ReportQueue\.pushQueue\(\{[\s\S]{0,300}images/.test(report),
  'failed report submission should queue normalized image refs');
assert.ok(/wx\.saveFile/.test(report),
  'failed report submission should persist local screenshot paths for a later launch');

console.log('report image retry ok');
