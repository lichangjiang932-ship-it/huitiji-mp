// 所有调用统一文本审核网关的云函数都必须声明微信 openapi 权限。
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function cfg(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '../..', 'cloudfunctions', name, 'config.json'), 'utf8'));
}

for (const name of ['addWrong', 'updateWrong', 'updateWrongMany', 'composeAndSave']) {
  assert.ok(cfg(name).permissions.openapi.includes('security.msgSecCheck'),
    `${name} must declare security.msgSecCheck`);
}
for (const name of ['aiAnalyzeWrong', 'secCheck']) {
  const permissions = cfg(name).permissions.openapi;
  assert.ok(permissions.includes('security.msgSecCheck'), `${name} missing msgSecCheck permission`);
  assert.ok(permissions.includes('security.imgSecCheck'), `${name} missing imgSecCheck permission`);
}

console.log('content-security config ok');
