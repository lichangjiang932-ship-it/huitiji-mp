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

// 契约：超时静默 resolve falsy，绝不 reject（仅隐私未同意才 reject）。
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

// ===== 三态云可用性（audit: C.ready 三态契约） =====
// ready() 的 boolean 返回丢失了「为什么不可用」：调用方拿到 falsy 后无法区分
// 「超时/离线」与「隐私未同意」，只能盲目继续走 DB 调用，拿到的是 SDK 层错误，
// 各页降级文案因此不一致。
//
// 这里**不改** ready() 的既有契约（超时静默 resolve falsy，绝不 reject —— 见上方
// 注释与 tests/cloud-ready-contract.test.js，2026-06-11 改抛错导致过卡死回归），
// 而是**新增** readyState() / withCloud() 供调用方渐进迁移。
const CLOUD_READY = 'ready';
const CLOUD_OFFLINE = 'offline';
const CLOUD_PRIVACY_DENIED = 'privacy-denied';

// 三态版 ready：永不 reject，永不抛。返回 'ready' | 'offline' | 'privacy-denied'。
function readyState() {
  if (!hasPrivacyConsent()) return Promise.resolve(CLOUD_PRIVACY_DENIED);
  return ready().then(
    (ok) => (ok ? CLOUD_READY : CLOUD_OFFLINE),
    () => CLOUD_OFFLINE
  );
}

// 统一包装：云可用则跑 fn()，否则（或 fn 抛错）跑 localFallback(reason)。
// 契约要点——**绝不向调用方抛错**，因此不会让任何页面卡在 loading：
//   - 云不可用       → localFallback('offline' | 'privacy-denied')
//   - fn() 自身抛错  → localFallback('error', err)
//   - 无 localFallback → resolve(undefined)，调用方 finally 仍会执行
async function withCloud(fn, localFallback) {
  const fallback = (reason, err) => {
    if (typeof localFallback !== 'function') return undefined;
    return localFallback(reason, err);
  };
  const state = await readyState();
  if (state !== CLOUD_READY) return fallback(state);
  try {
    return await fn();
  } catch (e) {
    reportLocal('withCloud', e);
    return fallback('error', e);
  }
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

// 与 call() 的唯一区别：业务失败（result.ok === false）**抛错**而不是静默返回。
//
// 为什么需要它（2026-09 修复）：本项目的云函数失败一律 `return { ok:false, code }`，**不抛错**，
// 而 call() 只把 result 原样返回。于是「只 try/catch 不判 r.ok」的调用点会把业务拒绝当成成功——
// 已确认的实际后果：wrong.js / book.js / detail.js 四处删除与移动在云端拒删（限流 / 非本人 /
// 注销中 / 文件删除失败）时仍 toast「已删除 N 道」并当场从列表移除，用户下次进页看到题全部复活，
// 以为「删除功能坏了」；其中两处还承诺「联网后同步」，但项目里并不存在补偿队列。
//
// 用法：凡是「写入/删除/移动」这类不可撤销或需明确成败的操作，都走 callOk：
//   try { await C.callOk('delWrong', { ids }); } catch (e) { /* 真正的失败路径 */ }
// 读取类（list/status/plans）仍用 call()，失败走各自的本地降级分支。
async function callOk(name, data = {}) {
  const r = await call(name, data);
  if (!r || r.ok !== true) {
    const err = new Error((r && (r.msg || r.detail)) || `${name} 调用失败`);
    err.code = (r && r.code) || 'internal';
    err.result = r;
    throw err;
  }
  return r;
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

// 2026-09 死代码清理：原先这里还有 callDetached（启动云函数异步工作函数、不等结果），
// 是旧「异步 AI 任务 + 短轮询」链路的遗留——该链路已随两段式同步调用（utils/ai-solve.js）
// 下线（pollSolve 现在恒返 ai_pipeline_upgraded），全仓零调用方，已删除。
// 若将来真要启用异步云函数，注意它依赖目标函数 asyncRunEnable=true，且必须自建结果回收路径。

// P1-9（2026-09）：上传前压缩大图。原流程只做 EXIF 方向纠正，原图直传云存储，
// 列表页直渲原图 = 流量/内存双浪费，还拖慢后续 AI 读图。仅对宽 >1600 的图压缩
//（quality 80 / compressedWidth 1600，够 AI 识别与展示）；小图/压缩失败一律原样返回，
// fail-open 绝不阻断上传。基础库不支持 compressedWidth 时退化为仅 quality 压缩。
async function compressBeforeUpload(tempFilePath) {
  try {
    const info = await new Promise((resolve, reject) =>
      wx.getImageInfo({ src: tempFilePath, success: resolve, fail: reject }));
    if (!info || !info.width || info.width <= 1600) return tempFilePath;
    try {
      const r = await new Promise((resolve, reject) =>
        wx.compressImage({
          src: tempFilePath, quality: 80, compressedWidth: 1600,
          success: resolve, fail: reject
        }));
      return (r && r.tempFilePath) || tempFilePath;
    } catch (_) {
      // 老基础库不认 compressedWidth → 去掉该参数再试一次
      try {
        const r2 = await new Promise((resolve, reject) =>
          wx.compressImage({ src: tempFilePath, quality: 80, success: resolve, fail: reject }));
        return (r2 && r2.tempFilePath) || tempFilePath;
      } catch (_) { return tempFilePath; }
    }
  } catch (_) { return tempFilePath; }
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
  // 方向纠正后压缩大图（>1600 宽才压），fail-open。
  tempFilePath = await compressBeforeUpload(tempFilePath);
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
// P1-6（2026-09）：原串行 skip 翻页 500 条 = 25 次串行请求（每页 100-300ms，首页可拖 5s+），
// 且越翻越慢。改为并发分页：首页探测后，剩余页按 4 页一批并行拉取，按页序拼接，
// 结果顺序与串行版完全一致。query.skip() 返回新查询对象（SDK 不可变语义），可安全复用。
const GET_ALL_CONCURRENCY = 4;

async function getAll(query, maxTotal = 500, pageSize = 20) {
  const firstLimit = Math.min(pageSize, maxTotal);
  const first = await query.skip(0).limit(firstLimit).get();
  const firstBatch = first.data || [];
  if (firstBatch.length < firstLimit) return firstBatch.slice(0, maxTotal);
  const all = firstBatch.slice();
  while (all.length < maxTotal) {
    const want = Math.min(GET_ALL_CONCURRENCY * pageSize, maxTotal - all.length);
    const pageCount = Math.ceil(want / pageSize);
    const skipBase = all.length;
    const pages = await Promise.all(
      Array.from({ length: pageCount }, (_, p) =>
        query.skip(skipBase + p * pageSize).limit(pageSize).get()
      )
    );
    let got = 0;
    for (const r of pages) {
      const batch = (r && r.data) || [];
      all.push(...batch);
      got += batch.length;
    }
    if (got < want) break; // 已拉到头（某页不足即结束，不会多拉也不会漏序）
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
  ready, readyOpenid, db, _, call, callOk, callRaw, uploadImage, getAll, fmtDate,
  hasPrivacyConsent, privacyError,
  readyState, withCloud, CLOUD_READY, CLOUD_OFFLINE, CLOUD_PRIVACY_DENIED
};
