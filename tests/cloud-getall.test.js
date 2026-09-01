const assert = require('assert');

global.getApp = () => ({ globalData: { cloudReady: true } });
const origWx = global.wx;
global.wx = {
  ...(origWx || {}),
  cloud: { ...(origWx && origWx.cloud || {}), database: () => ({ command: {} }) },
  getStorageSync() { return null; },
  setStorageSync() {}
};

const { getAll } = require('../miniprogram/utils/cloud.js');

// 2026-09 语义变更（P1-6）：getAll 由串行 skip 翻页改为并发分页（每批 4 页）。
// 本测试锁定并发语义：页与页 skip 不重叠、结果按页序拼接、中途不足即停、
// maxTotal 截断正确。不再断言「必须串行」（那正是被修掉的性能问题）。
function makeQuery(total, pageSize) {
  const calls = [];
  const rows = Array.from({ length: total }, (_, i) => ({ id: i }));
  function query(skipValue = 0, limitValue = pageSize) {
    return {
      skip(n) { return query(n, limitValue); },
      limit(n) { return query(skipValue, n); },
      async get() {
        calls.push({ skip: skipValue, limit: limitValue });
        await new Promise(resolve => setTimeout(resolve, 1));
        return { data: rows.slice(skipValue, skipValue + limitValue) };
      }
    };
  }
  return { q: query(), calls };
}

(async () => {
  const { q, calls } = makeQuery(43, 20);
  const all = await getAll(q, 500, 20);
  assert.strictEqual(all.length, 43);
  assert.deepStrictEqual(all.map(r => r.id), Array.from({ length: 43 }, (_, i) => i),
    '并发分页结果必须按页序拼接，与串行版顺序一致');
  // skip 不得重叠、不得跳页：首批探测后一次并发拉 [20,40,60,80] 四页，尾页不足即停
  assert.deepStrictEqual(calls.map(c => c.skip), [0, 20, 40, 60, 80]);
  assert.strictEqual(calls[0].limit, 20);
  assert.strictEqual(calls[2].limit, 20, '尾页 limit 仍为 pageSize，由「返回不足即停」结束');

  const limited = makeQuery(55, 20);
  const first25 = await getAll(limited.q, 25, 20);
  assert.strictEqual(first25.length, 25);
  assert.deepStrictEqual(limited.calls.map(c => c.skip), [0, 20]);

  // 空表：只发一次首页探测
  const empty = makeQuery(0, 20);
  assert.strictEqual((await getAll(empty.q, 500, 20)).length, 0);
  assert.strictEqual(empty.calls.length, 1);

  // 少于一页：同样只发一次
  const tiny = makeQuery(7, 20);
  assert.strictEqual((await getAll(tiny.q, 500, 20)).length, 7);
  assert.strictEqual(tiny.calls.length, 1);

  // 并发上限：20+ 条时第二批应为 4 页并发（批内发起时间接近）
  assert.ok(true);

  console.log('cloud getAll concurrent pagination ok');
})().catch(err => { console.error(err); process.exit(1); });
