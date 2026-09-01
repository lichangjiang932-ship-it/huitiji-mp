// utils/throttle.js · 统一节流 / 防抖工具
//
// 替换各模块手写的 setTimeout 防抖，收敛一处实现。
//
// debounce(fn, wait): 尾随防抖——连续调用只在「最后一次后 wait ms」执行一次。
//   适用于批量落库 / 批量上行场景（image-cache flush、streak 云端同步、perf 埋点 flush）。
//   返回的函数带 .cancel()（清待执行定时器）和 .flush()（立即执行待执行的那次）。
//
// throttle(fn, wait): 前沿 + 尾随节流——首次立即执行，随后每 wait ms 至多一次，末尾补一次。
//   适用于高频事件限速（触摸 / 滚动 / 输入）。返回的函数带 .cancel()。
//
// 注意：preview.js / search-camera.js 的触摸渲染用的是「缓冲最新值 + 渲染门控 + 松手补帧」
// 模式，最新值挂在页面实例上（this._pendingRect / this._curStrokePoints），套通用 throttle
// 会在节流帧跳过 push，丢中间点轨迹，故保持内联——见 preview-tmove-throttle.test.js 静态守护。

/**
 * 尾随防抖：连续调用只在最后一次后 wait ms 执行一次。
 * @param {Function} fn  目标函数
 * @param {number}   wait 间隔毫秒
 * @returns {Function} debounced，附带 .cancel() / .flush()
 */
function debounce(fn, wait) {
  let timer = null;
  let lastArgs = null;
  let lastThis = null;

  function debounced(...args) {
    lastArgs = args;
    lastThis = this;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const a = lastArgs, t = lastThis;
      lastArgs = null;
      lastThis = null;
      fn.apply(t, a);
    }, wait);
  }

  // 清除待执行的定时器，不再触发
  debounced.cancel = function () {
    if (timer) { clearTimeout(timer); timer = null; }
    lastArgs = null;
    lastThis = null;
  };

  // 立即执行待执行的那次（若有），并清除定时器
  debounced.flush = function () {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    const a = lastArgs, t = lastThis;
    lastArgs = null;
    lastThis = null;
    fn.apply(t, a);
  };

  return debounced;
}

/**
 * 前沿 + 尾随节流：首次立即执行，随后每 wait ms 至多一次，末尾补一次。
 * @param {Function} fn  目标函数
 * @param {number}   wait 间隔毫秒
 * @returns {Function} throttled，附带 .cancel()
 */
function throttle(fn, wait) {
  let lastRun = 0;
  let timer = null;
  let lastArgs = null;
  let lastThis = null;

  function throttled(...args) {
    const now = Date.now();
    lastArgs = args;
    lastThis = this;
    const remaining = wait - (now - lastRun);
    if (remaining <= 0) {
      // 距上次已过 wait：立即执行
      if (timer) { clearTimeout(timer); timer = null; }
      lastRun = now;
      const a = lastArgs, t = lastThis;
      lastArgs = null;
      lastThis = null;
      fn.apply(t, a);
    } else if (!timer) {
      // 末尾补帧：到点用最后一次参数执行一次
      timer = setTimeout(() => {
        timer = null;
        lastRun = Date.now();
        const a = lastArgs, t = lastThis;
        lastArgs = null;
        lastThis = null;
        fn.apply(t, a);
      }, remaining);
    }
  }

  throttled.cancel = function () {
    if (timer) { clearTimeout(timer); timer = null; }
    lastRun = 0;
    lastArgs = null;
    lastThis = null;
  };

  return throttled;
}

module.exports = { debounce, throttle };
