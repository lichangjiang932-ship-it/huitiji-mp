// 主包/分包体积巡检（无依赖，纯 fs 统计）
//
// 微信硬限制：单个分包 ≤ 2MB，所有包合计 ≤ 20MB。
// 主包塞太多会拖慢冷启动（首屏要等整个主包下载完），所以这里既报体积也报趋势。
//
// 用法：node scripts/check-size.js [--json]
// CI 里跑：超过 MAIN_WARN_KB 只告警，超过 PKG_LIMIT_KB 直接失败。
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');

// 单包硬上限（微信平台限制）
const PKG_LIMIT_KB = 2048;
// 主包告警线：留出余量，越界先提醒再说
const MAIN_WARN_KB = 1024;

// 参与体积统计的文件类型（图片等资源也算，它们才是大头）
const COUNTED = new Set(['.js', '.wxml', '.wxss', '.json', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.wxs']);

function dirSize(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'miniprogram_npm') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) total += dirSize(full);
    else if (COUNTED.has(path.extname(e.name))) total += fs.statSync(full).size;
  }
  return total;
}

const kb = b => Math.round(b / 1024);

const appJson = JSON.parse(fs.readFileSync(path.join(MP, 'app.json'), 'utf8'));
const subRoots = (appJson.subPackages || []).map(s => s.root);

// 主包 = miniprogram 全量 - 各分包目录
let mainBytes = dirSize(MP);
const subs = subRoots.map(r => {
  const b = dirSize(path.join(MP, r));
  mainBytes -= b;
  return { root: r, kb: kb(b) };
});

const report = { main: kb(mainBytes), subs, totalKb: kb(mainBytes) + subs.reduce((a, s) => a + s.kb, 0) };

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`[size] 主包 ${report.main}KB (告警线 ${MAIN_WARN_KB}KB / 硬上限 ${PKG_LIMIT_KB}KB)`);
  subs.forEach(s => console.log(`[size] 分包 ${s.root} ${s.kb}KB`));
  console.log(`[size] 合计 ${report.totalKb}KB`);
}

let failed = false;
for (const p of [{ root: '主包', kb: report.main }, ...subs]) {
  if (p.kb > PKG_LIMIT_KB) {
    console.error(`[size] ✗ ${p.root} ${p.kb}KB 超过单包硬上限 ${PKG_LIMIT_KB}KB —— 会被微信拒绝上传`);
    failed = true;
  }
}
if (!failed && report.main > MAIN_WARN_KB) {
  console.warn(`[size] ! 主包 ${report.main}KB 超过告警线 ${MAIN_WARN_KB}KB，建议把非首屏页面下沉分包`);
}
if (failed) process.exit(1);
console.log('[size] ok');
