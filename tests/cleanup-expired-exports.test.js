// cleanupExpiredExports：失败不能伪装成功，文件未删不能清引用，内部 TTL 数据要定期回收。
const assert = require('assert');
const Module = require('module');

function scalar(value) {
  return value instanceof Date ? value.getTime() : value;
}

function matches(doc, query) {
  return Object.keys(query || {}).every(key => {
    const expected = query[key];
    const actual = doc[key];
    if (expected && expected.__op === 'lt') return scalar(actual) < scalar(expected.value);
    if (expected && expected.__op === 'neq') return actual !== expected.value;
    if (expected && expected.__op === 'in') return expected.value.includes(actual);
    return actual === expected;
  });
}

function makeDb(state) {
  const command = {
    lt: value => ({ __op: 'lt', value }),
    neq: value => ({ __op: 'neq', value }),
    in: value => ({ __op: 'in', value })
  };
  return {
    command,
    serverDate: () => new Date(),
    collection(name) {
      return {
        where(query) {
          const chain = {
            field: () => chain,
            limit: () => chain,
            async get() {
              if (state.failQueries && state.failQueries.has(name)) throw new Error('query failed');
              return { data: (state[name] || []).filter(row => matches(row, query)) };
            },
            async update({ data }) {
              if (state.failUpdates && state.failUpdates.has(name)) throw new Error('update failed');
              let updated = 0;
              (state[name] || []).forEach(row => {
                if (!matches(row, query)) return;
                Object.assign(row, data);
                updated++;
              });
              return { stats: { updated } };
            },
            async remove() {
              if (state.failRemoves && state.failRemoves.has(name)) throw new Error('remove failed');
              const before = (state[name] || []).length;
              state[name] = (state[name] || []).filter(row => !matches(row, query));
              return { stats: { removed: before - state[name].length } };
            }
          };
          return chain;
        }
      };
    }
  };
}

function loadFunction(state, deleteFile) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (id === 'wx-server-sdk') {
      return {
        DYNAMIC_CURRENT_ENV: 'test',
        init() {},
        database: () => makeDb(state),
        getWXContext: () => ({ OPENID: '' }),
        deleteFile
      };
    }
    if (id === './_shared/log') return { warn() {}, info() {}, error() {} };
    return original.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve('../cloudfunctions/cleanupExpiredExports/index.js')];
    return require('../cloudfunctions/cleanupExpiredExports/index.js');
  } finally {
    Module.prototype.require = original;
  }
}

function baseState() {
  return {
    papers: [
      // 真实导出路径形态 papers/<openid>/...；归属校验（isOwnedPathStrict）只放行这种
      { _id: 'p1', _openid: 'oTEST', exportFileID: 'cloud://env-x/papers/oTEST/p1.html', exportAt: new Date('2025-01-01') },
      { _id: 'p2', _openid: 'oTEST', exportFileID: 'cloud://env-x/papers/oTEST/p2.html', exportAt: new Date('2025-01-02') }
    ],
    ai_jobs: [{ _id: 'j1', expiresAt: new Date('2025-01-01') }],
    rate_limit: [{ _id: 'r1', exp: 1 }]
  };
}

(async () => {
  // dryRun 只统计，不删文件/记录。
  {
    const state = baseState();
    let deleteCalls = 0;
    const fn = loadFunction(state, async () => { deleteCalls++; return { fileList: [] }; });
    const result = await fn.main({ dryRun: true });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.expired, 2);
    assert.strictEqual(result.aiJobsExpired, 1);
    assert.strictEqual(result.rateLimitsExpired, 1);
    assert.strictEqual(deleteCalls, 0);
    assert.strictEqual(state.ai_jobs.length, 1);
  }

  // 一成功一失败：只清成功文件的 paper 引用，失败引用必须保留；TTL 记录仍可回收。
  {
    const state = baseState();
    const fn = loadFunction(state, async ({ fileList }) => ({
      fileList: fileList.map((fileID, index) => ({ fileID, status: index === 0 ? 0 : -1, errMsg: index === 0 ? '' : 'delete failed' }))
    }));
    const result = await fn.main({});
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.partial, true);
    assert.strictEqual(result.deletedFiles, 1);
    assert.strictEqual(result.failedFiles, 1);
    assert.strictEqual(state.papers[0].exportFileID, '');
    assert.strictEqual(state.papers[1].exportFileID, 'cloud://env-x/papers/oTEST/p2.html');
    assert.strictEqual(state.ai_jobs.length, 0);
    assert.strictEqual(state.rate_limit.length, 0);
  }

  // 整批文件删除抛错：任何 paper 引用都不能清空。
  {
    const state = baseState();
    const fn = loadFunction(state, async () => { throw new Error('storage unavailable'); });
    const result = await fn.main({});
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.failedFiles, 2);
    assert.ok(state.papers.every(row => row.exportFileID), '未删文件时必须保留全部引用');
  }

  // 查询失败要显式返错，不能把空数组当作成功。
  {
    const state = baseState();
    state.failQueries = new Set(['papers']);
    const fn = loadFunction(state, async () => ({ fileList: [] }));
    const result = await fn.main({ dryRun: true });
    assert.strictEqual(result.ok, false);
    assert.ok(result.queryFailures.includes('papers'));
  }

  // 伪造 fileID（papers 客户端可直写）不得进入 cron 删除；引用保留等下一轮人工/规则兜底。
  {
    const state = baseState();
    state.papers.push({
      _id: 'p3', _openid: 'oATTACKER', exportFileID: 'cloud://env-x/wrongs/oVICTIM/secret.jpg',
      exportAt: new Date('2025-01-03')
    });
    const deleted = [];
    const fn = loadFunction(state, async ({ fileList }) => {
      deleted.push(...fileList);
      return { fileList: fileList.map(fileID => ({ fileID, status: 0 })) };
    });
    const result = await fn.main({});
    assert.strictEqual(result.ok, true);
    assert.deepStrictEqual(deleted, ['cloud://env-x/papers/oTEST/p1.html', 'cloud://env-x/papers/oTEST/p2.html'],
      'only ownership-verified fileIDs may be deleted');
    assert.strictEqual(result.deletedFiles, 2);
    assert.strictEqual(state.papers[2].exportFileID, 'cloud://env-x/wrongs/oVICTIM/secret.jpg',
      'foreign fileID reference must be kept untouched');
  }

  console.log('cleanup-expired-exports ok');
})().catch(error => { console.error(error); process.exit(1); });
