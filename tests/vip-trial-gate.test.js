// vip-trial-gate.test.js · 全功能 VIP 门禁 + 3 天免费试用守门（2026-06-12 商业模式）
// ① vip-gate 判定逻辑（mock db）② 云函数覆盖面静态断言 ③ 试用期生命周期（建档/回填/墓碑）
// ④ 前端拦截与试用 UI 契约
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }

const DAY = 24 * 60 * 60 * 1000;

// mockDb(userDoc, opts)：userDoc=null 模拟 doc 不存在；opts.tombstone 模拟 consent_tombstones 命中。
// doc 不存在时支持 ensureUser 建档（add 后重读返回新档），用于验证 gate 缺档建档逻辑。
function mockDb(userDoc, opts = {}) {
  let added = null;
  return {
    _getAdded: () => added,
    serverDate: () => new Date(),
    collection(name) {
      return {
        where() {
          return { limit() { return { get: async () => {
            if (name === 'consent_tombstones') return { data: opts.tombstone ? [opts.tombstone] : [] };
            if (added) return { data: [added] };
            return { data: userDoc ? [userDoc] : [] };
          } }; } };
        },
        add: async ({ data }) => { added = { ...data, _id: 'NEW_U' }; return { _id: 'NEW_U' }; },
        doc() { return { update: async () => ({ stats: { updated: 1 } }) }; }
      };
    }
  };
}

