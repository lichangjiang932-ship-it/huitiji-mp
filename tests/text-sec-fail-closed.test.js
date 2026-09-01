// tests/text-sec-fail-closed.test.js
// 行为测试：common/lib/text-sec.js 的 check()。
// 2026-07 决策：写入路径（addWrong / updateWrong / composeAndSave）改 fail-closed ——
// 平台抖动或未开通时宁可拒这次写入，也不让未审文本落库。
// 同时收紧 TEXT_SEC_ALLOW_RISKY 后门：生产环境恒失效（另见 env-gates-safe-default.test.js）。
const assert = require('assert');
const path = require('path');

const TS = require(path.join(__dirname, '..', 'cloudfunctions', 'common', 'lib', 'text-sec.js'));

const cloudWith = (impl) => ({ openapi: { security: { msgSecCheck: impl } } });
const PASS = cloudWith(async () => ({ errCode: 0 }));
const RISKY = cloudWith(async () => { const e = new Error('risky content'); e.errCode = 87014; throw e; });
const JITTER = cloudWith(async () => { const e = new Error('ESOCKETTIMEDOUT'); e.errCode = -1; throw e; });

function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  for (const k of Object.keys(vars)) {
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  return Promise.resolve().then(fn).finally(() => {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
}

async function testEmptyTextPasses() {
  assert.deepStrictEqual(await TS.check(PASS, 'oA', ''), { ok: true });
  assert.deepStrictEqual(await TS.check(PASS, 'oA', null, { failClosed: true }), { ok: true });
}

async function testCleanTextPasses() {
  const r = await TS.check(PASS, 'oA', '期中复习卷', { failClosed: true });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.checkedChunks, 1);
}

async function testRiskyAlwaysBlocked() {
  // 风险词不分 failClosed，一律拒
  for (const opts of [undefined, { failClosed: true }]) {
    const r = await TS.check(RISKY, 'oA', '违规内容', opts);
    assert.strictEqual(r.ok, false, '命中风险词必须拒');
    assert.strictEqual(r.code, 'content_blocked');
    assert.strictEqual(r.reason, 'risky');
  }
}

async function testJitterFailClosedVsOpen() {
  const open = await TS.check(JITTER, 'oA', '正常文本');
  assert.strictEqual(open.ok, true, '未标 failClosed 的读路径仍 fail-open');
  assert.strictEqual(open._skipped, 'sdk_error');

  const closed = await TS.check(JITTER, 'oA', '正常文本', { failClosed: true });
  assert.strictEqual(closed.ok, false, '写入路径 SDK 抖动必须 fail-closed');
  assert.strictEqual(closed.code, 'content_blocked');
  assert.strictEqual(closed.reason, 'sdk_error');
}

async function testNoSdk() {
  const noSdk = {};
  const open = await TS.check(noSdk, 'oA', '文本');
  assert.strictEqual(open.ok, true);
  assert.strictEqual(open._skipped, 'no_sdk');

  await withEnv({ TEXT_SEC_ALLOW_NO_SDK: undefined }, async () => {
    const r = await TS.check(noSdk, 'oA', '文本', { failClosed: true });
    assert.strictEqual(r.ok, false, '未开通 msgSecCheck 时写入路径默认拒');
    assert.strictEqual(r.reason, 'sec_not_enabled');
  });

  // 过渡开关：小程序尚未开通接口时可临时放行，只影响 sec_not_enabled
  await withEnv({ TEXT_SEC_ALLOW_NO_SDK: '1' }, async () => {
    const r = await TS.check(noSdk, 'oA', '文本', { failClosed: true });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r._skipped, 'no_sdk_allowed');
    // 但它救不了风险词和 SDK 抖动
    assert.strictEqual((await TS.check(RISKY, 'oA', 'x', { failClosed: true })).ok, false,
      'ALLOW_NO_SDK 不得放过风险内容');
    assert.strictEqual((await TS.check(JITTER, 'oA', 'x', { failClosed: true })).ok, false,
      'ALLOW_NO_SDK 不得放过 SDK 抖动');
  });
}

async function testRiskyBypassOnlyNonProd() {
  await withEnv({ TEXT_SEC_ALLOW_RISKY: '1', NODE_ENV: 'production' }, async () => {
    assert.strictEqual((await TS.check(RISKY, 'oA', 'x', { failClosed: true })).ok, false,
      '生产环境即使误配 TEXT_SEC_ALLOW_RISKY=1 也必须拒');
  });
  await withEnv({ TEXT_SEC_ALLOW_RISKY: '1', NODE_ENV: undefined }, async () => {
    assert.strictEqual((await TS.check(RISKY, 'oA', 'x', { failClosed: true })).ok, false,
      'NODE_ENV 未设（云函数线上默认）时后门必须失效');
  });
  await withEnv({ TEXT_SEC_ALLOW_RISKY: '1', NODE_ENV: 'development' }, async () => {
    assert.strictEqual((await TS.check(RISKY, 'oA', 'x', { failClosed: true })).ok, true,
      '本地开发显式 opt-in 时后门可用');
  });
}

async function testChunking() {
  // 长文本由本模块按 2500 字符分块，调用方不得预先截断
  const seen = [];
  const cloud = cloudWith(async ({ content }) => { seen.push(content); return {}; });
  const long = 'a'.repeat(6000);
  const r = await TS.check(cloud, 'oA', long, { failClosed: true });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(seen.length, 3, '6000 字应切成 3 块');
  assert.strictEqual(seen.join('').length, 6000, '分块必须无损覆盖全文，不能丢尾巴');
}

async function testOpenidPassedThrough() {
  let got = null;
  const cloud = cloudWith(async (args) => { got = args; return {}; });
  await TS.check(cloud, 'oUSER1', 'hi', { failClosed: true });
  assert.strictEqual(got.openid, 'oUSER1');
  assert.strictEqual(got.version, 2);
  assert.strictEqual(got.scene, 1);
}

(async () => {
  await testEmptyTextPasses();
  await testCleanTextPasses();
  await testRiskyAlwaysBlocked();
  await testJitterFailClosedVsOpen();
  await testNoSdk();
  await testRiskyBypassOnlyNonProd();
  await testChunking();
  await testOpenidPassedThrough();
  console.log('text-sec fail-closed ok');
})().catch(e => { console.error(e); process.exit(1); });
