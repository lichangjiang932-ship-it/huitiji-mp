// Batch F-α 安全 + 数据测试
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function read(p) { return fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'); }

// F2: detail.js AI 解析云写失败时补本地 wrongList
const det = read('miniprogram/pages/detail/detail.js');
assert.ok(/暂存在本机|已存本地/.test(det) && /wx\.setStorageSync\('wrongList'/.test(det),
  'detail.js aiAnalyze catch should write local wrongList fallback');

// F6 + F7: generatePaper 拒匿名 + 严格 openid 匹配 + 清旧 HTML
const gp = read('cloudfunctions/generatePaper/index.js');
assert.ok(/if \(!openid\) return \{ ok: false,(?:\s*code:\s*'[a-z_]+',)?\s*msg: '未登录'/.test(gp),
  'generatePaper should reject anon');
assert.ok(/paper\._openid !== openid/.test(gp) && !/paper\._openid && paper\._openid !== openid/.test(gp),
  'generatePaper should strict-compare openid');
assert.ok(/exportFileID/.test(gp) && /deleteFile/.test(gp),
  'generatePaper should clean previous export HTML');

// F13: composeAndSave 拒匿名
const cs = read('cloudfunctions/composeAndSave/index.js');
assert.ok(/if \(!openid\) return \{ ok: false,(?:\s*code:\s*'[a-z_]+',)?\s*msg: '未登录'/.test(cs),
  'composeAndSave should reject anon');

// F8: addWrong 校验 imageFileID 归属（阶段2 走 path-guard）
const aw = read('cloudfunctions/addWrong/index.js');
assert.ok(/fileID 不属于当前用户/.test(aw) && /isOwnedPathStrict\(imageFileID, openid\)/.test(aw),
  'addWrong should verify imageFileID belongs to caller via path-guard (strict)');

// 配套: utils/cloud.js uploadImage 路径带 openid
const uc = read('miniprogram/utils/cloud.js');
assert.ok(/readyOpenid/.test(uc) && /\$\{prefix\}\/\$\{oid\}\//.test(uc),
  'uploadImage should embed openid in cloudPath');

// 用户已明确不用 OCR：preview 保存流不应后台调用 ocrImage/updateWrongMany
assert.ok(fs.existsSync(path.join(__dirname, '../../cloudfunctions/updateWrongMany/index.js')),
  'updateWrongMany cloudfn can remain for future batch updates');
const prev = read('miniprogram/pages/preview/preview.js');
assert.ok(!/ocrImage|bgOcr|updateWrongMany/.test(prev),
  'preview save flow should not trigger OCR background writes');

console.log('F-α security/data ok');
