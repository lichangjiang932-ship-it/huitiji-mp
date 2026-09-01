// 校验 addWrong 会用 book.subject/grade 覆盖入参，防止科目/年级错配
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../cloudfunctions/addWrong/index.js'), 'utf8');

assert.ok(/finalSubject\s*=\s*b\.data\.subject/.test(src),
  'addWrong should override subject with book.subject when book exists');
assert.ok(/gradeMeta\s*=\s*\{[\s\S]*b\.data\.grade/.test(src),
  'addWrong should override gradeMeta with book.grade when book exists');
assert.ok(/subject:\s*finalSubject/.test(src),
  'addWrong should write finalSubject (not raw subject) to DB');
console.log('addWrong book override ok');
