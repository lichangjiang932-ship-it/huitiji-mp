// tests/p-map.test.js · 并发限流工具
const assert = require('assert');
const { pMap } = require('../miniprogram/utils/p-map.js');

(async () => {
  // 1) 空数组
  assert.deepStrictEqual(await pMap([], 2, async x => x), []);

  // 2) 顺序输出 / concurrency 限制
  const items = [10, 20, 30, 40, 50];
  let active = 0, maxActive = 0;
  const out = await pMap(items, 2, async (x) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise(r => setTimeout(r, 20));
    active--;
    return x * 2;
  });
  assert.deepStrictEqual(out, [20, 40, 60, 80, 100]);
  assert.ok(maxActive <= 2, `并发不应超过 2，实际 ${maxActive}`);

  // 3) 错误隔离
  const out2 = await pMap([1, 2, 3], 2, async (x) => {
    if (x === 2) throw new Error('boom');
    return x;
  });
  assert.strictEqual(out2[0], 1);
  assert.ok(out2[1] && out2[1].__err, '失败项应有 __err');
  assert.strictEqual(out2[2], 3);

  // 4) concurrency=1 = 串行
  const order = [];
  await pMap([1, 2, 3], 1, async (x) => {
    order.push('s' + x);
    await new Promise(r => setTimeout(r, 5));
    order.push('e' + x);
  });
  assert.deepStrictEqual(order, ['s1','e1','s2','e2','s3','e3']);

  // 5) concurrency > length 自动夹紧
  const out3 = await pMap([1], 99, async x => x + 100);
  assert.deepStrictEqual(out3, [101]);

  console.log('p-map ok');
})();
