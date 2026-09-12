// preview-multipage-save.test.js · 跨页保存的成功道数 / 失败处理回归
// 静态断言 preview.js onPicked 三处修复：道数用 ids.length、0 道抛错、部分失败告知。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/preview/preview.js'), 'utf8');

// ① 成功道数用实际入库的 ids.length，而非当前页 rects.length（多页时恒为 1）
assert.ok(/routeAfterSave\(\{[^}]*rectCount:\s*ids\.length/s.test(src),
  'routeAfterSave 应用 ids.length 作道数');
assert.ok(!/rectCount:\s*this\.data\.rects\.length/.test(src),
  '不应再用 this.data.rects.length 作道数（多页恒显 1）');

// ② 一道没存成功 → 抛错走「保存失败」，不静默清草稿假装成功
assert.ok(/if\s*\(!ids\s*\|\|\s*!ids\.length\)\s*throw/.test(src),
  '应在 ids 为空时抛错');

// ③ 部分失败（多页或单图多框选）→ 明确告知数量与原因，且不再清草稿
// 2026-09 修复：原先只多页分支核对 ids.length < pages.length，单图框选分支完全没有数量核对，
// addWrong 限流时静默丢题。现在统一走 saveResult.expected / failures。
assert.ok(/saveResult\.expected/.test(src) && /lost\s*>\s*0/.test(src),
  '应按 saveResult.expected 与实际 ids.length 的差额判定部分失败');
assert.ok(/部分错题未保存|部分页未保存/.test(src), '部分失败应弹窗告知');
assert.ok(/if\s*\(this\.data\.isMulti\s*&&\s*lost\s*===\s*0\)\s*this\._clearMultiDraft\(\)/.test(src),
  '仅当全部保存成功才清草稿（部分失败时草稿是重试依据）');

// ④ 多页默认跳过裁剪（用户可手动点「裁剪」单独裁某页），不再进页就逐页弹系统编辑器
assert.ok(/useMultiSkipCrop/.test(src), '多页应有默认跳过裁剪分支 useMultiSkipCrop');
assert.ok(!/this\._editMultiPages\(/.test(src), 'openNativeCrop 不应再逐页弹原生编辑器');

console.log('preview-multipage-save 回归 ok');
