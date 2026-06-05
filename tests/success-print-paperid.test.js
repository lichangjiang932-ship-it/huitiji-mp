// M8: success → print 透传 paperId。
// onLoad 接收 paperId，goPrint 拼接到 print 页 url，缺失则不带该参数。
const assert = require('assert');
const path = require('path');

function resolve(p) { return path.resolve(__dirname, '..', p); }

const redirects = [];
global.wx = {
  redirectTo(o) { redirects.push(o && o.url); },
  switchTab: () => {},
  navigateBack: () => {},
};

let pageDef;
global.Page = def => { pageDef = def; };
require(resolve('miniprogram/packageHelp/success/success.js'));
assert.ok(pageDef && typeof pageDef.goPrint === 'function', 'success 应导出 goPrint');

function makePage() {
  return {
    ...pageDef,
    data: JSON.parse(JSON.stringify(pageDef.data || {})),
    setData(patch) { Object.assign(this.data, patch); },
  };
}

// —— 有 paperId：goPrint url 必须带 paperId=p_abc ——
{
  redirects.length = 0;
  const page = makePage();
  page.onLoad({ count: '5', paperId: 'p_abc' });
  assert.strictEqual(page.data.paperId, 'p_abc', 'onLoad 应读出 paperId');
  page.goPrint();
  const url = redirects[0] || '';
  assert.ok(/[?&]paperId=p_abc(\b|&|$)/.test(url),
    'goPrint url 应包含 paperId=p_abc，实际：' + url);
  assert.ok(/count=5/.test(url), 'goPrint url 应仍包含 count');
}

// —— 无 paperId：不应带空 paperId= 参数 ——
{
  redirects.length = 0;
  const page = makePage();
  page.onLoad({ count: '3' });
  page.goPrint();
  const url = redirects[0] || '';
  assert.ok(!/paperId=/.test(url), '缺 paperId 时 url 不应带空 paperId 参数，实际：' + url);
}

console.log('success print paperId ok');
