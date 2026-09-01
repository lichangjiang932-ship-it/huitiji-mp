// 路由参数 schema 校验（audit-fix #5）
// 背景：此前只 encodeURIComponent 不校验形状，被篡改的 id 直接打到云数据库，
// 云端报错后页面停在空白态且无提示。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const R = require('../miniprogram/utils/routes.js');

// 合法 id 形状
['abc', 'A1_b-2', 'x'.repeat(64), '0'].forEach(id => {
  assert.strictEqual(R.isValidId(id), true, `${id} 应判为合法`);
});

// 非法：空/超长/含分隔符或路径穿越/非字符串
['', 'x'.repeat(65), 'a b', 'a/b', '../etc', 'a?b=1', 'a&b', 'a#b', '中文'].forEach(id => {
  assert.strictEqual(R.isValidId(id), false, `${JSON.stringify(id)} 应判为非法`);
});
[null, undefined, 123, {}, []].forEach(v => {
  assert.strictEqual(R.isValidId(v), false, `${JSON.stringify(v)} 非字符串应判非法`);
});

// parseId：缺参 vs 非法参给出不同提示，便于页面区分文案
assert.deepStrictEqual(R.parseId({}, 'id'), { ok: false, msg: '页面参数缺失' });
assert.deepStrictEqual(R.parseId({ id: '' }, 'id'), { ok: false, msg: '页面参数缺失' });
assert.deepStrictEqual(R.parseId(null, 'id'), { ok: false, msg: '页面参数缺失' });
assert.deepStrictEqual(R.parseId({ id: '../../etc/passwd' }, 'id'), { ok: false, msg: '页面参数无效' });
assert.deepStrictEqual(R.parseId({ id: 'ok123' }, 'id'), { ok: true, id: 'ok123' });
// 默认取 'id' 键
assert.deepStrictEqual(R.parseId({ id: 'z9' }), { ok: true, id: 'z9' });

// detail 页必须真的用上校验，且在校验失败时给提示 + 退出（不能停在空白态）
const detail = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/detail/detail.js'), 'utf8');
assert.ok(/R\.parseId\(/.test(detail), 'detail.js onLoad 应调用 R.parseId 校验参数');
const onLoad = detail.match(/async onLoad\(q\)\s*\{([\s\S]*?)\n  \},/);
assert.ok(onLoad, '应能定位 detail.onLoad');
assert.ok(/showToast/.test(onLoad[1]), '参数非法时应给用户提示');
assert.ok(/navigateBack/.test(onLoad[1]), '参数非法时应退出页面而不是停在空白态');

console.log('routes param validation ok');
