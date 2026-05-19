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

const db = () => wx.cloud.database();
const _ = () => wx.cloud.database().command;

async function call(name, data = {}) {
  const r = await callRaw(name, data);
  return r && r.result;
}

async function callRaw(name, data = {}) {
  await ready();
  try {
    return await wx.cloud.callFunction({ name, data });
  } catch (e) {
    reportLocal('call:' + name, e);
    throw e;
  }
}

async function uploadImage(tempFilePath, prefix = 'wrong') {
  await ready();
  const cloudPath = `${prefix}/${Date.now()}-${Math.random().toString(36).slice(2,8)}.jpg`;
  try {
    const r = await wx.cloud.uploadFile({ cloudPath, filePath: tempFilePath });
    return r.fileID;
  } catch (e) {
    reportLocal('upload:' + prefix, e);
    throw e;
  }
}

module.exports = { ready, db, _, call, callRaw, uploadImage, getAll };

// 分页拉全表 (小程序端 db 单次 .get() 上限 20)
// query: db().collection('x').where(...).orderBy(...)
// 使用: await getAll(C.db().collection('wrongs').where({subject}).orderBy('createdAt','desc'), 500)
async function getAll(query, maxTotal = 500, pageSize = 20) {
  const all = [];
  let skip = 0;
  const concurrency = 5; // 小程序并发请求上限 10，留余量
  while (all.length < maxTotal) {
    const need = Math.min(concurrency, Math.ceil((maxTotal - all.length) / pageSize));
    const promises = [];
    for (let i = 0; i < need; i++) {
      promises.push(query.skip(skip + i * pageSize).limit(pageSize).get());
    }
    const results = await Promise.all(promises);
    let hitEnd = false;
    for (const r of results) {
      const batch = r.data || [];
      all.push(...batch);
      if (batch.length < pageSize) hitEnd = true;
    }
    if (hitEnd) break;
    skip += need * pageSize;
  }
  return all.slice(0, maxTotal);
}
