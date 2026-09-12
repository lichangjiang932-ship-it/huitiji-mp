// tests/generate-paper-path-guard.test.js
//
// 回归护栏：generatePaper 的图片归属校验必须走**严格版** isOwnedPathStrict。
//
// 背景（2026-09 审计）：本函数会拿用户传入的 fileID 在服务端 cloud.downloadFile 并把图嵌进
// PDF，但原先用的是**弱版** isOwnedPath —— 它只要求「路径里有一段 === openid」，于是
//   · 允许 `..` 与空段（不拒路径跳转写法）
//   · 允许 openid 出现在任意层级（不要求父目录在业务白名单里）
// 严格版额外要求：真实 cloud:// 前缀、无空段/`.`/`..`、openid 段的父目录 ∈ ALLOWED_PARENT_DIRS。
// 两个版本就在同一个 _shared/path-guard.js 里，改错一行就是越权面，故在此钉死。
//
// 同时这也是审计里点名的**测试盲区**之一：generatePaper 的入口此前从未被行为测试覆盖。

const assert = require('assert');
const path = require('path');
const Module = require('module');

const OPENID = 'oMINE';
const VICTIM = 'oVICTIM';
const ENV = 'cloud1-test';

// 与其他云函数测试一致：mock wx-server-sdk 让 index.js 可被直接 require
const orig = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'wx-server-sdk') {
    return {
      DYNAMIC_CURRENT_ENV: 'dynamic',
      init: () => {},
      database: () => ({
        command: { in: () => ({}), lt: () => ({}), inc: () => ({}), gt: () => ({}), gte: () => ({}), or: () => ({}) },
        serverDate: () => new Date(),
        collection: () => ({})
      }),
      getWXContext: () => ({ OPENID }),
      uploadFile: async () => ({ fileID: 'cloud://x' }),
      getTempFileURL: async () => ({ fileList: [] }),
      deleteFile: async () => ({})
    };
  }
  return orig.apply(this, arguments);
};

