// tests/paper-styles.test.js · D1 守卫
const assert = require('assert');
const { paperStyles } = require('../cloudfunctions/generatePaper/_shared/paper-styles.js');

// 1) 默认参数返回 CSS 字符串
const def = paperStyles();
assert.ok(typeof def === 'string' && def.length > 1000, 'paperStyles 默认应返回 ≥1KB CSS');
assert.ok(/@page/.test(def), '应含 @page');
assert.ok(/size: A4/.test(def), '默认 size A4');
assert.ok(/column-count: 1/.test(def), '默认 cols 1');

// 2) 自定义 size/cols
const a3 = paperStyles({ size: 'A3', cols: 2 });
assert.ok(/size: A3/.test(a3), '自定义 size A3');
assert.ok(/column-count: 2/.test(a3), '自定义 cols 2');

// 3) 安全：不含 <script> 不含 expression()
assert.ok(!/<script/i.test(def), 'CSS 不应含 <script>');
assert.ok(!/expression\(/.test(def), '不应含 IE expression');

// 4) generatePaper.index.js 应 require paper-styles
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../cloudfunctions/generatePaper/index.js'), 'utf8');
assert.ok(/require\(['"]\.\/_shared\/paper-styles['"]\)/.test(src),
  'generatePaper/index.js 应 require ./_shared/paper-styles');
assert.ok(/paperStyles\(\{\s*size,\s*cols\s*\}\)/.test(src),
  'generatePaper 应调 paperStyles({size, cols})');

console.log('paper-styles ok');
