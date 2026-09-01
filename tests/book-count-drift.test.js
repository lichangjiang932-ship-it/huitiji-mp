// tests/book-count-drift.test.js
// 行为测试：common/lib/book-count.js —— books.count 增量维护的可观测封装。
// 背景：addWrong/delWrong/moveWrong 原来把 `count: _.inc(±n)` 包在空 catch 里静默吞，
// inc 失败后 count 与真实题数长期漂移且无任何信号。现在要求：
//   1. 正常路径原子 inc，不写日志、不重算（不能给主链路加无谓 RPC）
//   2. 命中 0 行 / 抛错 → 落 error_log(book_count_drift) 且就地重算自愈
//   3. 无论如何不抛（计数是副作用，不能把新增/删除题目搞失败）
//   4. 减法带 guardNonNegative 时不得把 count 打成负数
//   5. 重算 where 必须带 _openid（跨 owner 不可借重算篡改）
const assert = require('assert');
const path = require('path');

const BC = require(path.join(__dirname, '..', 'cloudfunctions', 'common', 'lib', 'book-count.js'));

const CMD = { inc: (n) => ({ __op: 'inc', n }), gte: (n) => ({ __op: 'gte', n }) };

// updateImpl(where, data) -> {stats:{updated}} 或抛错；countImpl(where) -> {total}
function makeDb({ updateImpl, countImpl }) {
  const logs = [];
  const countWheres = [];
  const updateWheres = [];
  return {
    logs, countWheres, updateWheres,
    command: CMD,
    serverDate: () => new Date(),
    collection(name) {
      return {
        add: (payload) => {
          if (name === 'error_log') logs.push(payload.data);
          return Promise.resolve({});
        },
        where(w) {
          if (name === 'wrongs') {
            countWheres.push(w);
            return { count: () => Promise.resolve(countImpl ? countImpl(w) : { total: 0 }) };
          }
          updateWheres.push(w);
          return {
            update: ({ data }) => {
              const r = updateImpl(w, data);
              return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
            }
          };
        }
      };
    }
  };
}

async function testHappyPath() {
  const db = makeDb({ updateImpl: () => ({ stats: { updated: 1 } }) });
  const r = await BC.applyDelta(db, { bookId: 'b1', openid: 'oA', delta: 1, source: 'addWrong' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.drifted, false, '正常路径不算漂移');
  assert.strictEqual(db.logs.length, 0, '正常路径不得写 error_log');
  assert.strictEqual(db.countWheres.length, 0, '正常路径不得触发重算（省一次 RPC）');
  const w = db.updateWheres[0];
  assert.strictEqual(w._id, 'b1');
  assert.strictEqual(w._openid, 'oA', 'update 必须带 _openid 防越权写');
}

async function testMatchedZeroLogsAndRecounts() {
  const db = makeDb({
    updateImpl: () => ({ stats: { updated: 0 } }),
    countImpl: () => ({ total: 7 })
  });
  const r = await BC.applyDelta(db, { bookId: 'b1', openid: 'oA', delta: 1, source: 'addWrong' });
  assert.strictEqual(r.drifted, true, '命中 0 行必须标记漂移');
  assert.strictEqual(r.recounted, 7, '应就地重算自愈为真值');
  assert.strictEqual(db.logs.length, 1, '必须写一条 error_log 让漂移可观测');
  assert.strictEqual(db.logs[0].type, 'book_count_drift');
  assert.strictEqual(db.logs[0].reason, 'update_matched_zero');
  assert.strictEqual(db.logs[0].source, 'addWrong');
  assert.ok(db.logs[0].exp > Date.now(), 'error_log 必须带 TTL');
  assert.strictEqual(db.countWheres[0]._openid, 'oA', '重算 where 必须带 _openid');
}

async function testThrowIsSwallowedAndLogged() {
  const db = makeDb({
    // 只让原子 inc 抛错；重算的绝对值写回照常成功（模拟条件更新失败而非整库不可用）
    updateImpl: (_w, data) => (data.count && data.count.__op === 'inc'
      ? new Error('db unavailable')
      : { stats: { updated: 1 } }),
    countImpl: () => ({ total: 3 })
  });
  const r = await BC.applyDelta(db, { bookId: 'b1', openid: 'oA', delta: -2, source: 'delWrong' });
  assert.strictEqual(r.ok, false, 'inc 抛错应如实反映在返回值里');
  assert.strictEqual(r.recounted, 3);
  assert.strictEqual(db.logs[0].reason, 'update_threw');
  assert.ok(/db unavailable/.test(db.logs[0].msg), '异常信息应进日志便于排障');
}

async function testNeverThrows() {
  // 连日志和重算都炸掉时，applyDelta 仍必须 resolve —— 主链路不能因计数失败而失败
  const boom = {
    command: CMD,
    serverDate: () => { throw new Error('boom'); },
    collection() {
      return {
        add: () => Promise.reject(new Error('log down')),
        where: () => ({
          update: () => Promise.reject(new Error('down')),
          count: () => Promise.reject(new Error('down'))
        })
      };
    }
  };
  const r = await BC.applyDelta(boom, { bookId: 'b1', openid: 'oA', delta: 1, source: 'x' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.recounted, null, '重算失败返回 null，不伪造数字');
}

async function testGuardNonNegative() {
  const db = makeDb({ updateImpl: () => ({ stats: { updated: 1 } }) });
  await BC.applyDelta(db, { bookId: 'b1', openid: 'oA', delta: -3, source: 'delWrong', guardNonNegative: true });
  const w = db.updateWheres[0];
  assert.deepStrictEqual(w.count, { __op: 'gte', n: 3 }, '减法需 count>=|delta| 防打成负数');

  // 不带 guard 时不加条件（moveWrong 的目标本子是加法，无需 guard）
  const db2 = makeDb({ updateImpl: () => ({ stats: { updated: 1 } }) });
  await BC.applyDelta(db2, { bookId: 'b1', openid: 'oA', delta: 2, source: 'moveWrong:dst' });
  assert.strictEqual(db2.updateWheres[0].count, undefined);
}

async function testNoopArgs() {
  const db = makeDb({ updateImpl: () => { throw new Error('should not be called'); } });
  for (const args of [
    { bookId: '', openid: 'oA', delta: 1 },
    { bookId: 'b1', openid: '', delta: 1 },
    { bookId: 'b1', openid: 'oA', delta: 0 }
  ]) {
    const r = await BC.applyDelta(db, { ...args, source: 't' });
    assert.strictEqual(r.skipped, true, `缺参/零增量应直接短路: ${JSON.stringify(args)}`);
  }
}

async function testRecountClampsNegative() {
  const db = makeDb({ updateImpl: () => ({ stats: { updated: 0 } }), countImpl: () => ({ total: 0 }) });
  const r = await BC.applyDelta(db, { bookId: 'b1', openid: 'oA', delta: -1, source: 'delWrong' });
  assert.strictEqual(r.recounted, 0, '空本子重算为 0，不得为负');
}

(async () => {
  await testHappyPath();
  await testMatchedZeroLogsAndRecounts();
  await testThrowIsSwallowedAndLogged();
  await testNeverThrows();
  await testGuardNonNegative();
  await testNoopArgs();
  await testRecountClampsNegative();
  console.log('book-count drift ok');
})().catch(e => { console.error(e); process.exit(1); });
