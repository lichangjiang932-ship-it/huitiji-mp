// path-guard: 云存储 fileID 归属校验工具
//
// 微信云开发不支持跨云函数 require，本文件需通过 scripts/sync-common.sh
// 复制到各云函数的 _shared/ 目录使用。
//
// 关键点：用 path 段精确匹配而不是 includes，避免 `cloud://e/wrongs/oVICTIM/foo_oABC_x.jpg`
// 这类把目标 openid 拼到文件名里的伪造路径被放行。

// 严格 path 段匹配：filePath 按 '/' 切分后，必须有某一段 === openid
function isOwnedPath(filePath, openid) {
  if (!filePath || !openid) return false;
  const s = String(filePath);
  // 抽出 cloud://<env>/<rest> 中的 rest；若不是 cloud:// 也按原样切分（兼容 tmp/openid/x.jpg）
  const m = s.match(/^cloud:\/\/[^/]+\/(.+)$/);
  const rest = m ? m[1] : s;
  const parts = rest.split('/');
  for (const p of parts) {
    if (p === openid) return true;
  }
  return false;
}

// 推荐新文件用的规范前缀：cloud://<env>/users/<openid>/...
function isCanonicalPath(filePath, openid) {
  if (!filePath || !openid) return false;
  const s = String(filePath);
  const m = s.match(/^cloud:\/\/[^/]+\/users\/([^/]+)\//);
  if (!m) return false;
  return m[1] === openid;
}

module.exports = { isOwnedPath, isCanonicalPath };
