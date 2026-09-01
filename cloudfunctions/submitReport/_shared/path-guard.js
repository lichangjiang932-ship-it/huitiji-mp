// path-guard: 云存储 fileID 归属校验工具
//
// 微信云开发不支持跨云函数 require，本文件需通过 scripts/sync-common.sh
// 复制到各云函数的 _shared/ 目录使用。
//
// 关键点：用 path 段精确匹配而不是 includes，避免 `cloud://e/wrongs/oVICTIM/foo_oABC_x.jpg`
// 这类把目标 openid 拼到文件名里的伪造路径被放行。
//
// 增强点 (P0-4)：
//   1. openid 段必须作为目录名出现（不能是文件名中包含 openid 片段）
//   2. openid 必须出现在合理的路径层级中（如 wrongs/<openid>/ 或 users/<openid>/）
//   3. 排除弱匹配场景：openid 出现在顶级段但无业务子目录（如 cloud://e/oABC/file.jpg）

// 严格 path 段匹配：filePath 按 '/' 切分后，必须有某一段 === openid
// 且该段必须作为目录名出现（即该段后面还有路径内容，不是文件名的最后一段）
function isOwnedPath(filePath, openid) {
  if (!filePath || !openid) return false;
  const s = String(filePath);
  // 抽出 cloud://<env>/<rest> 中的 rest；若不是 cloud:// 也按原样切分（兼容 tmp/openid/x.jpg）
  const m = s.match(/^cloud:\/\/[^/]+\/(.+)$/);
  const rest = m ? m[1] : s;
  const parts = rest.split('/');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === openid) {
      // openid 必须是目录名（后面还有段），不能是最后一段（文件名）
      // 防止 foo_oABC_x.jpg 这类文件名包含 openid 作为子串被绕过
      if (i < parts.length - 1) return true;
    }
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

// 强化校验：openid 匹配段必须在合理的业务目录下
// 允许的父目录：wrongs, users, papers, books 等业务目录
// 防止 openid 出现在非预期位置（如 cloud://e/oABC 裸放）
// 单数 wrong/avatar 是 utils/cloud.js#uploadImage 现网用的前缀；保留复数兼容历史与未来规范。
const ALLOWED_PARENT_DIRS = new Set([
  'wrongs', 'wrong',
  'users', 'user',
  'papers', 'paper',
  'books', 'book',
  'messages', 'message',
  'exports',
  'avatars', 'avatar',
  // erase-handwriting 输入/输出前缀（前端 erase.js uploadImage(..., 'erase')；
  // eraseHandwriting 自身回写 erased/<openid>/...）。
  'erase', 'erased',
  // report.js uploadImage(..., 'report') 用户反馈截图
  'report', 'reports',
  // detail.js shootAnswer uploadImage(..., 'answer') 用户拍的「真实答案」图（Phase 2 AI 答案比对要读它）
  'answer', 'answers',
  // 单次试卷分析前端上传前缀（packageTool/paper-analysis）
  'paper-analysis',
  // 夸克识别裁出的图形文件（quarkRecognize 云函数输出）
  'quark-figure'
]);
function isOwnedPathStrict(filePath, openid) {
  if (!filePath || !openid) return false;
  const s = String(filePath);
  // 严格模式只接受真实云存储 fileID，避免把相对路径/临时路径持久化后交给服务端高权限 API。
  if (!/^cloud:\/\/[^/]+\//.test(s)) return false;
  const m = s.match(/^cloud:\/\/[^/]+\/(.+)$/);
  if (!m) return false;
  const rest = m[1];
  const parts = rest.split('/');
  // 禁止空段与路径跳转写法；即使云存储当前不解析 ..，守卫也不依赖该实现细节。
  if (parts.some(p => !p || p === '.' || p === '..')) return false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === openid) {
      // 1. openid 必须是目录（后面还有段）
      if (i >= parts.length - 1) return false;
      // 2. 父目录必须在白名单中
      if (i === 0) return false; // 不能是顶层：cloud://e/oABC/xxx.jpg
      return ALLOWED_PARENT_DIRS.has(parts[i - 1]);
    }
  }
  return false;
}

module.exports = { isOwnedPath, isCanonicalPath, isOwnedPathStrict };
