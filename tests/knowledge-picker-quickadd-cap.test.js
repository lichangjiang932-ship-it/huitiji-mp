// H2: knowledge-picker 快速添加 ≥5 闸门
// 通过 mock 全局 Component / wx 捕获组件配置后，直接驱动 onQuickAdd 方法。
const assert = require('assert');
const path = require('path');

let captured = null;
global.Component = (cfg) => { captured = cfg; };

let toastCalls = 0;
global.wx = {
  showToast: () => { toastCalls += 1; },
};

// 加载组件（require 时会调用 mock 的 Component）
require(path.join(__dirname, '..', 'miniprogram/components/knowledge-picker/index.js'));
assert.ok(captured && captured.methods && captured.methods.onQuickAdd,
  'knowledge-picker 应导出 onQuickAdd 方法');

function makeCtx(selected) {
  return {
    data: {
      selected: { ...selected },
      selectedCount: Object.keys(selected).length,
      searchText: '新知识点',
      points: [{ name: '函数' }],
      filteredPoints: [],
    },
    setData(patch) { Object.assign(this.data, patch); },
  };
}

const onQuickAdd = captured.methods.onQuickAdd;

// —— 用例 1：已有 5 项 → 调 onQuickAdd → 仍为 5，且 toast 被调用 ——
toastCalls = 0;
const five = { a: true, b: true, c: true, d: true, e: true };
const ctx5 = makeCtx(five);
onQuickAdd.call(ctx5);
assert.strictEqual(Object.keys(ctx5.data.selected).length, 5,
  '已满 5 项时快速添加不应再增加');
assert.ok(!ctx5.data.selected['新知识点'], '超限项不应被写入');
assert.strictEqual(toastCalls, 1, '超限应弹一次 toast');

// —— 用例 2：已有 4 项 → 调 onQuickAdd → 变 5 ——
toastCalls = 0;
const four = { a: true, b: true, c: true, d: true };
const ctx4 = makeCtx(four);
onQuickAdd.call(ctx4);
assert.strictEqual(Object.keys(ctx4.data.selected).length, 5,
  '4 项时快速添加应增加到 5');
assert.ok(ctx4.data.selected['新知识点'], '新项应被写入');
assert.strictEqual(toastCalls, 1, '添加成功应有一次「已添加」反馈 toast');
// 2026-06-04: 自定义项必须插入列表可见（旧版只加计数不进列表，看着像没生效）
assert.strictEqual(ctx4.data.points[0].name, '新知识点', '自定义项应插到列表最前');
assert.ok(ctx4.data.points[0].custom, '自定义项应带 custom 标记');
assert.strictEqual(ctx4.data.filteredPoints, ctx4.data.points, '添加后应重置过滤列表');
assert.strictEqual(ctx4.data.searchText, '', '添加后应清空搜索框');

// —— 用例 3：超限路径不应污染列表 ——
assert.ok(!ctx5.data.points.some(p => p.name === '新知识点'),
  '超限被拦时不应把自定义项插入列表');

console.log('knowledge-picker quickAdd cap ok');
