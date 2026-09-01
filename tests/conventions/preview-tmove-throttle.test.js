// M5: preview.js tMove 节流——静态扫描源码，断言节流字段与最后一帧强制 setData 的实现存在。
// 这是静态测试，不运行 Page 运行时（preview.js 依赖较重，按任务约定只扫源码字符串）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(
  path.resolve(__dirname, '../..', 'miniprogram/pages/preview/preview.js'),
  'utf8'
);

// 1) 节流时间戳字段存在
assert.ok(src.includes('_lastMoveTs'), 'preview.js 应含节流时间戳字段 _lastMoveTs');

// 取出 tMove 函数体（从 "tMove(e) {" 到下一个顶层方法 "tEnd"）
const moveStart = src.indexOf('tMove(e)');
assert.ok(moveStart >= 0, '应能定位 tMove 函数');
const endStart = src.indexOf('tEnd(', moveStart);
assert.ok(endStart > moveStart, '应能定位 tEnd 函数');
const moveBody = src.slice(moveStart, endStart);

// 2) tMove 体内用 Date.now() 做时间比较，并有节流早退 return
assert.ok(moveBody.includes('Date.now()'), 'tMove 应用 Date.now() 计算帧间隔');
assert.ok(/<\s*33[\s\S]*?return/.test(moveBody),
  'tMove 应在间隔 < 33ms 时早退 return（约 30fps 节流）');

// 3) annotate 模式使用挂 this 的累积点数组，避免每帧拷贝整条 points
assert.ok(moveBody.includes('_curStrokePoints'),
  'tMove annotate 分支应 push 到 this._curStrokePoints（避免每帧重建数组）');

// 取出 tEnd 函数体
const afterEnd = src.indexOf('delRect', endStart);
const endBody = src.slice(endStart, afterEnd > 0 ? afterEnd : endStart + 800);

// 4) tEnd 强制 setData（最后一帧不丢）
assert.ok(endBody.includes('setData'), 'tEnd 应强制 setData，保证落笔最后一段被画出');
assert.ok(endBody.includes('_curStrokePoints'),
  'tEnd 应用累积的 _curStrokePoints 还原完整轨迹（节流跳过的最后几帧不丢）');

console.log('preview tMove throttle ok');
