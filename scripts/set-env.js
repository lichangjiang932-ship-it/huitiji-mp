#!/usr/bin/env node
// scripts/set-env.js
// 用法：node scripts/set-env.js <prod|staging|local>
// 生成 miniprogram/env.local.js（已 git-ignored）
//
// 环境 ID 维护在本脚本顶部 ENVS 表里；新增环境改这里即可。

const fs = require('fs');
const path = require('path');

// 从 package.json 读取版本号，自动注入 env.local.js，避免 app.js 手动同步版本号。
let APP_VERSION = '0.0.0';
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  APP_VERSION = pkg.version || APP_VERSION;
} catch (_) { /* 读不到 package.json 时用默认值 */ }

const ENVS = {
  prod:    { envId: 'cloud1-d1g5fya62f7319918', envType: 'prod',    label: '生产环境（线上小程序）' },
  staging: { envId: process.env.CB_STAGING_ENV_ID || '', envType: 'staging', label: '预发环境（提审 / 体验版）' },
  local:   { envId: '',                         envType: 'local',   label: '本地开发（不连云）' }
};

const target = (process.argv[2] || '').trim();

// P0-7: status 子命令 —— 不传参 / 传 status 都展示当前状态
if (!target || target === 'status') {
  const outPath = path.join(__dirname, '..', 'miniprogram', 'env.local.js');
  if (!fs.existsSync(outPath)) {
    console.log('[set-env] 当前状态：尚未生成 env.local.js');
    console.log(`可用环境：${Object.keys(ENVS).join(' | ')}`);
    Object.entries(ENVS).forEach(([k, v]) => console.log(`  ${k.padEnd(8)} envId=${v.envId || '(empty)'}  ${v.label}`));
    process.exit(target === 'status' ? 0 : 1);
  }
  try {
    delete require.cache[require.resolve(outPath)];
    const cur = require(outPath);
    console.log(`[set-env] 当前：envId=${cur.envId || '(empty)'} envType=${cur.envType}`);
  } catch (e) {
    console.log('[set-env] env.local.js 读取失败：', e.message);
  }
  console.log(`可用环境：${Object.keys(ENVS).join(' | ')}`);
  process.exit(0);
}

if (!ENVS[target]) {
  console.error(`[set-env] 未知环境: "${target}"`);
  console.error(`可用环境: ${Object.keys(ENVS).join(' | ')} | status`);
  process.exit(1);
}

const cfg = ENVS[target];
if (target === 'staging' && !cfg.envId) {
  console.error('[set-env] staging 未配置，拒绝回退到默认云环境（可能误连生产）。');
  console.error('请先设置 CB_STAGING_ENV_ID，或在 scripts/set-env.js 的 ENVS.staging 中填写预发 envId。');
  process.exit(1);
}
const outPath = path.join(__dirname, '..', 'miniprogram', 'env.local.js');
const banner = `// miniprogram/env.local.js
// 自动生成 by scripts/set-env.js —— 不要手改，不要 commit。
// 当前环境: ${cfg.label}
// 切换: node scripts/set-env.js <prod|staging|local>
`;
const body = `module.exports = ${JSON.stringify({ envId: cfg.envId, envType: cfg.envType, version: APP_VERSION }, null, 2)};
`;
fs.writeFileSync(outPath, banner + body, 'utf8');
console.log(`[set-env] -> ${target}  envId=${cfg.envId || '(empty)'}  写入 ${path.relative(process.cwd(), outPath)}`);
