#!/usr/bin/env node
// scripts/bench-load.js · D3 性能基准压测
//
// 模拟 N 并发 × M 轮调用核心云函数, 输出 P50/P95/P99 + 错误率 + 单云函数错误码分布.
//
// 用法:
//   node scripts/bench-load.js                       # 默认 50 并发 × 20 轮 listMine + searchWrongs
//   node scripts/bench-load.js --c 100 --rounds 30   # 100 并发 × 30 轮
//   node scripts/bench-load.js --fn listMine         # 只跑某一个云函数
//   node scripts/bench-load.js --base http://...     # 自定义网关 (默认走 CB_ENV_ID 调云开发 callFunction)
//
// 鉴权: 需要 CB_ENV_ID + TENCENTCLOUD_SECRETID/SECRETKEY (跟 init-db.js 同)
//
// 不直连云开发数据库, 只压云函数 (因为云函数是真实瓶颈)
// dryRun=true 时不实际调用云端, 只 mock 输出 (便于本地验脚本)

'use strict';

const fs = require('fs');
const path = require('path');

// --- 参数解析 ---
const argv = process.argv.slice(2);
function flag(name, def) {
  const i = argv.indexOf('--' + name);
  if (i < 0) return def;
  return argv[i + 1];
}
function bool(name) { return argv.includes('--' + name); }

const CONCURRENCY = Number(flag('c', 50));
const ROUNDS = Number(flag('rounds', 20));
const ONLY_FN = flag('fn', '');
const DRY_RUN = bool('dryRun');

const SCENARIOS = [
  { name: 'listMine',       data: () => ({ kind: 'home' }) },
  { name: 'searchWrongs',   data: () => ({ keyword: '函数', limit: 10 }) },
  { name: 'aiAnalyzeWrong', data: () => ({ fileID: 'cloud://test/x.png' }) }, // 会被 fileID 校验拒, 测错误路径 RT
].filter(s => !ONLY_FN || s.name === ONLY_FN);

// --- 鉴权与 SDK ---
let CloudBase = null;
let cb = null;
if (!DRY_RUN) {
  try { CloudBase = require('@cloudbase/manager-node'); }
  catch (_) { console.error('需要 @cloudbase/manager-node, 已在 devDependencies'); process.exit(1); }
  const secretId  = process.env.TENCENTCLOUD_SECRETID  || process.env.TCB_SECRET_ID;
  const secretKey = process.env.TENCENTCLOUD_SECRETKEY || process.env.TCB_SECRET_KEY;
  let envId = process.env.CB_ENV_ID;
  if (!envId) {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cloudbaserc.json'), 'utf8'));
      envId = cfg.envId;
    } catch (_) { /* ignore */ }
  }
  if (!secretId || !secretKey || !envId) {
    console.error('缺鉴权: 设 TENCENTCLOUD_SECRETID/SECRETKEY + CB_ENV_ID 后再跑');
    process.exit(1);
  }
  cb = CloudBase.init({ secretId, secretKey, envId });
}

// --- 单次调用 ---
async function invoke(name, data) {
  const t0 = Date.now();
  let ok = false, code = '', err = '';
  try {
    if (DRY_RUN) {
      await new Promise(r => setTimeout(r, Math.random() * 80 + 20));
      ok = Math.random() < 0.92;
      code = ok ? '' : 'mock_err';
    } else {
      const r = await cb.functions.invokeFunction(name, data || {});
      const parsed = typeof r === 'string' ? JSON.parse(r) : r;
      ok = parsed && parsed.ok !== false;
      code = parsed && parsed.code ? parsed.code : '';
    }
  } catch (e) {
    err = (e && e.message) || String(e);
    code = 'sdk_throw';
  }
  return { rt: Date.now() - t0, ok, code, err };
}

// --- 跑一个 scenario ---
async function runScenario(s) {
  const total = CONCURRENCY * ROUNDS;
  const samples = [];
  let cursor = 0;
  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= total) return;
      const r = await invoke(s.name, s.data());
      samples.push(r);
      if ((samples.length % 50) === 0) process.stderr.write('.');
    }
  }
  const tStart = Date.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const elapsed = Date.now() - tStart;
  process.stderr.write('\n');
  return { name: s.name, samples, elapsed, total };
}

function pct(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

function report(r) {
  const rts = r.samples.map(x => x.rt);
  const okCount = r.samples.filter(x => x.ok).length;
  const codeCount = {};
  r.samples.filter(x => !x.ok).forEach(x => {
    const k = x.code || 'unknown';
    codeCount[k] = (codeCount[k] || 0) + 1;
  });
  return {
    name: r.name,
    total: r.total,
    okRate: (okCount / r.total * 100).toFixed(1) + '%',
    qps: (r.total / (r.elapsed / 1000)).toFixed(1),
    p50: pct(rts, 0.5),
    p95: pct(rts, 0.95),
    p99: pct(rts, 0.99),
    max: Math.max(...rts),
    errors: codeCount
  };
}

// --- 主 ---
(async () => {
  console.log(`bench-load: ${CONCURRENCY} 并发 × ${ROUNDS} 轮 × ${SCENARIOS.length} scenario, dryRun=${DRY_RUN}`);
  const all = [];
  for (const s of SCENARIOS) {
    console.log(`\n>>> ${s.name}`);
    const r = await runScenario(s);
    const rep = report(r);
    all.push(rep);
    console.log(`  total=${rep.total} qps=${rep.qps} ok=${rep.okRate}`);
    console.log(`  p50=${rep.p50}ms p95=${rep.p95}ms p99=${rep.p99}ms max=${rep.max}ms`);
    if (Object.keys(rep.errors).length) console.log(`  errors:`, rep.errors);
  }
  // 落盘报告
  const out = path.join(__dirname, '..', 'bench-report.json');
  fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), CONCURRENCY, ROUNDS, scenarios: all }, null, 2));
  console.log(`\n报告: ${out}`);
})().catch(e => { console.error(e); process.exit(1); });
