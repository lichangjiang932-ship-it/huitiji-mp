// 小字号辅助文字不能回退到对白底对比度不足的旧灰色。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..', 'miniprogram');
const bad = [];

function visit(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) visit(full);
    else if (entry.isFile() && entry.name.endsWith('.wxss')) {
      const css = fs.readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      if (/#8a8f99/i.test(css)) bad.push(path.relative(root, full));
    }
  }
}

visit(root);
assert.deepStrictEqual(bad, [], `以下 WXSS 仍在使用低对比度旧灰色：${bad.join(', ')}`);

const appCss = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8');
const solveCss = fs.readFileSync(path.join(root, 'pages/search-solve/search-solve.wxss'), 'utf8');
assert.ok(/\.btn-primary[\s\S]{0,180}background:\s*#23865f/.test(appCss),
  '全局主按钮应使用可承载白字的深品牌绿');
assert.ok(/linear-gradient\(135deg,\s*#1f7f59,\s*#23865f\)/.test(solveCss),
  '拍照主入口的白色图标背景应达到足够对比度');
console.log('ui color contrast ok');
