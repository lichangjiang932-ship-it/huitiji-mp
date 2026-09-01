// tests/error-log-redact-ttl.test.js
// 行为测试：common/lib/error-log.js
// 两个目标：
//   1. TTL —— 每条 error_log 都带 exp，cleanupExpiredExports 才能回收；原来集合只涨不落
//   2. 脱敏 —— errMsg 常裹着 fileID(路径段含 openid)、URL query(token/签名)、手机号，
//      落库前统一 redact，避免运维日志变成一份 PII 副本；但要保留够定位问题的形状
const assert = require('assert');
const path = require('path');

const EL = require(path.join(__dirname, '..', 'cloudfunctions', 'common', 'lib', 'error-log.js'));

function makeDb(opts = {}) {
  const rows = [];
  return {
    rows,
    serverDate: () => new Date('2026-07-26T00:00:00Z'),
    collection(name) {
      return {
        add: ({ data }) => {
          if (opts.fail) return Promise.reject(new Error('collection missing'));
          if (name === 'error_log') rows.push(data);
          return Promise.resolve({});
        }
      };
    }
  };
}

async function testWritesTtl() {
  const db = makeDb();
  const before = Date.now();
  const ok = await EL.write(db, { openid: 'oA', type: 'quota_tx_failed', error: new Error('boom') });
  assert.strictEqual(ok, true);
  const row = db.rows[0];
  assert.strictEqual(row.type, 'quota_tx_failed');
  assert.ok(/boom/.test(row.msg), '异常消息应保留，否则日志没有排障价值');
  const days = (row.exp - before) / 86400000;
  assert.ok(Math.abs(days - EL.DEFAULT_TTL_DAYS) < 0.01, `默认 TTL 应为 ${EL.DEFAULT_TTL_DAYS} 天`);
  assert.strictEqual(row._openid, 'oA', '_openid 保留原值：注销要按它清，且是本表查询键');

  const db2 = makeDb();
  await EL.write(db2, { type: 'x', msg: 'm', ttlDays: 7 });
  assert.ok(Math.abs((db2.rows[0].exp - Date.now()) / 86400000 - 7) < 0.01, 'ttlDays 可覆盖');
}

function testRedactFileId() {
  // fileID 的目录段里藏着 openid，但文件名要留着——排障靠它定位是哪个对象
  const out = EL.redact('upload failed cloud://env-1/wrongs/oABCDEFGHIJKLMNOPQRSTUVWXYZ1/p2.jpg');
  assert.ok(!/env-1/.test(out), 'fileID 中间目录段必须抹掉');
  assert.ok(/p2\.jpg/.test(out), '文件名必须保留以便定位对象');
  assert.ok(!/oABCDEFGHIJKLMNOPQRSTUVWXYZ1/.test(out), 'openid 不得残留');
}

function testRedactOpenid() {
  const out = EL.redact('owner mismatch: oABCDEFGHIJKLMNOPQRSTUVWXYZ1 vs oZYXWVUTSRQPONMLKJIHGFEDCBA9');
  assert.ok(!/oABCDEFGHIJ/.test(out) && !/oZYXWVUTSRQ/.test(out), '裸 openid 必须脱敏');
  assert.ok(/<openid>/.test(out), '应留占位符表明此处曾有 openid');
  assert.ok(/owner mismatch/.test(out), '非敏感语义必须保留');
}

function testRedactUrlQueryAndNumbers() {
  const url = EL.redact('GET https://api.example.com/v1/x?token=abc123&sign=deadbeef failed');
  assert.ok(!/abc123/.test(url) && !/deadbeef/.test(url), 'query 值（token/签名）必须脱敏');
  assert.ok(/token=/.test(url) && /api\.example\.com/.test(url), '参数名与主机名保留，够定位是哪个接口');

  assert.ok(!/13800138000/.test(EL.redact('phone 13800138000')), '手机号必须脱敏');
  assert.ok(!/123456789012345678/.test(EL.redact('order 123456789012345678')), '长数字串必须脱敏');
  // 短数字是错误码/计数，不该被误伤
  assert.ok(/87014/.test(EL.redact('errCode 87014')), '错误码不应被误脱敏');
}

function testRedactNonString() {
  assert.strictEqual(EL.redact(null), '');
  assert.strictEqual(EL.redact(undefined), '');
  assert.strictEqual(EL.redact(123), '123');
}

async function testExtraIsRedactedAndTyped() {
  const db = makeDb();
  await EL.write(db, {
    openid: 'oA', type: 'book_count_drift',
    msg: 'x',
    extra: { bookId: 'b1', delta: -2, source: 'delWrong', note: 'owner oABCDEFGHIJKLMNOPQRSTUVWXYZ1', skip: null }
  });
  const row = db.rows[0];
  assert.strictEqual(row.bookId, 'b1');
  assert.strictEqual(row.delta, -2, '数字字段原样保留（要能聚合）');
  assert.ok(!/oABCDEFGHIJ/.test(row.note), 'extra 里的字符串同样要过脱敏');
  assert.ok(!('skip' in row), 'null 字段不写入');
}

async function testMsgTruncated() {
  const db = makeDb();
  await EL.write(db, { type: 'x', msg: 'y'.repeat(5000) });
  assert.strictEqual(db.rows[0].msg.length, 200, 'msg 需截断，避免单条日志撑爆文档');
}

async function testNeverThrows() {
  // 日志失败不能反过来把业务打挂
  assert.strictEqual(await EL.write(makeDb({ fail: true }), { type: 'x', msg: 'm' }), false);
  assert.strictEqual(await EL.write(null, { type: 'x' }), false, '无 db 时静默返回 false');
  assert.strictEqual(await EL.write(makeDb(), {}), false, '无 type 时不写');
}

(async () => {
  await testWritesTtl();
  testRedactFileId();
  testRedactOpenid();
  testRedactUrlQueryAndNumbers();
  testRedactNonString();
  await testExtraIsRedactedAndTyped();
  await testMsgTruncated();
  await testNeverThrows();
  console.log('error-log redact + ttl ok');
})().catch(e => { console.error(e); process.exit(1); });
