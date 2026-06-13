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

function ready() {
  if (!hasPrivacyConsent()) return Promise.reject(privacyError());
  return new Promise((resolve, reject) => {
    if (app.globalData.cloudReady) return resolve(true);
    let n = 0;
    const t = setInterval(() => {
      if (app.globalData.cloudReady) {
        clearInterval(t);
        resolve(true);
      } else if (++n > 30) {
        clearInterval(t);
        reject(new Error('cloud_init_timeout'));
      }
    }, 100);
  });
}

// 等 openid 拉到（quickstart 的异步），最多 3s
function readyOpenid() {
  return new Promise((resolve, reject) => {
    if (app.globalData.openid) return resolve(app.globalData.openid);
    let n = 0;
    const t = setInterval(() => {
      if (app.globalData.openid) {
        clearInterval(t);
        resolve(app.globalData.openid);
      } else if (++n > 30) {
        clearInterval(t);
        reject(new Error('openid_fetch_timeout'));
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
