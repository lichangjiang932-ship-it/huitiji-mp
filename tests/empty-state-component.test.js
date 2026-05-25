// tests/empty-state-component.test.js · C3 守卫
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const compDir = path.join(__dirname, '../miniprogram/components/empty-state');
['index.js', 'index.json', 'index.wxml', 'index.wxss'].forEach(f => {
  assert.ok(fs.existsSync(path.join(compDir, f)), `empty-state 缺 ${f}`);
});

const js = fs.readFileSync(path.join(compDir, 'index.js'), 'utf8');
assert.ok(/Component\(/.test(js), '应是 Component');
assert.ok(/properties:[\s\S]*tip/.test(js), '应声明 tip prop');

// 4 个页面应都引用 empty-state
const pages = ['wrong', 'search', 'messages', 'subject-list'];
pages.forEach(p => {
  const json = fs.readFileSync(path.join(__dirname, '..', 'miniprogram', 'pages', p, p + '.json'), 'utf8');
  assert.ok(/empty-state/.test(json), `${p}.json 应注册 empty-state`);
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'miniprogram', 'pages', p, p + '.wxml'), 'utf8');
  assert.ok(/<empty-state/.test(wxml), `${p}.wxml 应使用 <empty-state>`);
});

console.log('empty-state component ok');
