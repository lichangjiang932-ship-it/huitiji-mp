// utils/perf.js · 轻量性能埋点
// 启用方式：
//   app.js onLaunch 头部加 require('./utils/perf').install();
//   只在 __wxConfig.envVersion === 'develop' / 'trial' 生效，正式版自动 noop
//
// 看数据：
//   wx.getStorageSync('__perf') 拿到最近 N 条
//   或在 settings 加按钮跳 perf 报表页（本批未做 UI，先收集）

const { debounce } = require('./throttle');
const Log = require('../utils/log.js');

const KEY = '__perf';
const MAX = 200; // 环形缓冲

let _installed = false;
let _buf = [];

function flush() {
  if (!_buf.length) return;
  try {
    const old = wx.getStorageSync(KEY) || [];
    const merged = old.concat(_buf).slice(-MAX);
    wx.setStorage({ key: KEY, data: merged });
  } catch (e) { Log.warn('[perf] flush 失败', e); }
  _buf = [];
}

// 尾随防抖 1 秒 flush；连续 record 只在最后一次后批量落库一次
const _scheduleFlush = debounce(flush, 1000);

function record(kind, name, ms, extra) {
  _buf.push({ t: Date.now(), kind, name, ms: Math.round(ms), extra });
  if (_buf.length >= 20) flush();
  _scheduleFlush();
}

function isDev() {
  try {
    const env = (wx.getAccountInfoSync && wx.getAccountInfoSync().miniProgram.envVersion) || 'develop';
    return env !== 'release';
  } catch (e) { return false; }
}

function install() {
  if (_installed || !isDev()) return;
  _installed = true;

  // 1. 包 wx.cloud.callFunction
  if (wx.cloud && wx.cloud.callFunction) {
    const orig = wx.cloud.callFunction.bind(wx.cloud);
    wx.cloud.callFunction = function (opts) {
      const t0 = Date.now();
      const name = (opts && opts.name) || 'unknown';
      const p = orig(opts);
      if (p && typeof p.then === 'function') {
        p.then(
          () => record('rpc', name, Date.now() - t0, { ok: 1 }),
          () => record('rpc', name, Date.now() - t0, { ok: 0 })
        );
      }
      return p;
    };
  }

  // 2. 包 wx.setStorageSync（监控阻塞次数）
  const origSetSync = wx.setStorageSync;
  wx.setStorageSync = function (k, v) {
    const t0 = Date.now();
    try { return origSetSync.call(wx, k, v); }
    finally { record('storage-sync', String(k).slice(0, 40), Date.now() - t0); }
  };

  // 3. 包 Page.prototype.setData（监控大 payload）
  // 注：小程序 Page 在框架内部 new 实例，hook 只能在 Component 上下文有效。
  // 这里做轻量：暴露 markSetData 给手动埋点用
}

// 手动埋点：标记某段任务耗时（页面 onShow / 复杂渲染前后）
function mark(name) {
  const t0 = Date.now();
  return () => record('task', name, Date.now() - t0);
}

// 报表：按 kind+name 聚合
function report() {
  const raw = wx.getStorageSync(KEY) || [];
  const agg = {};
  for (const r of raw) {
    const key = `${r.kind}:${r.name}`;
    if (!agg[key]) agg[key] = { count: 0, total: 0, max: 0, p95: [] };
    const a = agg[key];
    a.count++; a.total += r.ms; if (r.ms > a.max) a.max = r.ms;
    a.p95.push(r.ms);
  }
  return Object.entries(agg).map(([k, v]) => ({
    key: k, count: v.count,
    avg: Math.round(v.total / v.count), max: v.max,
    p95: v.p95.sort((a, b) => a - b)[Math.floor(v.p95.length * 0.95)] || v.max
  })).sort((a, b) => b.avg - a.avg);
}

function clear() {
  _buf = []; _scheduleFlush.cancel();
  try { wx.removeStorageSync(KEY); } catch (e) { Log.warn('[perf] clear 失败', e); }
}

module.exports = { install, mark, report, clear };
