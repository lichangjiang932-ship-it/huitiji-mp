// NodesRef.node 只接收回调；传配置对象会在部分开发者工具触发渲染层 _getData 异常。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(
  __dirname, '../..', 'miniprogram', 'pages', 'preview', 'preview.js'
), 'utf8');

const start = src.indexOf('_initAnnoCanvas() {');
assert.ok(start >= 0, '应存在涂鸦 Canvas 初始化函数');
const init = src.slice(start, start + 900);
assert.ok(/\.fields\(\{\s*node:\s*true,\s*size:\s*true\s*\}\)/.test(init),
  'Canvas 2D 节点应通过 fields({ node: true, size: true }) 获取');
assert.ok(!/\.node\(\s*\{/.test(init), '禁止给 NodesRef.node 传配置对象');

console.log('preview canvas init ok');
