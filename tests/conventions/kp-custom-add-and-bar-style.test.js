// 回归（用户截图反馈 2026-06-04）：
//  ① 知识点选择器「自定义知识点」不可用：
//     - input 回写 trim+lowercase 文本打断中文输入法/强制英文小写 → searchText 必须存原样
//     - 键盘确认键无绑定 → 必须 bindconfirm 走 onQuickAdd
//     - 添加后列表里看不到新增项（只有计数+1）→ 自定义项必须插入列表可见
//  ② detail 底栏三键等高同弧度（旧版「会了」92/46 与左侧 88/44 不齐）
//  ③ home 顶栏 VIP 按钮去深棕重色块，改浅金 chip
const assert = require('assert');
const fs = require('fs');
const path = require('path');
function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// ① 知识点自定义
const kpJs = read('miniprogram/components/knowledge-picker/index.js');
const kpWxml = read('miniprogram/components/knowledge-picker/index.wxml');
assert.ok(/bindconfirm="onQuickAdd"/.test(kpWxml),
  '搜索框键盘确认键应触发 onQuickAdd（自定义知识点入口）');
assert.ok(/searchText:\s*raw/.test(kpJs),
  'onSearch 应存原样输入（trim/lowercase 回写会打断中文输入法、英文被强制小写）');
const qa = kpJs.match(/onQuickAdd\(\)\s*\{([\s\S]*?)\n    \}/);
assert.ok(qa, '应能取到 onQuickAdd 函数体');
assert.ok(/custom:\s*true/.test(qa[1]) && /filteredPoints:\s*points/.test(qa[1]),
  'onQuickAdd 应把自定义项插入列表并重置过滤（否则用户看不到已添加）');
assert.ok(/已添加/.test(qa[1]), 'onQuickAdd 应有添加成功反馈');

// ② detail 底栏三键等高同弧度
const dWxss = read('miniprogram/pages/detail/detail.wxss');
const practice = dWxss.match(/\.practice\s*\{[^}]*\}/)[0];
const btnAi = dWxss.match(/\.btn-ai\s*\{[^}]*\}/)[0];
const btnWrong = dWxss.match(/\.btn-wrong\s*\{[^}]*\}/)[0];
for (const [name, css] of [['practice', practice], ['btn-ai', btnAi], ['btn-wrong', btnWrong]]) {
  assert.ok(/height:\s*88rpx/.test(css), `.${name} 应为 88rpx 高（底栏三键等高）`);
  assert.ok(/border-radius:\s*44rpx/.test(css), `.${name} 应为 44rpx 圆角（同弧度胶囊）`);
}

// ③ home VIP 按钮浅色化
const hWxss = read('miniprogram/pages/home/home.wxss');
const vipBtn = hWxss.match(/\.vip-btn\s*\{[^}]*\}/)[0];
assert.ok(!/#2d2a26/.test(vipBtn), 'vip-btn 不应再用深棕重色块（顶栏唯一深色突兀）');

console.log('kp custom-add + bar/vip style ok');
