const assert = require('assert');
const fs = require('fs');
const path = require('path');

let definition;
let redirectedTo = '';
global.Page = (page) => { definition = page; };
global.wx = {
  redirectTo(options) { redirectedTo = options && options.url; }
};

const file = path.join(
  __dirname, '..', 'miniprogram', 'pages', 'settings', 'settings.js'
);
delete require.cache[require.resolve(file)];
require(file);

assert.ok(definition && typeof definition.onLoad === 'function');
definition.onLoad();
assert.strictEqual(redirectedTo, '/packageMore/settings/settings');

const app = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'miniprogram', 'app.json'), 'utf8'
));
assert.ok(app.pages.includes('pages/settings/settings'), '旧 settings 兼容页必须登记，避免缓存路径 ENOENT');

delete global.Page;
delete global.wx;
console.log('settings legacy compatibility ok');
