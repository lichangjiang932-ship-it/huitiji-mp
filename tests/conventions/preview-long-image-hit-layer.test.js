const assert = require('assert');
const fs = require('fs');
const path = require('path');

const wxss = fs.readFileSync(
  path.join(__dirname, '../..', 'miniprogram/pages/preview/preview.wxss'),
  'utf8'
);

function blocks(src) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) {
    out.push({ selector: m[1].trim(), body: m[2] });
  }
  return out;
}

function selectorMatches(selector, cls) {
  return selector.split(',').some(part =>
    new RegExp(`(^|[\\s>+~])\\.${cls}(?=[:\\s>+~.#]|$)`).test(part.trim())
  );
}

function zIndexFor(cls) {
  const block = blocks(wxss).find(b => selectorMatches(b.selector, cls));
  assert.ok(block, `.${cls} should have a style block`);
  const m = /\bz-index:\s*(\d+)\s*;/.exec(block.body);
  assert.ok(m, `.${cls} should set z-index so long images cannot cover it`);
  return Number(m[1]);
}

const touchZ = zIndexFor('touch-layer');

for (const cls of ['label-dock', 'editor-dock', 'page-switcher']) {
  assert.ok(zIndexFor(cls) > touchZ,
    `.${cls} should sit above .touch-layer for very tall photos`);
}

console.log('preview long image hit layer ok');
