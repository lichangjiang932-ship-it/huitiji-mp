// env-gates-safe-default.test.js
// 守护两个安全绕过开关的"默认关闭"模式不被破坏：
//   TEXT_SEC_ALLOW_RISKY — 内容安全命中风险词时放行（text-sec.js）
//   ALLOW_MOCK_CONFIRM   — VIP 订单走 mock 白送通道（vipOrder/index.js）
// 两者都是产品决策（保留体验版路径），但生产环境必须关闭。
// 本测试做静态源码扫描：确认开关是"显式 === '1' 才开启"（默认关），而非"默认开"。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const read = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');

(async () => {
  // —— TEXT_SEC_ALLOW_RISKY：命中风险词时，只有显式 === '1' 才放行，否则 fail-close ——
  const textSec = read('../cloudfunctions/common/lib/text-sec.js');
  assert.ok(
    /TEXT_SEC_ALLOW_RISKY\s*===\s*['"]1['"]/.test(textSec),
    'TEXT_SEC_ALLOW_RISKY 应使用 === "1" 显式 opt-in（默认关闭）'
  );
  // 确认未走 !== '1' 反向逻辑（那意味着默认放行风险内容）
  assert.ok(
    !/TEXT_SEC_ALLOW_RISKY\s*!==\s*['"]1['"]/.test(textSec),
    'TEXT_SEC_ALLOW_RISKY 不能用 !== "1"（那会默认放行风险内容）'
  );
  // 2026-07 加固：光有变量还不够，必须同时是非生产 NODE_ENV 才生效（线上误配也放不开）
  assert.ok(
    /NODE_ENV/.test(textSec) && /development/.test(textSec) && /'test'|"test"/.test(textSec),
    'TEXT_SEC_ALLOW_RISKY 后门必须再受 NODE_ENV(development/test) 约束'
  );
  // 行为验证：即使变量开着，生产环境也不得放行
  const TS = require('../cloudfunctions/common/lib/text-sec.js');
  const savedRisky = process.env.TEXT_SEC_ALLOW_RISKY;
  const savedNodeEnv = process.env.NODE_ENV;
  try {
    process.env.TEXT_SEC_ALLOW_RISKY = '1';
    process.env.NODE_ENV = 'production';
    assert.strictEqual(TS._allowRiskyBypass(), false, '生产环境后门必须恒失效');
    delete process.env.NODE_ENV;
    assert.strictEqual(TS._allowRiskyBypass(), false, 'NODE_ENV 未设（线上默认）时后门必须失效');
    process.env.NODE_ENV = 'test';
    assert.strictEqual(TS._allowRiskyBypass(), true, '非生产且显式 opt-in 时后门可用');
    delete process.env.TEXT_SEC_ALLOW_RISKY;
    assert.strictEqual(TS._allowRiskyBypass(), false, '未 opt-in 时默认关闭');
  } finally {
    if (savedRisky === undefined) delete process.env.TEXT_SEC_ALLOW_RISKY;
    else process.env.TEXT_SEC_ALLOW_RISKY = savedRisky;
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
  }

  // —— ALLOW_MOCK_CONFIRM：默认拒绝 mock confirm，只有显式 === '1' 才走白送通道 ——
  const vipOrder = read('../cloudfunctions/vipOrder/index.js');
  assert.ok(
    /ALLOW_MOCK_CONFIRM\s*!==\s*['"]1['"]/.test(vipOrder),
    'ALLOW_MOCK_CONFIRM 应使用 !== "1" 默认拒绝 mock（只有显式设 1 才开）'
  );
  // 确认 mock 路径有 INTENTIONAL 标注
  assert.ok(
    /INTENTIONAL/i.test(vipOrder),
    'ALLOW_MOCK_CONFIRM mock 路径应有 INTENTIONAL 标注（产品决策保留）'
  );

  // —— 同步副本一致性：_shared/text-sec.js 与 common/lib/text-sec.js 应一致 ——
  const sharedTextSec = read('../cloudfunctions/aiAnalyzeWrong/_shared/text-sec.js');
  assert.ok(
    /TEXT_SEC_ALLOW_RISKY\s*===\s*['"]1['"]/.test(sharedTextSec),
    '_shared/text-sec.js 同步副本也应保持 === "1" 模式'
  );

  console.log('env-gates-safe-default ok');
})().catch((e) => { console.error(e); process.exit(1); });
