// setProfile: 写入 users 表中合规相关字段（ageGroup / aiConsent）
//
// 用于 P0-3 隐私协议确认后把本地决策同步上云，使 aiAnalyzeWrong 等云函数
// 在服务端也能强制 minor + aiConsent 闸门（防前端绕过）。
//
// 仅允许写白名单字段：ageGroup ∈ {adult, minor}，aiConsent ∈ {true, false}。
// 拒绝任何写 vip / vipExpireAt / openid 等敏感字段的请求。
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const ALLOWED_AGE = new Set(['adult', 'minor']);

exports.main = async (event) => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return { ok: false, code: 'unauthenticated', msg: '未登录' };
  // audit4-A: 接 account-guard。注销中用户不能再改 aiConsent / ageGroup，
  // 避免「注销前最后一刻重新打开 AI 同意」走告合规的跨状态场景。
  try { const { assertNotDeleting } = require('./_shared/account-guard'); await assertNotDeleting(db, openid); }
  catch (e) { return { ok:false, code:e.code || 'already_deleting', msg:'already_deleting' }; }

  // 先读当前 doc 用于 minor 锁 / aiConsent 锁判定
  const ur = await db.collection('users').where({ _openid: openid }).limit(1).get();
  const cur = (ur.data && ur.data[0]) || null;

  // P0-A: 三视角 audit——即使 users doc 中 ageGroup 不是 minor（例如刚被 quickstart
  // 重建的空 doc），只要 consent_tombstones 留过 minor 墓碑，setProfile(adult)
  // 必须拒绝。这条防御独立于 quickstart 的恢复逻辑，是双保险。
  let tombMinor = false;
  try {
    const tomb = await db.collection('consent_tombstones')
      .where({ _openid: openid }).limit(1).get();
    if (tomb.data && tomb.data[0] && tomb.data[0].ageGroup === 'minor') {
      tombMinor = true;
    }
  } catch (_) {}

  const patch = {};
  const auditFrom = {};
  const auditTo = {};
  if (event && typeof event.ageGroup === 'string' && ALLOWED_AGE.has(event.ageGroup)) {
    // P0-3: minor 是不可逆决策——一旦标过 minor，不允许前端把它翻回 adult
    // 绕过 AI 同意闸门。改 adult 必须走人工申诉/客服流程（这里直接拒绝）。
    if (cur && cur.ageGroup === 'minor' && event.ageGroup === 'adult') {
      return { ok: false, code: 'minor_locked', detail: '未成年人组别不可自行修改' };
    }
    // P0-A: 注销墓碑兜底——只要历史上注销过 minor，无论当前 doc 是什么状态都拒翻。
    if (tombMinor && event.ageGroup === 'adult') {
      return { ok: false, code: 'minor_locked', detail: '未成年人组别不可自行修改' };
    }
    if (!cur || cur.ageGroup !== event.ageGroup) {
      auditFrom.ageGroup = cur ? cur.ageGroup : null;
      auditTo.ageGroup = event.ageGroup;
      patch.ageGroup = event.ageGroup;
    }
  }
  if (event && typeof event.aiConsent === 'boolean') {
    // P0-3: aiConsent false→true 也不允许前端直翻——授权重新打开必须走显式重确认流程
    // （前端弹监护人确认窗后调专用入口，不走此接口）。撤销 true→false 始终允许。
    if (cur && cur.aiConsent === false && event.aiConsent === true) {
      return { ok: false, code: 'consent_locked', detail: 'AI 授权不可自行重新打开，需重新确认' };
    }
    if (!cur || cur.aiConsent !== event.aiConsent) {
      auditFrom.aiConsent = cur ? cur.aiConsent : null;
      auditTo.aiConsent = event.aiConsent;
      patch.aiConsent = event.aiConsent;
    }
  }
  if (event && typeof event.policyVersion === 'number' && event.policyVersion > 0 && event.policyVersion < 1000) {
    patch.policyVersion = event.policyVersion;
  }
  // P4-3/D7: hintDismissed 云端存储，床面提示横幅关闭状态跨设备同步；settings 可重新打开
  if (event && typeof event.hintDismissed === 'boolean') {
    patch.hintDismissed = event.hintDismissed;
  }
  if (Object.keys(patch).length === 0) return { ok: false, code: 'no_valid_field' };
  patch.updatedAt = db.serverDate();

  // 落 audit 到 consentHistory（append）。only when ageGroup/aiConsent 实际变化才记。
  const _ = db.command;
  const auditEntry = (Object.keys(auditTo).length > 0)
    ? { from: auditFrom, to: auditTo, at: Date.now() }
    : null;

  if (cur) {
    const upd = { data: { ...patch } };
    if (auditEntry) upd.data.consentHistory = _.push([auditEntry]);
    await db.collection('users').doc(cur._id).update(upd);
  } else {
    const addData = { _openid: openid, vip: false, createdAt: db.serverDate(), ...patch };
    if (auditEntry) addData.consentHistory = [auditEntry];
    await db.collection('users').add({ data: addData });
  }
  return { ok: true, patch };
};
