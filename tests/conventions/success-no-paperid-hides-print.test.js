const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

// M8 残留：success 页在 paperId 为空时隐藏「组卷打印」入口，
// 避免点进 print 页报「试卷不存在」。

const js = read('miniprogram/packageHelp/success/success.js');

// data 中声明了 canPrint
assert.ok(/\bcanPrint\b/.test(js), 'success.js should declare canPrint');
assert.ok(/canPrint\s*:\s*false/.test(js), 'success.js data should default canPrint to false');

// onLoad 的 setData 与 paperId 同步设置 canPrint: !!paperId（或等价 !!options.paperId）
const setDataMatch = /setData\(\{[^}]*\}\)/s.exec(js);
assert.ok(setDataMatch, 'success.js onLoad should call setData');
const setDataExpr = setDataMatch[0];
assert.ok(/paperId/.test(setDataExpr), 'setData should include paperId');
assert.ok(
  /canPrint\s*:\s*!!\s*(paperId|options\.paperId|q\.paperId)/.test(setDataExpr),
  'setData should set canPrint in sync with paperId (canPrint: !!paperId)'
);

const wxml = read('miniprogram/packageHelp/success/success.wxml');

// goPrint 按钮节点（或其祖先）带 wx:if="{{canPrint}}"
assert.ok(/wx:if="\{\{canPrint\}\}"/.test(wxml), 'success.wxml should gate with wx:if="{{canPrint}}"');
const printNode = /<view[^>]*bindtap="goPrint"[^>]*>/.exec(wxml);
assert.ok(printNode, 'success.wxml should still contain the goPrint node');
assert.ok(/wx:if="\{\{canPrint\}\}"/.test(printNode[0]), 'goPrint node should carry wx:if="{{canPrint}}"');

console.log('success no-paperId hides print ok');
