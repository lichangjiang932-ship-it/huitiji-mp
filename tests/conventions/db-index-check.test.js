// tests/db-index-check.test.js
// The deployment checklist must be generated from the same schema used by init-db.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '../..');
const r = spawnSync(process.execPath, ['scripts/check-indexes.js', '--format=json'], {
  cwd: root,
  encoding: 'utf8'
});

assert.strictEqual(r.status, 0, r.stderr || r.stdout);
const data = JSON.parse(r.stdout);

function collection(name) {
  return data.collections.find(c => c.name === name);
}

function hasIndex(coll, fields) {
  const c = collection(coll);
  return !!c && c.indexes.some(i => i.fields === fields);
}

assert.ok(hasIndex('wrongs', '_id:1, _openid:1'), 'wrongs idx_id_owner should be in checklist');
assert.ok(hasIndex('wrongs', '_openid:1, gradeBase:1, createdAt:-1'), 'wrongs gradeBase index should be in checklist');
assert.ok(hasIndex('papers', '_id:1, _openid:1'), 'papers idx_id_owner should be in checklist');
assert.ok(collection('papers_quota'), 'papers_quota should be in checklist');
assert.ok(collection('error_log'), 'error_log should be in checklist');

const deploy = fs.readFileSync(path.join(root, 'scripts/deploy-all.sh'), 'utf8');
[
  'wrongs       _openid:1, gradeBase:1, createdAt:-1',
  'wrongs       _id:1, _openid:1',
  'papers       _id:1, _openid:1'
].forEach(line => {
  assert.ok(deploy.includes(line), `deploy-all manual checklist should include: ${line}`);
});

console.log('db index check ok');
