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

function makeQuery(total, pageSize) {
  let active = 0;
  const calls = [];
  const rows = Array.from({ length: total }, (_, i) => ({ id: i }));
  function query(skipValue = 0, limitValue = pageSize) {
    return {
      skip(n) { return query(n, limitValue); },
      limit(n) { return query(skipValue, n); },
      async get() {
        active += 1;
        assert.strictEqual(active, 1, 'getAll should fetch pages sequentially, not concurrently');
        calls.push({ skip: skipValue, limit: limitValue });
        await new Promise(resolve => setTimeout(resolve, 1));
        const data = rows.slice(skipValue, skipValue + limitValue);
        active -= 1;
        return { data };
      }
    };
  }
  return { q: query(), calls };
}

(async () => {
  const { q, calls } = makeQuery(43, 20);
  const all = await getAll(q, 500, 20);
  assert.strictEqual(all.length, 43);
  assert.deepStrictEqual(calls.map(c => c.skip), [0, 20, 40]);

  const limited = makeQuery(55, 20);
  const first25 = await getAll(limited.q, 25, 20);
  assert.strictEqual(first25.length, 25);
  assert.deepStrictEqual(limited.calls.map(c => c.skip), [0, 20]);

  console.log('cloud getAll pagination ok');
})().catch(err => { console.error(err); process.exit(1); });
