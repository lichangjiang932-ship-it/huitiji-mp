// utils/error.js - 全局错误本地留痕
//
// 友好文案统一走 utils/err-msg.js 的 friendly()（code-first、~50 个错误码）。
// 本文件早期还有一份 friendly/handle/wrap，是 err-msg.js 的劣化重复版且全项目无人引用
// （只有 reportLocal 被 app.js / cloud.js 用），已删除以消除二义性。
const reportLocal = (where, err) => {
  const list = wx.getStorageSync('__err_log') || [];
  list.unshift({
    where,
    msg: (err && (err.errMsg || err.message)) || String(err),
    at: new Date().toLocaleString()
  });
  wx.setStorageSync('__err_log', list.slice(0, 50));
};

module.exports = { reportLocal };
