// utils/error.js - 全局错误处理
const reportLocal = (where, err) => {
  const list = wx.getStorageSync('__err_log') || [];
  list.unshift({
    where,
    msg: (err && (err.errMsg || err.message)) || String(err),
    at: new Date().toLocaleString()
  });
  wx.setStorageSync('__err_log', list.slice(0, 50));
};

const friendly = (err) => {
  const msg = (err && (err.errMsg || err.message)) || '';
  if (/network|timeout|fail/i.test(msg)) return '网络开小差了，请稍后再试';
  if (/permission|deny|auth/i.test(msg)) return '权限被拒绝，请到设置中开启';
  if (/cloud.*not.*init|env/i.test(msg)) return '云服务未就绪';
  if (/quota|limit/i.test(msg)) return '已达使用上限';
  return '操作失败，请重试';
};

const handle = (where, err, opts = {}) => {
  reportLocal(where, err);
  if (opts.silent) return;
  wx.showToast({
    title: opts.title || friendly(err),
    icon: 'none',
    duration: 2000
  });
};

// 包一层 Promise，自动 catch
const wrap = (where, promise) => {
  return promise.catch((err) => {
    handle(where, err);
    throw err;
  });
};

module.exports = { handle, wrap, friendly, reportLocal };
