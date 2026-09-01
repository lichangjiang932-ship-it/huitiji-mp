// tests/file-id-ownership-guard.test.js · B1 守卫
// 锁定 aiAnalyzeWrong / eraseHandwriting / generatePaper 三个云函数的 fileID 归属校验
// 防止后续修改时被人删/绕过
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function readCf(name) {
  return fs.readFileSync(path.join(__dirname, '../..', 'cloudfunctions', name, 'index.js'), 'utf8');
}

// === aiAnalyzeWrong: verifyOwnership 双重校验 ===
const ai = readCf('aiAnalyzeWrong');
assert.ok(/verifyOwnership\s*\(\s*openid\s*,\s*input\.fileID\s*\)/.test(ai),
  'aiAnalyzeWrong main 应调 verifyOwnership(openid, fileID)');
// 试题提取会先去手迹再把干净图(erasedFileID 字段)喂给 AI，故归属校验须同时认 imageFileID 或
// erasedFileID——但两支都必须锁 _openid: openid，绝不放宽到他人记录。
assert.ok(/_\.or\(\[\s*\{\s*_openid:\s*openid,\s*imageFileID:\s*fileID\s*\},\s*\{\s*_openid:\s*openid,\s*erasedFileID:\s*fileID\s*\}\s*\]\)/.test(ai),
  'aiAnalyzeWrong verifyOwnership 应 where _.or([{_openid,imageFileID},{_openid,erasedFileID}])');
assert.ok(/isOwnedPathStrict\s*\(\s*fileID\s*,\s*openid\s*\)/.test(ai),
  'aiAnalyzeWrong 应二次校验 isOwnedPathStrict');
// 拍照解题（search=true）：图片刚上传未入库，不在 wrongs 表；归属校验只走 isOwnedPathStrict（防伪）
// 而非 verifyOwnership（要求 fileID 已在本人某道 wrong 里）。但绝不能放宽——仍必须过 path-strict。
assert.ok(/input\.search[\s\S]{0,120}isOwnedPathStrict\s*\(\s*input\.fileID\s*,\s*openid\s*\)/.test(ai),
  'aiAnalyzeWrong search 模式应用 isOwnedPathStrict(fileID, openid) 校验（不放宽归属）');
assert.ok(/search:\s*!!\(event && event\.search\)/.test(ai),
  'aiAnalyzeWrong parseInput 应解析 search 标志');

// === eraseHandwriting: 同样双重 ===
const er = readCf('eraseHandwriting');
assert.ok(/\.where\(\{\s*_openid:\s*openid,\s*imageFileID:\s*fileID\s*\}\)/.test(er),
  'eraseHandwriting 应 where {_openid, imageFileID}');
assert.ok(/isOwnedPathStrict\s*\(\s*fileID\s*,\s*openid\s*\)/.test(er),
  'eraseHandwriting 兜底分支应 isOwnedPathStrict');
assert.ok(/cloudPath\s*=\s*`erased\/\$\{openid\}\//.test(er),
  'eraseHandwriting 上传 erasedFileID 的 cloudPath 应包含 openid 目录，便于后续归属校验');

// === generatePaper: paper._openid + wrongs _openid 二段校验 ===
const gp = readCf('generatePaper');
assert.ok(/paper\._openid\s*!==\s*openid/.test(gp),
  'generatePaper 应校验 paper._openid === openid');
assert.ok(/\.where\(\{\s*_id:\s*_\.in\(slice\),\s*_openid:\s*openid\s*\}\)/.test(gp),
  'generatePaper 拉 wrongs 应带 _openid 过滤');
assert.ok(/pickOwnedImageFileID/.test(gp) && /w\.imageFileID/.test(gp),
  'generatePaper 对历史无 openid 的 erasedFileID 应回退 imageFileID，避免 PDF 嵌图为空');

console.log('fileID ownership guard ok');
