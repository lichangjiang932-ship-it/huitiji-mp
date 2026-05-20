// utils/cloud.js - 云能力薄封装
const app = getApp();
const { reportLocal } = require('./error.js');

function ready() {
  return new Promise((resolve) => {
    if (app.globalData.cloudReady) return resolve(true);
    let n = 0;
    const t = setInterval(() => {
      if (app.globalData.cloudReady || ++n > 30) {
        clearInterval(t);
        resolve(app.globalData.cloudReady);
      }
    }, 100);
  });
}

// 等 openid 拉到（quickstart 的异步），最多 3s
function readyOpenid() {
  return new Promise((resolve) => {
    if (app.globalData.openid) return resolve(app.globalData.openid);
    let n = 0;
    const t = setInterval(() => {
      if (app.globalData.openid || ++n > 30) {
        clearInterval(t);
        resolve(app.globalData.openid || '');
      }
    }, 100);
  });
}

const db = () => wx.cloud.database();
const _ = () => wx.cloud.database().command;

async function call(name, data = {}) {
  const r = await callRaw(name, data);
  return r && r.result;
}

async function callRaw(name, data = {}) {
  await ready();
  // P3: 伪 oid (local_xxx) 严禁调云，避免数据丢掉后恢复不了
  const app = getApp();
  const oid = (app && app.globalData && app.globalData.openid) || '';
  if (oid && /^local_/.test(oid)) {
    const err = new Error('访客身份不能执行此操作，请重新登录');
    err.code = 'GUEST_BLOCK';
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
  await ready();
  // 路径带 openid 片段，供后端 addWrong/eraseHandwriting 做归属校验
  // 首次冷启动 quickstart 还没返回时等一等
  const oid = await readyOpenid();
  if (!oid) {
    const err = new Error('云登录未完成，无法上传到云端，请稍后重试或重新登录');
    err.code = 'OPENID_REQUIRED';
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

module.exports = { ready, readyOpenid, db, _, call, callRaw, uploadImage, getAll };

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
