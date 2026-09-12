// utils/error.js - 全局错误本地留痕
//
// 友好文案统一走 utils/err-msg.js 的 friendly()（code-first、~50 个错误码）。
// 本文件早期还有一份 friendly/handle/wrap，是 err-msg.js 的劣化重复版且全项目无人引用
// （只有 reportLocal 被 app.js / cloud.js 用），已删除以消除二义性。
//
// 2026-09 关键修复：整体包 try。本函数被放在 cloud.js 的 catch 里调用
// （callRaw / uploadImage / withCloud），而 wx.setStorageSync 在 storage 顶满时会**抛错**。
// 原来没有 try，于是：
//   ① 抛出的新错**顶替**了原始 err（调用方 catch 到的是 storage 错误，friendly() 只能给兜底文案，
//      真正的失败原因永久丢失）；
//   ② 打破 withCloud「绝不向调用方抛错」的契约（newbook / change-cover 的降级分支永不执行）。
// 记日志本身失败绝不能反过来影响业务，故这里彻底吞掉。
const reportLocal = (where, err) => {
  try {
    const list = wx.getStorageSync('__err_log') || [];
    list.unshift({
      where,
      msg: (err && (err.errMsg || err.message)) || String(err),
      at: new Date().toLocaleString()
    });
    wx.setStorageSync('__err_log', list.slice(0, 50));
  } catch (_) { /* storage 满/不可用：留痕是尽力而为，绝不向上抛 */ }
};

module.exports = { reportLocal };
