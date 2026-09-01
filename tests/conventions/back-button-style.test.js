const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function cssBlocks(src) {
  const blocks = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) {
    blocks.push({
      selector: m[1].trim(),
      body: m[2]
    });
  }
  return blocks;
}

function hasSelector(selector, cls) {
  return selector.split(',').some(part => new RegExp(`(^|[\\s>+~])\\.${cls}(?=[:\\s>+~.#]|$)`).test(part.trim()));
}

const appWxss = read('miniprogram/app.wxss');
const topbarBlock = /page \.topbar\s*\{([\s\S]*?)\}/.exec(appWxss);
assert.ok(topbarBlock, 'app.wxss should define shared topbar/top positioning');
// 顶部预留改为 safe-area 自适应（灵动岛/高挖孔），max() 保底 88rpx，右 220rpx 留胶囊。
assert.ok(/padding:\s*max\(88rpx,\s*calc\(env\(safe-area-inset-top\)\s*\+\s*24rpx\)\)\s+220rpx\s+16rpx\s+24rpx;/.test(topbarBlock[1]),
  'shared topbar/top should reserve safe-area-inset-top (floor 88rpx) + 220rpx capsule');

const backBlock = /page \.topbar \.back,\s*page \.hero > \.back\s*\{([\s\S]*?)\}/.exec(appWxss);
assert.ok(backBlock, 'app.wxss should define shared return-key sizing');
for (const rule of ['width: 64rpx;', 'height: 64rpx;', 'font-size: 52rpx;', 'line-height: 64rpx;']) {
  assert.ok(backBlock[1].includes(rule), `shared return key should include ${rule}`);
}

const heroBackBlock = Array.from(appWxss.matchAll(/page \.hero > \.back\s*\{([\s\S]*?)\}/g))
  .find(m => /position:\s*absolute;/.test(m[1]));
assert.ok(heroBackBlock, 'app.wxss should position hero return keys');
assert.ok(/left:\s*24rpx;/.test(heroBackBlock[1]) &&
  /top:\s*max\(88rpx,\s*calc\(env\(safe-area-inset-top\)\s*\+\s*24rpx\)\);/.test(heroBackBlock[1]),
  'hero return keys should share the same safe-area-aware top-left anchor');

// 分包后页面分散在 pages / packageHelp / packageTool，全部纳入扫描
const pageRoots = ['miniprogram/pages', 'miniprogram/packageHelp', 'miniprogram/packageTool'];
const wxmlFiles = pageRoots
  .map(r => path.join(root, r))
  .filter(d => fs.existsSync(d))
  .flatMap(d => walk(d))
  .filter(file => file.endsWith('.wxml'));
const backPages = wxmlFiles.filter(file => /class="[^"]*\bback\b[^"]*"/.test(fs.readFileSync(file, 'utf8')));
assert.ok(backPages.length > 10, 'test should cover custom return-key pages');

const forbiddenBackProps = /\b(?:position|left|top|width|height|min-width|flex|font-size|line-height)\s*:/;
const forbiddenTopbarProps = /\bpadding(?:-(?:top|right|bottom|left))?\s*:/;
const shorthandTopPadding = /\.page\s*\{[^}]*\bpadding:\s*(?!0\b)(?:\d|calc\()/s;

for (const wxmlFile of backPages) {
  const relWxml = path.relative(root, wxmlFile).replace(/\\/g, '/');
  const wxssPath = wxmlFile.replace(/\.wxml$/, '.wxss');
  const wxssRel = path.relative(root, wxssPath).replace(/\\/g, '/');
  assert.ok(fs.existsSync(wxssPath), `${relWxml} should have a matching wxss file`);
  const wxss = fs.readFileSync(wxssPath, 'utf8');
  const wxml = fs.readFileSync(wxmlFile, 'utf8');

  for (const block of cssBlocks(wxss)) {
    if (hasSelector(block.selector, 'back')) {
      assert.ok(!forbiddenBackProps.test(block.body),
        `${wxssRel} should not override shared return-key geometry in ${block.selector}`);
    }
    if (hasSelector(block.selector, 'topbar')) {
      assert.ok(!forbiddenTopbarProps.test(block.body),
        `${wxssRel} should not override shared topbar positioning in ${block.selector}`);
    }
  }

  if (/class="[^"]*\btopbar\b[^"]*"/.test(wxml)) {
    assert.ok(!shorthandTopPadding.test(wxss),
      `${wxssRel} should not offset pages before the shared topbar`);
  }
}

console.log('back button style ok');
