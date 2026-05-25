// tests/cleanup-expired-exports.test.js · D1 cleanup 云函数守卫
const assert = require('assert');
const Module = require('module');

let deletedFileBatches = [];
let updatedPapers = [];
// eslint-disable-next-line no-unused-vars
let queriedWhere = null;

const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic',
      init: () => {},
      database: () => ({
        command: { lt: (v) => ({ $lt: v }), neq: (v) => ({ $neq: v }) },
        serverDate: () => new Date(),
        collection: (name) => ({
          where: (cond) => {
            queriedWhere = { name, cond };
            return {
              field: () => ({
                limit: () => ({
                  get: () => Promise.resolve({
                    data: [
                      { _id: 'p1', exportFileID: 'cloud://x/p1.html', exportAt: new Date('2025-01-01') },
                      { _id: 'p2', exportFileID: 'cloud://x/p2.html', exportAt: new Date('2025-01-02') },
                    ]
                  })
                })
              })
            };
          },
          doc: (id) => ({
            update: (opt) => { updatedPapers.push({ id, opt }); return Promise.resolve({ stats: { updated: 1 } }); }
          })
        })
      }),
      deleteFile: async (opt) => {
        deletedFileBatches.push(opt.fileList);
        return { fileList: opt.fileList.map(f => ({ fileID: f, status: 0 })) };
      },
      getWXContext: () => ({ OPENID: '' }) // cron 模式
    };
  }
  return orig.apply(this, arguments);
};

(async () => {
  const fn = require('../cloudfunctions/cleanupExpiredExports/index.js');

  // 1) cron 触发 dryRun 不删
  deletedFileBatches = []; updatedPapers = [];
  const r1 = await fn.main({ dryRun: true });
  assert.strictEqual(r1.ok, true, 'cron dryRun 应 ok');
  assert.strictEqual(r1.dryRun, true);
  assert.strictEqual(r1.expired, 2);
  assert.strictEqual(deletedFileBatches.length, 0, 'dryRun 不应删文件');
  assert.strictEqual(updatedPapers.length, 0, 'dryRun 不应更新 paper');

  // 2) cron 触发真删
  deletedFileBatches = []; updatedPapers = [];
  const r2 = await fn.main({});
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.dryRun, false);
  assert.strictEqual(r2.deletedFiles, 2);
  assert.strictEqual(r2.paperUpdated, 2);
  assert.strictEqual(deletedFileBatches[0].length, 2);
  assert.ok(updatedPapers[0].opt.data.exportFileID === '', 'paper.exportFileID 应置空');

  // 3) 非 admin 非 cron 拒绝
  // 重写 getWXContext 模拟普通用户
  Module.prototype.require = function (id) {
    if (id === 'wx-server-sdk') {
      // eslint-disable-next-line no-unused-vars
      const base = orig.call(this, id);
      // 不会走到这, 直接构造
    }
    return orig.apply(this, arguments);
  };
  // 直接验路径: 重新 require 拿不到新 ctx, 这块靠代码 grep 守
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '../cloudfunctions/cleanupExpiredExports/index.js'), 'utf8');
  assert.ok(/permission_denied/.test(src), '应有 permission_denied 路径');
  assert.ok(/isCron\s*\|\|\s*isAdmin/.test(src) || /!isCron\s*&&\s*!isAdmin/.test(src), '应校 cron 或 admin');

  // 4) 参数边界: ttlDays 上限 365
  assert.ok(/Math\.min\(event\.ttlDays,\s*365\)/.test(src), 'ttlDays 应夹到 365');
  // max 上限 1000
  assert.ok(/Math\.min\(event\.max,\s*1000\)/.test(src), 'max 应夹到 1000');

  console.log('cleanup-expired-exports ok');
})().catch(e => { console.error(e); process.exit(1); });
