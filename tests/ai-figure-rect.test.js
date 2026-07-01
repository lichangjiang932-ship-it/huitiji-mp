// tests/ai-figure-rect.test.js
// aiAnalyzeWrong._mapRectThroughBox：把 AI 在「裁剪图内」给的归一化图形框，
// 线性映射回原图归一化坐标（使 figureRect 与 wrongs.rect 同空间）。
const assert = require('assert');
const Module = require('module');

// 与其他云函数测试一致：mock wx-server-sdk，让 aiAnalyzeWrong/index.js 可被直接 require。
const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic',
      init: () => {},
      database: () => ({
        command: { in: () => ({}), or: () => ({}), gt: () => ({}), inc: () => ({}) },
        serverDate: () => new Date()
      }),
      getWXContext: () => ({ OPENID: 'test', ENV: 'test-env' })
    };
  }
  // node-fetch 在测试机可能未装；aiAnalyzeWrong 顶层 require 它 → 给个最小桩
  if (id === 'node-fetch') return () => Promise.reject(new Error('not used in this test'));
  return orig.apply(this, arguments);
};

const path = require('path');
const ai = require(path.join(__dirname, '..', 'cloudfunctions', 'aiAnalyzeWrong', 'index.js'));

Module.prototype.require = orig;

const M = ai._mapRectThroughBox;
assert.strictEqual(typeof M, 'function', '_mapRectThroughBox 应被导出');

const FULL = { nx: 0, ny: 0, nw: 1, nh: 1 };
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const rectApprox = (r, e) =>
  r && approx(r.nx, e.nx) && approx(r.ny, e.ny) && approx(r.nw, e.nw) && approx(r.nh, e.nh);

// 1) box = 整图（未裁剪）→ 恒等映射，figureRect 原样返回
{
  const fig = { nx: 0.2, ny: 0.3, nw: 0.4, nh: 0.25 };
  const out = M(fig, FULL);
  assert.ok(rectApprox(out, fig), '整图 box → 恒等映射');
}

// 2) box = 原图右下四分之一（nx=ny=0.5, nw=nh=0.5）。AI 在裁剪图正中给一半大的框
//    → 映射回原图：起点 0.5 + 0.25*0.5 = 0.625，宽 0.5*0.5 = 0.25
{
  const box = { nx: 0.5, ny: 0.5, nw: 0.5, nh: 0.5 };
  const figInCrop = { nx: 0.25, ny: 0.25, nw: 0.5, nh: 0.5 };
  const out = M(figInCrop, box);
  assert.ok(rectApprox(out, { nx: 0.625, ny: 0.625, nw: 0.25, nh: 0.25 }),
    '右下四分之一 box 内的框 → 正确平移+缩放回原图');
}

// 3) box 偏移：box 从 (0.1,0.2) 起，size 0.4x0.4；fig 在裁剪图左上角占满
//    → 映射 nx=0.1, ny=0.2, nw=0.4, nh=0.4
{
  const box = { nx: 0.1, ny: 0.2, nw: 0.4, nh: 0.4 };
  const figInCrop = { nx: 0, ny: 0, nw: 1, nh: 1 };
  const out = M(figInCrop, box);
  assert.ok(rectApprox(out, { nx: 0.1, ny: 0.2, nw: 0.4, nh: 0.4 }),
    '满框 fig 映射回 box 本身');
}

// 4) 越界钳制：映射后 nx+nw>1 → 宽收拢到不越界（nx 保留，nw=1-nx）
{
  const box = { nx: 0.8, ny: 0, nw: 0.2, nh: 1 };
  const figInCrop = { nx: 0.5, ny: 0, nw: 1, nh: 1 }; // 裁剪图内 nw=1 → 映射 nw=0.2，但起点 0.8+0.5*0.2=0.9
  const out = M(figInCrop, box);
  assert.ok(out && out.nx >= 0 && out.ny >= 0, '起点不为负');
  assert.ok(out.nx + out.nw <= 1 + 1e-9, '右边界不越界（钳到图内）');
  assert.ok(out.nh > 0 && out.nw > 0, '宽高>0');
}

// 5) 脏数据 / 无图：null / 非对象 / 缺字段 / 宽高为 0 → 返回 null（组卷据此当无图）
assert.strictEqual(M(null, FULL), null, 'null figureRect → null');
assert.strictEqual(M(undefined, FULL), null, 'undefined → null');
assert.strictEqual(M({}, FULL), null, '缺字段 → null');
assert.strictEqual(M({ nx: 0.1, ny: 0.1, nw: 0, nh: 0.5 }, FULL), null, 'nw=0 → null');
assert.strictEqual(M([0, 0, 1, 1], FULL), null, '数组 → null');
assert.strictEqual(M({ nx: 'a', ny: 0.1, nw: 0.5, nh: 0.5 }, FULL), null, '非数 → null');

// 6) box 缺失/非法 → 退回整图映射（恒等），不崩
{
  const fig = { nx: 0.2, ny: 0.2, nw: 0.3, nh: 0.3 };
  assert.ok(rectApprox(M(fig, null), fig), 'box=null → 退回整图恒等');
  assert.ok(rectApprox(M(fig, undefined), fig), 'box=undefined → 退回整图恒等');
}

console.log('ai-figure-rect mapping ok');
