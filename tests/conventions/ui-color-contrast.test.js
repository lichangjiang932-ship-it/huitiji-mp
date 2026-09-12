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

// 详情页底栏四键配色：曾经全部不达 WCAG AA（删除 3.51:1 / 讲题 3.93:1 / 还要练 2.64:1），
// 且没有任何测试盯着。这里把「浅底 + 同色相深字」的四组配色锁住，
// 以后调色若把对比度降下去，这里会红（4.5:1 = WCAG AA 小字号下限）。
function luminance(hex) {
  const c = hex.replace('#', '').match(/../g)
    .map(h => parseInt(h, 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const l1 = luminance(a); const l2 = luminance(b);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}
const detailCss = fs.readFileSync(path.join(root, 'pages/detail/detail.wxss'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
function barColors(selector) {
  const block = detailCss.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\}'));
  assert.ok(block, `${selector} 规则应存在`);
  const fg = block[1].match(/color:\s*(#[0-9a-fA-F]{6})/);
  const bg = block[1].match(/background:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(fg && bg, `${selector} 应有明确的 color 与 background 十六进制值`);
  return { fg: fg[1], bg: bg[1] };
}
[['.btn-del', 4.5], ['.btn-ai', 4.5], ['.btn-wrong', 4.5]].forEach(([sel, min]) => {
  const { fg, bg } = barColors(sel);
  const r = contrast(fg, bg);
  assert.ok(r >= min, `底栏 ${sel} 的 ${fg} on ${bg} 只有 ${r.toFixed(2)}:1，低于 ${min}:1`);
});
// 主键是白字压实心渐变：两个端点都必须达标，取最差的一端
['#23865f', '#1f7f59'].forEach((green) => {
  const r = contrast('#ffffff', green);
  assert.ok(r >= 4.5, `主键白字压 ${green} 只有 ${r.toFixed(2)}:1，低于 4.5:1`);
});

console.log('ui color contrast ok');
