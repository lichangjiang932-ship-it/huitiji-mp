// tests/detail-setdata-incremental.test.js · A1 守卫：detail.js 不能再出现全量 item setData
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../miniprogram/pages/detail/detail.js'), 'utf8');

// 禁止 setData({ item: { ...item, ... } }) / setData({ item: { ...this.data.item, ... } })
// 允许 _loadItem 中的首次 setData({ id, item, ... })（item 是云查回来的根，必须整对象塞一次）
const badPatterns = [
  /setData\s*\(\s*\{\s*item\s*:\s*\{\s*\.\.\.item\b/,
  /setData\s*\(\s*\{\s*item\s*:\s*\{\s*\.\.\.this\.data\.item\b/
];
badPatterns.forEach(re => {
  assert.ok(!re.test(src), `detail.js 仍含全量 item 展开 setData，模式: ${re}`);
});

// 至少出现一次点路径 setData（证明改造生效）
assert.ok(/setData\s*\(\s*\{[^}]*'item\./.test(src), 'detail.js 应使用 \'item.xxx\' 点路径 setData');

console.log('detail setData incremental ok');
