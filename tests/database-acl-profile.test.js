// 数据库权限与 users 安全投影：敏感状态只能经云函数读写。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const schema = require('../scripts/db-schema.js');
// 2026-09 安全收口：五个用户数据集合不再是 PRIVATE（PRIVATE 的「创建者可写」可绕过
// 云函数审核/限额闸门），改为自定义安全规则——本人可读、全员禁写；其余集合必须 ADMINONLY。
const readOnlyCollections = Object.keys(schema.COLLECTION_SAFE_RULES).sort();
assert.deepStrictEqual(readOnlyCollections, ['books', 'messages', 'papers', 'reports', 'wrongs']);
readOnlyCollections.forEach((name) => {
  const rule = schema.COLLECTION_SAFE_RULES[name];
  assert.strictEqual(rule.write, false, `${name} 安全规则必须 write:false`);
  assert.ok(/doc\._openid/.test(String(rule.read)), `${name} 安全规则必须按 doc._openid 圈定本人数据`);
});
Object.keys(schema.COLLECTION_ACL).forEach((name) => {
  assert.strictEqual(schema.COLLECTION_ACL[name], 'ADMINONLY', `${name} 必须 ADMINONLY`);
  assert.ok(!readOnlyCollections.includes(name), `${name} 不能同时挂规则与 ACL 档位`);
});
Object.values(schema.COLLECTION_ACL).forEach(tag => assert.notStrictEqual(tag, 'PRIVATE', 'PRIVATE（客户端可写）档位已全仓下线'));

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}
const clientUserReads = walk(path.join(__dirname, '../miniprogram'))
  .filter(file => file.endsWith('.js'))
  .filter(file => /collection\(['"]users['"]\)/.test(fs.readFileSync(file, 'utf8')));
assert.deepStrictEqual(clientUserReads, [], '小程序端不能绕过云函数直读 users');

const original = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return { DYNAMIC_CURRENT_ENV: 'test', init() {}, database: () => ({}) };
  }
  if (id === './_shared/ensure-user') return { ensureUser: async () => ({}) };
  return original.apply(this, arguments);
};
try {
  delete require.cache[require.resolve('../cloudfunctions/setProfile/index.js')];
  const setProfile = require('../cloudfunctions/setProfile/index.js');
  const shaped = setProfile._test.shapeProfile({
    nickname: '小明', hintDismissed: true, vip: true, vipExpireAt: new Date(),
    trialEndAt: new Date(), deleting: true, consentHistory: [{ secret: true }]
  });
  assert.deepStrictEqual(shaped, { nickname: '小明', hintDismissed: true });
} finally {
  Module.prototype.require = original;
}

const sitemap = JSON.parse(fs.readFileSync(path.join(__dirname, '../miniprogram/sitemap.json'), 'utf8'));
assert.strictEqual(sitemap.rules[sitemap.rules.length - 1].page, '*', 'sitemap 通配 allow 必须最后匹配');

const deploy = fs.readFileSync(path.join(__dirname, '../scripts/deploy-all.sh'), 'utf8');
assert.ok(/\n\s*quarkRecognize\s*\n/.test(deploy), '部署清单缺 quarkRecognize');
assert.ok(/\n\s*questionBank\s*\n/.test(deploy), '部署清单缺 questionBank');

const cleanupConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '../cloudfunctions/cleanupExpiredExports/config.json'), 'utf8'));
assert.ok(Array.isArray(cleanupConfig.triggers) && cleanupConfig.triggers.length, '过期数据清理必须配置定时触发器');

console.log('database-acl-profile ok');