const gp = require(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'));
Module.prototype.require = orig;

const PICK = gp._pickOwnedImageFileID;
const FIG = gp._pickFigureSource;
assert.ok(typeof PICK === 'function', '应导出 _pickOwnedImageFileID');
assert.ok(typeof FIG === 'function', '应导出 _pickFigureSource');

const mine = (p) => `cloud://${ENV}/${p}`;

// ============ ① 归本人、路径合法的图：必须选中（不能因为换严格版就误杀）============
{
  // 三个字段都在 ALLOWED_PARENT_DIRS 白名单内：wrong/（原图）、erased/（去手写）、quark-figure/（夸克裁图）
  assert.strictEqual(PICK({ figureFileID: mine(`quark-figure/${OPENID}/fig.jpg`) }, OPENID),
    mine(`quark-figure/${OPENID}/fig.jpg`), '夸克裁图（优先）应被选中');
  assert.strictEqual(PICK({ erasedFileID: mine(`erased/${OPENID}/e.jpg`) }, OPENID),
    mine(`erased/${OPENID}/e.jpg`), '去手写图应被选中');
  assert.strictEqual(PICK({ imageFileID: mine(`wrong/${OPENID}/o.jpg`) }, OPENID),
    mine(`wrong/${OPENID}/o.jpg`), '原图应被选中');
  // 优先级：figure > erased > original
  assert.strictEqual(
    PICK({ figureFileID: mine(`quark-figure/${OPENID}/f.jpg`), erasedFileID: mine(`erased/${OPENID}/e.jpg`), imageFileID: mine(`wrong/${OPENID}/o.jpg`) }, OPENID),
    mine(`quark-figure/${OPENID}/f.jpg`), '三张都在时优先几何图');
}

// ============ ② 他人 fileID：必须全部拒绝 ============
{
  assert.strictEqual(PICK({ imageFileID: mine(`wrong/${VICTIM}/o.jpg`) }, OPENID), '',
    '他人原图必须拒绝');
  assert.strictEqual(PICK({ erasedFileID: mine(`erased/${VICTIM}/e.jpg`) }, OPENID), '',
    '他人去手写图必须拒绝');
  assert.strictEqual(PICK({ figureFileID: mine(`quark-figure/${VICTIM}/f.jpg`) }, OPENID), '',
    '他人几何图必须拒绝');
}

// ============ ③ 弱版会放行、严格版必须拒绝的伪造路径（本次修正的核心）============
{
  // （a）openid 只作为**文件名片段**出现，不是目录段 —— 弱版看的是「某一段 === openid」，
  //      这里没有任何一段等于 openid，两版都应拒；但下面 (b)(c) 才是真正的差异点。
  assert.strictEqual(PICK({ imageFileID: mine(`wrong/${VICTIM}/x_${OPENID}.jpg`) }, OPENID), '',
    'openid 作为文件名片段必须拒绝');

  // （b）父目录不在业务白名单：把 openid 段塞进一个任意目录
  //      弱版会放行（它只检查 openid 是目录段），严格版必须拒。
  assert.strictEqual(PICK({ imageFileID: mine(`evil-dir/${OPENID}/o.jpg`) }, OPENID), '',
    'openid 段父目录不在白名单时必须拒绝（弱版会误放行）');

  // （c）路径跳转写法：`..` 段必须拒（弱版不检查空段/./..）
  assert.strictEqual(PICK({ imageFileID: mine(`wrong/${OPENID}/../../${VICTIM}/o.jpg`) }, OPENID), '',
    '含 `..` 的路径必须拒绝');

  // （d）空段
  assert.strictEqual(PICK({ imageFileID: mine(`wrong//${OPENID}/o.jpg`) }, OPENID), '',
    '含空段的路径必须拒绝');

  // （e）openid 作为顶层段（无业务父目录）
  assert.strictEqual(PICK({ imageFileID: mine(`${OPENID}/o.jpg`) }, OPENID), '',
    'openid 作顶层段（无业务父目录）必须拒绝');

  // （f）非 cloud:// 的相对路径 / 临时路径
  assert.strictEqual(PICK({ imageFileID: `wrong/${OPENID}/o.jpg` }, OPENID), '',
    '非 cloud:// 前缀必须拒绝');
  assert.strictEqual(PICK({ imageFileID: `tmp/${OPENID}/o.jpg` }, OPENID), '',
    'tmp/ 前缀（非云存储 fileID）必须拒绝');
}

// ============ ④ pickFigureSource：同样必须走严格校验 ============
{
  const rect = { nx: 0.1, ny: 0.1, nw: 0.5, nh: 0.5 };
  // 合法：几何图整张
  assert.deepStrictEqual(FIG({ figureFileID: mine(`quark-figure/${OPENID}/f.jpg`) }, OPENID),
    { fileID: mine(`quark-figure/${OPENID}/f.jpg`), crop: null }, '合法几何图 → 整张，不裁');
  // 合法：去手写图 + 可用 rect
  assert.deepStrictEqual(
    FIG({ figureSource: 'erased', erasedFileID: mine(`erased/${OPENID}/e.jpg`), figureRect: rect }, OPENID),
    { fileID: mine(`erased/${OPENID}/e.jpg`), crop: rect }, '去手写图 + rect → 裁去手写图');
  // 他人图：即使 rect 合法也必须拒 → 返回 null
  assert.strictEqual(
    FIG({ figureSource: 'erased', erasedFileID: mine(`erased/${VICTIM}/e.jpg`), figureRect: rect }, OPENID),
    null, '他人去手写图必须拒绝（返回 null 而非贴图）');
  assert.strictEqual(
    FIG({ imageFileID: mine(`wrong/${VICTIM}/o.jpg`), figureRect: rect }, OPENID),
    null, '他人原图必须拒绝');
  // 非白名单父目录 + 合法 rect：弱版会放行并去裁/下载，严格版必须 null
  assert.strictEqual(
    FIG({ imageFileID: mine(`evil-dir/${OPENID}/o.jpg`), figureRect: rect }, OPENID),
    null, '父目录不在白名单时必须拒绝');
  // 含 .. 的路径
  assert.strictEqual(
    FIG({ imageFileID: mine(`wrong/${OPENID}/../${VICTIM}/o.jpg`), figureRect: rect }, OPENID),
    null, '含 `..` 的路径必须拒绝');
}

// ============ ⑤ 源码守卫：防止有人把它改回弱版 ============
{
  const fs = require('fs');
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'), 'utf8'
  );
  const code = src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(/isOwnedPathStrict/.test(code),
    'generatePaper 必须 require 并使用 isOwnedPathStrict');
  assert.ok(!/[^t]isOwnedPath\(/.test(code),
    'generatePaper 不得再调用弱版 isOwnedPath（会被伪造路径绕过，且它是服务端下载+嵌 PDF 的高权限路径）');
}

console.log('generatePaper path-guard (strict) ok');
