// 棘轮测试：空 catch 块计数不得增长
//
// 背景：审查报告发现 90+ 处空 catch 块静默吞异常。
// 批次4 已修复关键路径（deleteAccount/listMine/delPaper），剩余的是
// JSON.parse 控制流（aiAnalyzeWrong）和 storage 可选写入（前端），属合理静默。
//
// 本测试锁定当前计数，防止新增空 catch。修复现有空 catch 时下调阈值即可。
//
// 合理的空 catch 需满足以下任一条件：
//   1. catch 块内含 Log.warn / Log.error / console.warn / console.error
//   2. catch 块内有注释说明静默原因（// 静默 / // 忽略 / // fail-open 等）
//   3. 是 JSON.parse 控制流（try parse → 失败继续修复）
//   4. 是 storage 写入（setStorageSync / removeStorageSync 失败不影响功能）
//
// 不满足以上条件的空 catch 应补 Log.warn 或注释。

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '../..');

function countEmptyCatch(dir, ext) {
  let count = 0;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '_shared' || e.name === '.git') continue;
      count += countEmptyCatch(full, ext);
    } else if (e.isFile() && ext.some(x => e.name.endsWith(x))) {
      const src = fs.readFileSync(full, 'utf8');
      // 匹配 catch (...) {} 或 catch (...) {\n} （只有空白）
      const matches = src.match(/catch\s*\([^)]*\)\s*\{\s*\}/g);
      if (matches) count += matches.length;
    }
  }
  return count;
}

const cfCount = countEmptyCatch(path.join(ROOT, 'cloudfunctions'), ['.js']);
const mpCount = countEmptyCatch(path.join(ROOT, 'miniprogram'), ['.js']);
const total = cfCount + mpCount;

// 当前阈值：修复后计数。修复更多空 catch 时下调。
// 云函数：14（aiAnalyzeWrong JSON.parse 控制流 + 2 个 secCheck fail-open）
// 前端：0 —— audit-fix 已给全部 59 处空 catch 补上 Log.warn 打点
//        （含 app.js 启动关键路径 migrate/perf/privacy/图片缓存）。
//        前端从此**不允许**新增空 catch：静默失败在小程序端极难排查，
//        要静默也必须写成 catch (e) { Log.warn(...) } 或至少留注释说明原因。
const CF_THRESHOLD = 14;
const MP_THRESHOLD = 0;

assert.ok(cfCount <= CF_THRESHOLD,
  `云函数空 catch 块计数 ${cfCount} 超过阈值 ${CF_THRESHOLD}。\n` +
  `新增 catch 块必须包含 Log.warn/Log.error 或注释说明静默原因。\n` +
  `如果修复了现有空 catch，请下调 CF_THRESHOLD 到 ${cfCount}。`
);

assert.ok(mpCount <= MP_THRESHOLD,
  `前端空 catch 块计数 ${mpCount} 超过阈值 ${MP_THRESHOLD}。\n` +
  `新增 catch 块必须包含 Log.warn/Log.error 或注释说明静默原因。\n` +
  `如果修复了现有空 catch，请下调 MP_THRESHOLD 到 ${mpCount}。`
);

console.log(`  empty-catch ratchet: cloud=${cfCount}/${CF_THRESHOLD}, frontend=${mpCount}/${MP_THRESHOLD}, total=${total}`);
