// 云函数公共工具（通过 file:../common 在各云函数中引用）
const cloud = require('wx-server-sdk');

let inited = false;

function init() {
  if (!inited) {
    cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
    inited = true;
  }
  return cloud;
}

function getOpenid() {
  return cloud.getWXContext().OPENID || '';
}

function ok(data = {}) {
  return { ok: true, ...data };
}

function fail(msg = '操作失败', extra = {}) {
  return { ok: false, msg, ...extra };
}

async function checkOwner(collection, docId, openid) {
  if (!openid) return false;
  const db = cloud.database();
  try {
    const d = await db.collection(collection).doc(docId).get();
    return d.data && d.data._openid === openid;
  } catch (e) {
    return false;
  }
}

module.exports = { cloud, init, getOpenid, ok, fail, checkOwner };