(async () => {
  delete process.env.VIP_GATE_DISABLED;
  const gate = require('../cloudfunctions/common/lib/vip-gate.js');
  assert.strictEqual(gate.TRIAL_DAYS, 3, '试用期 3 天');

  // —— ① 判定逻辑 ——
  // VIP 有效 → 放行
  let g = await gate.requireVipOrTrial(mockDb({ vip: true, vipExpireAt: new Date(Date.now() + DAY) }), 'U1');
  assert.strictEqual(g, null, 'VIP 有效应放行');
  // 试用期内 → 放行
  g = await gate.requireVipOrTrial(mockDb({ vip: false, trialEndAt: new Date(Date.now() + DAY) }), 'U1');
  assert.strictEqual(g, null, '试用期内应放行');
  // 双过期 → 拦截 vip_required
  g = await gate.requireVipOrTrial(mockDb({
    vip: true, vipExpireAt: new Date(Date.now() - DAY),
    trialEndAt: new Date(Date.now() - DAY), createdAt: new Date(Date.now() - 10 * DAY)
  }), 'U1');
  assert.ok(g && g.ok === false && g.code === 'vip_required', '试用+VIP 双过期应拦 vip_required');
  assert.ok(g.trialExpired, '应带 trialExpired 标记');
  // trialEndAt 缺失 → 按 createdAt+3 天估算
  g = await gate.requireVipOrTrial(mockDb({ vip: false, createdAt: new Date(Date.now() - 10 * DAY) }), 'U1');
  assert.ok(g && g.code === 'vip_required', 'createdAt 10 天前且无 trialEndAt 应过期');
  g = await gate.requireVipOrTrial(mockDb({ vip: false, createdAt: new Date(Date.now() - 1 * DAY) }), 'U1');
  assert.strictEqual(g, null, 'createdAt 1 天前且无 trialEndAt 应仍在试用');
  // P1 修复：users doc 缺失（新用户没先调 quickstart / 攻击者直调云函数）→ gate 自己建档发
  // 3 天试用再判定，放行；但 doc 已被建立（不再是"永久放行白嫖口"）
  const dbNew = mockDb(null);
  g = await gate.requireVipOrTrial(dbNew, 'U1');
  assert.strictEqual(g, null, '缺档新用户应建档发试用后放行');
  assert.ok(dbNew._getAdded() && dbNew._getAdded().trialEndAt, 'gate 缺档时必须建档并写 trialEndAt（堵永久放行）');
  // P1 修复：缺档但墓碑有过期 trialEndAt（注销重建白嫖）→ 建档恢复过期值 → 拦 vip_required
  const expiredTomb = { _openid: 'U1', trialEndAt: new Date(Date.now() - 5 * DAY) };
  g = await gate.requireVipOrTrial(mockDb(null, { tombstone: expiredTomb }), 'U1');
  assert.ok(g && g.code === 'vip_required', '注销重建（墓碑试用已过期）应建档后拦截，不重发试用');
  // codex-audit #4: 档案存在但两个时间字段都缺（异常档案）→ 按过期，不给永久试用后门
  g = await gate.requireVipOrTrial(mockDb({ vip: false }), 'U1');
  assert.ok(g && g.code === 'vip_required', '异常档案（无 trialEndAt/createdAt）应按试用过期');
  // codex-audit #4: DB 读取失败 → fail-closed（可重试错误，而非放行也非误导购买）
  const throwingDb = { collection() { return { where() { return { limit() { return { get: async () => { throw new Error('db down'); } }; } }; } }; } };
  g = await gate.requireVipOrTrial(throwingDb, 'U1');
  assert.ok(g && g.code === 'access_check_failed', 'DB 读失败应 fail-closed 返回 access_check_failed');
  // 急停开关
  process.env.VIP_GATE_DISABLED = '1';
  g = await gate.requireVipOrTrial(mockDb({ vip: false, trialEndAt: new Date(Date.now() - DAY) }), 'U1');
  assert.strictEqual(g, null, 'VIP_GATE_DISABLED=1 应全放行');
  delete process.env.VIP_GATE_DISABLED;

  // —— ② 云函数覆盖面（gated：功能性写入/生成/AI/搜索）——
  const GATED = ['addWrong', 'updateWrong', 'updateWrongMany', 'moveWrong', 'composeAndSave',
    'generatePaper', 'eraseHandwriting', 'searchWrongs', 'aiAnalyzeWrong', 'bookOps'];
  for (const fn of GATED) {
    const src = read(`cloudfunctions/${fn}/index.js`);
    assert.ok(/requireVipOrTrial/.test(src), `${fn} 应接入 vip-gate`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'cloudfunctions', fn, '_shared', 'vip-gate.js')),
      `${fn}/_shared/vip-gate.js 应已 npm run sync`);
    // codex-audit #2 回归：db 声明必须在门禁调用之前（eraseHandwriting 曾因函数内声明 TDZ 崩溃）
    const dbIdx = src.indexOf('const db = cloud.database()');
    assert.ok(dbIdx >= 0 && dbIdx < src.indexOf('requireVipOrTrial'),
      `${fn} 的 const db 必须声明在 requireVipOrTrial 之前（TDZ）`);
  }
  // codex-audit #3: 道具管理 op 必须挂管理员白名单
  const voSrc = read('cloudfunctions/vipOrder/index.js');
  assert.ok(voSrc.indexOf('XPAY_GOODS_ADMINS') >= 0
    && voSrc.indexOf('XPAY_GOODS_ADMINS') < voSrc.indexOf('start_upload_goods'),
    'goodsCheck/goodsSetup 必须在调用 xpay 道具接口前过 XPAY_GOODS_ADMINS 白名单');
  // bookOps 仅拦功能 op，删除/读保持免费
  const bookOps = read('cloudfunctions/bookOps/index.js');
  assert.ok(/op === 'add' \|\| op === 'rename' \|\| op === 'reorder'/.test(bookOps),
    'bookOps 仅 add/rename/reorder 过闸（del/syncCount/读免费）');
  // aiAnalyzeWrong 闸在 op 分发之前（覆盖 reviewPlan/practice）
  const ai = read('cloudfunctions/aiAnalyzeWrong/index.js');
  assert.ok(ai.indexOf('requireVipOrTrial') < ai.indexOf("event.op === 'reviewPlan'"),
    'aiAnalyzeWrong 门禁必须在 reviewPlan/practice 分发之前');
  // 永远免费的不应接闸
  for (const fn of ['delWrong', 'delPaper', 'listMine', 'markRead', 'syncStreak', 'setProfile', 'deleteAccount']) {
    const src = read(`cloudfunctions/${fn}/index.js`);
    assert.ok(!/requireVipOrTrial/.test(src), `${fn} 属永远免费（查看/删除/注销/同步），不应过闸`);
  }

  // —— ③ 试用期生命周期 ——
  // 建档墓碑恢复逻辑已收敛到 _shared/ensure-user（P1-A 单一入口），quickstart 委托建档。
  const qs = read('cloudfunctions/quickstart/index.js');
  assert.ok(/ensureUser\(db, openid/.test(qs),
    'quickstart 建档应委托 ensure-user 单一入口（含墓碑 trialEndAt 恢复）');
  const eu = read('cloudfunctions/common/lib/ensure-user.js');
  assert.ok(/trialEndAt: tomb\.trialEndAt \|\| new Date\(Date\.now\(\) \+ TRIAL_MS\)/.test(eu),
    'ensure-user 建档应写 trialEndAt（优先墓碑恢复）');
  assert.ok(/consent_tombstones/.test(eu) && /t\.trialEndAt/.test(eu),
    'ensure-user 应从墓碑恢复 trialEndAt（防注销重置试用）');
  assert.ok(/access:/.test(qs) && /allowed: vipActive \|\| trialActive/.test(qs),
    'quickstart 应返回 access 访问态');
  const da = read('cloudfunctions/deleteAccount/index.js');
  assert.ok(/tombstoneTrialEndAt/.test(da) && /trialEndAt = tombstoneTrialEndAt/.test(da.replace(/tombData\.trialEndAt/, 'trialEndAt')),
    'deleteAccount 墓碑应携带 trialEndAt');
  const vo = read('cloudfunctions/vipOrder/index.js');
  assert.ok(/trialActive/.test(vo) && /allowed: isVip \|\| trialActive/.test(vo),
    'vipOrder status 应返回 trialActive/allowed');

  // —— ④ 前端契约 ——
  const access = read('miniprogram/utils/access.js');
  assert.ok(/ensureAccess/.test(access) && /trialDaysLeft/.test(access), 'access.js 应导出 ensureAccess/trialDaysLeft');
  assert.ok(/已保存的错题仍可随时查看/.test(access), '拦截弹窗应说明数据不丢（合规&安抚）');
  // 必须登录才能使用全部功能：ensureAccess 先过登录闸门，再判会员/试用
  assert.ok(/ensureLoggedIn/.test(access) && /user\.loggedIn/.test(access), 'access.js 应有登录闸门 ensureLoggedIn');
  assert.ok(/if \(!ensureLoggedIn\(\)\) return false;/.test(access), 'ensureAccess 应先过登录闸门再判会员/试用');
  // 开通会员后「我的」页 VIP 卡片显示到期日期+时间
  const profileJs = read('miniprogram/pages/profile/profile.js');
  assert.ok(/_buildVipCard/.test(profileJs) && /会员有效期至/.test(profileJs),
    'profile 应展示会员到期时间（开通后显示日期+时间）');
  const vc = read('miniprogram/utils/vip-cache.js');
  assert.ok(/getAccessQuick/.test(vc) && /primeFromQuickstart/.test(vc), 'vip-cache 应承载访问态');
  assert.ok(/allowed: true, fresh: false/.test(vc), '缓存全无时前端放行（云端硬闸兜底，不误锁新用户）');
  const appJs = read('miniprogram/app.js');
  assert.ok(/primeFromQuickstart\(r\.result\.access\)/.test(appJs), 'app.js 应把 quickstart access 灌入缓存');
  // 入口拦截
  const ENTRIES = [
    ['miniprogram/pages/shoot/shoot.js', 1],
    ['miniprogram/pages/wrong/wrong.js', 1],
    ['miniprogram/pages/detail/detail.js', 2],   // aiAnalyze + genPractice
    ['miniprogram/packageTool/review-plan/review-plan.js', 1],
    ['miniprogram/packageTool/search/search.js', 1],
    ['miniprogram/packageMore/newbook/newbook.js', 1]
  ];
  for (const [p, n] of ENTRIES) {
    const src = read(p);
    const hits = (src.match(/Access\.ensureAccess\(\)/g) || []).length;
    assert.ok(hits >= n, `${p} 应有 ≥${n} 处 ensureAccess 拦截，实际 ${hits}`);
  }
  // home 试用横幅
  const homeJs = read('miniprogram/pages/home/home.js');
  assert.ok(/_accessBannerState/.test(homeJs) && /accessBanner/.test(homeJs), 'home 应有试用/过期横幅状态');
  const homeWxml = read('miniprogram/pages/home/home.wxml');
  assert.ok(/accessBanner === 'trial'/.test(homeWxml) && /accessBanner === 'expired'/.test(homeWxml),
    'home.wxml 应渲染试用倒计时与过期引导两态');
  // 会员服务协议
  const agr = read('miniprogram/packageHelp/agreement/agreement.js');
  assert.ok(/vip: \{/.test(agr) && /会员服务协议/.test(agr) && /3 天全部功能免费试用/.test(agr),
    'agreement 应含会员服务协议（试用条款）');
  const vipWxml = read('miniprogram/packageMore/vip/vip.wxml');
  assert.ok(/goAgreement/.test(vipWxml), 'vip 页《会员服务协议》应可点击');
  const errMsg = read('miniprogram/utils/err-msg.js');
  assert.ok(/vip_required:\s*'免费试用已结束/.test(errMsg), 'vip_required 文案应为试用+会员口径');

  console.log('vip trial gate ok');
})().catch((e) => { console.error(e); process.exit(1); });
