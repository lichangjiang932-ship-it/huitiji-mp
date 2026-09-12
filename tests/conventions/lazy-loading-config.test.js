const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../..');
function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
}
function walk(dir, out = []) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, item.name);
    if (item.isDirectory()) walk(p, out);
    else if (item.isFile() && item.name.endsWith('.json')) out.push(p);
  }
  return out;
}

const app = readJson('miniprogram/app.json');
assert.strictEqual(app.lazyCodeLoading, 'requiredComponents', 'app.json must enable component on-demand injection');
assert.ok(!app.usingComponents || Object.keys(app.usingComponents).length === 0, 'low-use components should not be globally declared');

const jsonFiles = walk(path.join(root, 'miniprogram'));
for (const file of jsonFiles) {
  const rel = path.relative(root, file).replace(/\\/g, '/');
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (json.usingComponents && Object.keys(json.usingComponents).length === 0) {
    throw new Error(`${rel} should remove empty usingComponents`);
  }
  const components = json.usingComponents || {};
  const names = Object.keys(components);
  if (!names.length) continue;
  assert.ok(json.componentPlaceholder, `${rel} should configure componentPlaceholder for use-time injection`);
  for (const name of names) {
    assert.ok(json.componentPlaceholder[name], `${rel} missing placeholder for ${name}`);
  }
}

console.log('lazy loading config ok');
