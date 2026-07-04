// utils/cloud.js - 云能力薄封装
const app = getApp();
const { reportLocal } = require('./error.js');

function hasPrivacyConsent() {
  return !!(app && app.globalData && app.globalData.privacyAgreed === true);
}

function privacyError() {
  const err = new Error('请先阅读并同意隐私协议');
  err.code = 'privacy_required';
  return err;
}

function assertPrivacy() {
  if (!hasPrivacyConsent()) throw privacyError();
}

// ⚠️ 契约：超时**静默 resolve falsy，绝不 reject**（仅隐私未同意才 reject）。
// 全项目 ~10 处「裸 await C.ready()」（wrong/book/detail/print/method/analysis/search/
// subject-list/change-cover…）写在 try 之外，靠后续云查询各自的 catch 走本地降级；
// 若此处超时改抛错，这些页面会在弱网下卡死 loading、本地降级永不执行，
// analysis 还会因 _fetching 锁未释放而永久失效（2026-06-11 外部修改引入过此回归，勿重蹈）。
function ready() {
  if (!hasPrivacyConsent()) return Promise.reject(privacyError());
  return new Promise((resolve) => {
    if (app.globalData.cloudReady) return resolve(true);
    let n = 0;
    const t = setInterval(() => {
      if (app.globalData.cloudReady) {
        clearInterval(t);
        resolve(true);
      } else if (++n > 30) {
        clearInterval(t);
        resolve(app.globalData.cloudReady);
      }
    }, 100);
  });
}

// 等 openid 拉到（quickstart 的异步），最多 3s。
// 同上契约：超时 resolve('')——uploadImage 依赖空串走 openid_required 友好报错，勿改 reject。
function readyOpenid() {
  return new Promise((resolve) => {
    if (app.globalData.openid) return resolve(app.globalData.openid);
    let n = 0;
    const t = setInterval(() => {
      if (app.globalData.openid) {
        clearInterval(t);
        resolve(app.globalData.openid);
      } else if (++n > 30) {
        clearInterval(t);
        resolve(app.globalData.openid || '');
      }
    }, 100);
  });
}

const db = () => {
  assertPrivacy();
  return wx.cloud.database();
};
const _ = () => {
  assertPrivacy();
  return wx.cloud.database().command;
};

async function call(name, data = {}) {
  const r = await callRaw(name, data);
  return r && r.result;
}

async function callRaw(name, data = {}) {
  assertPrivacy();
  await ready();
  // P3: 伪 oid (local_xxx) 严禁调云，避免数据丢掉后恢复不了
  const app = getApp();
  const oid = (app && app.globalData && app.globalData.openid) || '';
  if (oid && /^local_/.test(oid)) {
    const err = new Error('访客身份不能执行此操作，请重新登录');
    err.code = 'guest_blocked';
    throw err;
  }
  try {
    return await wx.cloud.callFunction({ name, data });
  } catch (e) {
    reportLocal('call:' + name, e);
    throw e;
  }
}

async function uploadImage(tempFilePath, prefix = 'wrong') {
  assertPrivacy();
  await ready();
  // 路径带 openid 片段，供后端 addWrong/eraseHandwriting 做归属校验
  // 首次冷启动 quickstart 还没返回时等一等
  const oid = await readyOpenid();
  if (!oid) {
    const err = new Error('云登录未完成，无法上传到云端，请稍后重试或重新登录');
    err.code = 'openid_required';
    reportLocal('upload:openid:' + prefix, err);
    throw err;
  }
  const cloudPath = `${prefix}/${oid}/${Date.now()}-${Math.random().toString(36).slice(2,8)}.jpg`;
  // 上传前把 EXIF 方向烘焙进像素（竖拍照片常横躺）。normalizeOrientation 内部 fail-open：
  // 读不到方向/已正立/任何异常都原样返回入参，绝不阻断上传。一处纠正覆盖所有拍图入口。
  try {
    tempFilePath = await require('./image-orient.js').normalizeOrientation(tempFilePath);
  } catch (_) { /* fail-open：纠正是增强，失败仍用原图上传 */ }
  try {
    const r = await wx.cloud.uploadFile({ cloudPath, filePath: tempFilePath });
    return r.fileID;
  } catch (e) {
    reportLocal('upload:' + prefix, e);
    throw e;
  }
}

// 分页拉全表 (小程序端 db 单次 .get() 上限 20)
// query: db().collection('x').where(...).orderBy(...)
// 使用: await getAll(C.db().collection('wrongs').where({subject}).orderBy('createdAt','desc'), 500)
async function getAll(query, maxTotal = 500, pageSize = 20) {
  const all = [];
  let skip = 0;
  while (all.length < maxTotal) {
    const limit = Math.min(pageSize, maxTotal - all.length);
    const r = await query.skip(skip).limit(limit).get();
    const batch = r.data || [];
    all.push(...batch);
    if (batch.length < limit) break;
    skip += batch.length;
  }
  return all.slice(0, maxTotal);
}

// 规范化云 DB 日期字段，统一解决 [object Object] 渲染问题。
// 支持: JS Date / ISO 字符串 / Unix 毫秒数 / { $date: number }（云 SDK 服务端时间格式）
// 返回: { iso: 'yyyy-mm-ddT...Z', label: 'M月D日' }
//       无法解析时返回 { iso: '', label: '' }
function fmtDate(v) {
  if (!v) return { iso: '', label: '' };
  let ms;
  if (v instanceof Date)                          ms = v.getTime();
  else if (typeof v === 'number')                 ms = v;
  else if (typeof v === 'string')                 ms = new Date(v).getTime();
  else if (typeof v === 'object' && v.$date != null) ms = Number(v.$date);
  if (!ms || isNaN(ms)) return { iso: '', label: '' };
  const d = new Date(ms);
  const label = `${d.getMonth() + 1}月${d.getDate()}日`;
  return { iso: d.toISOString(), label };
}

module.exports = {
  ready, readyOpenid, db, _, call, callRaw, uploadImage, getAll, fmtDate,
  hasPrivacyConsent, privacyError
};
