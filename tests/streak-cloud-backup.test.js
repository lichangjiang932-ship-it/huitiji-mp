// streak 云端备份（2026-06-01）：换设备 / 重新登录后通过 mergeFromCloud 大并集恢复。
// 覆盖：
//   ① utils/streak.js#mergeFromCloud 取大并集（数值、日期、badges/subjects 数组）
//   ② mergeFromCloud 不触发上行 callFunction（_silentSave 抑制回环）
//   ③ saveStreak 触发 syncStreak 上行（防抖 2s 内多次合并成一次）
//   ④ cloudfunctions/syncStreak/index.js 白名单 + 服务端取大并集
//   ⑤ quickstart 返回 users.streak 子文档（包含路径检查，无需运行云端）
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// ===== ① + ② + ③ utils/streak.js 行为测试 =====
(function frontendTest() {
  const storage = {};
  const callFunctionCalls = [];
  const appState = { globalData: { privacyAgreed: false } };
  let now = 0;
  const timers = [];
  const origGetApp = global.getApp;
  global.getApp = () => appState;

  global.wx = {
    getStorageSync: (k) => storage[k],
    setStorageSync: (k, v) => { storage[k] = v; },
    removeStorageSync: (k) => { delete storage[k]; },
    showToast: () => {},
    vibrateShort: () => {},
    cloud: {
      callFunction: (opts) => { callFunctionCalls.push(opts); },
    },
  };

  // 用「拦截 setTimeout」让 2s 防抖在测试里可手动推进
  const origSetTimeout = setTimeout;
  let timerId = 0;
  global.setTimeout = (fn, ms) => {
    if (ms >= 1000) { timerId += 1; timers.push({ id: timerId, fn, due: now + ms }); return timerId; }
    return origSetTimeout(fn, ms);
  };
  function advanceTime(ms) {
    now += ms;
    while (timers.length && timers[0].due <= now) {
      const t = timers.shift();
      try { t.fn(); } catch (e) {}
    }
  }

  // 清缓存重新加载模块
  delete require.cache[require.resolve('../miniprogram/utils/streak.js')];
  const Streak = require('../miniprogram/utils/streak.js');

  delete storage.streak;

  // 测试用的「今天/昨天」key —— 与 streak.js#localDateKey 同口径（本地时区）
  function dateKey(offsetDays = 0) {
    const d = new Date(Date.now() + offsetDays * 86400000);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  const TODAY = dateKey(0);
  const YESTERDAY = dateKey(-1);

  // ① 本地空 → 云端有，且 lastActiveDate 已断签（旧日期既非今天也非昨天）
  //    → 数值并集仍取云端，但 currentStreak 校正归 0（断签复活 bug 修复）
  let merged = Streak.mergeFromCloud({
    currentStreak: 5,
    longestStreak: 12,
    lastActiveDate: '2026-05-30',
    totalPractice: 80,
    badges: ['firstWrong', 'streak7'],
    subjects: ['math', 'physics'],
  });
  assert.strictEqual(merged.currentStreak, 0,
    '云端 lastActiveDate 已断签时 currentStreak 应归 0（不从旧高值复活）');
  assert.strictEqual(merged.longestStreak, 12, 'longestStreak 仍取大并集（永不回退）');
  assert.strictEqual(merged.totalPractice, 80, '本地空时应采用云端 totalPractice');
  assert.deepStrictEqual(merged.badges.sort(), ['firstWrong', 'streak7'].sort());

  // ①b 云端 lastActiveDate 是昨天（未断签）→ currentStreak 保留（校正不误伤）
  delete storage.streak;
  merged = Streak.mergeFromCloud({
    currentStreak: 5,
    longestStreak: 12,
    lastActiveDate: YESTERDAY,
    totalPractice: 80,
    badges: [],
    subjects: [],
  });
  assert.strictEqual(merged.currentStreak, 5, '昨天活跃（未断签）应保留 currentStreak');
  assert.strictEqual(merged.lastActiveDate, YESTERDAY);

  // ①c 云端 lastActiveDate 是今天 → currentStreak 保留
  delete storage.streak;
  merged = Streak.mergeFromCloud({
    currentStreak: 7,
    longestStreak: 12,
    lastActiveDate: TODAY,
    totalPractice: 80,
    badges: [],
    subjects: [],
  });
  assert.strictEqual(merged.currentStreak, 7, '今天活跃应保留 currentStreak');

  delete storage.streak;

  // ② mergeFromCloud 不应触发云端上行（_silentSave 抑制）
  assert.strictEqual(callFunctionCalls.length, 0,
    'mergeFromCloud 不应触发 syncStreak 上行（避免回环）');

  // ③ 推进时间 5s，验证 mergeFromCloud 本身没排队任何 timer
  advanceTime(5000);
  assert.strictEqual(callFunctionCalls.length, 0,
    'mergeFromCloud 后即便 5s 后也不应有上行');

  // ④ 本地有较高数值 + 不同 badges → 大并集合并
  //    两端 lastActiveDate 都早于昨天（断签）→ currentStreak 校正归 0
  storage.streak = {
    currentStreak: 10,             // > 云端 5
    longestStreak: 8,              // < 云端 12 (取云端)
    lastActiveDate: '2026-05-29',  // 早于云端
    totalPractice: 100,            // > 云端 80
    badges: ['firstWrong', 'composer'],   // 与云端有交、有异
    subjects: ['math', 'chinese'],        // 与云端有交、有异
  };
  merged = Streak.mergeFromCloud({
    currentStreak: 5,
    longestStreak: 12,
    lastActiveDate: '2026-05-30',
    totalPractice: 80,
    badges: ['firstWrong', 'streak7'],
    subjects: ['math', 'physics'],
  });
  assert.strictEqual(merged.currentStreak, 0,
    '合并后 lastActiveDate 已断签 → currentStreak 归 0（不复活旧高值）');
  assert.strictEqual(merged.longestStreak, 12, '数值字段取较大值（云端领先）');
  assert.strictEqual(merged.totalPractice, 100, 'totalPractice 应取较大');
  assert.strictEqual(merged.lastActiveDate, '2026-05-30', 'lastActiveDate 取较新');
  assert.deepStrictEqual(merged.badges.sort(), ['composer', 'firstWrong', 'streak7'].sort(),
    'badges 取并集（永不丢成就）');
  assert.deepStrictEqual(merged.subjects.sort(), ['chinese', 'math', 'physics'].sort(),
    'subjects 取并集');

  // ⑤ 未同意当前隐私协议时，saveStreak 不能触发云端上行
  callFunctionCalls.length = 0;
  Streak.recordPractice();
  advanceTime(2000);
  assert.strictEqual(callFunctionCalls.length, 0,
    '未同意隐私协议时不应 syncStreak 上行');

  // ⑥ 同意后 saveStreak 触发上行；2s 内多次 saveStreak 合并成一次 callFunction
  appState.globalData.privacyAgreed = true;
  callFunctionCalls.length = 0;
  Streak.recordPractice();           // saveStreak #1
  Streak.recordPractice();           // saveStreak #2
  Streak.recordFirstWrong();         // saveStreak (firstWrong 已解锁不会再写，但 recordPractice 已经触发)
  assert.strictEqual(callFunctionCalls.length, 0,
    '同步阶段不应立刻 callFunction（防抖中）');

  advanceTime(2000);  // 推进到 2s
  assert.strictEqual(callFunctionCalls.length, 1,
    '2s 内多次 saveStreak 应合并为 1 次 syncStreak 上行');
  assert.strictEqual(callFunctionCalls[0].name, 'syncStreak');
  assert.ok(callFunctionCalls[0].data && callFunctionCalls[0].data.patch,
    'syncStreak 入参应有 patch 字段');
  // patch 应含所有 streak 关键字段
  const patch = callFunctionCalls[0].data.patch;
  ['currentStreak', 'longestStreak', 'lastActiveDate', 'totalPractice', 'badges', 'subjects']
    .forEach(k => assert.ok(k in patch, `patch 应包含 ${k}`));

  // 恢复
  global.setTimeout = origSetTimeout;
  global.getApp = origGetApp;
  console.log('streak-cloud-backup ① ② ③ frontend ok');
})();

// ===== ④ cloudfunctions/syncStreak/index.js 静态校验 =====
(function syncStreakStatic() {
  const fp = path.join(__dirname, '../cloudfunctions/syncStreak/index.js');
  assert.ok(fs.existsSync(fp), 'cloudfunctions/syncStreak/index.js 缺失');
  const src = fs.readFileSync(fp, 'utf8');
  // 鉴权
  assert.ok(/cloud\.getWXContext\(\)\.OPENID/.test(src), 'syncStreak 必须读 OPENID');
  assert.ok(/unauthenticated/.test(src), 'syncStreak 必须拒绝未登录');
  // 白名单字段（不含 vip / openid / ageGroup 等敏感字段）
  assert.ok(!/event\.vip|event\.vipExpireAt|event\.ageGroup|event\.openid/.test(src),
    'syncStreak 不允许写敏感字段');
  // 取大并集
  assert.ok(/Math\.max/.test(src), 'syncStreak 数值字段应 Math.max');
  // 并集（Set 或 Array.from）
  assert.ok(/Set|union/.test(src), 'syncStreak 数组字段应取并集');
  // 写 users.streak
  assert.ok(/users/.test(src) && /streak/.test(src), 'syncStreak 应写 users.streak');
  // package.json
  const pkg = path.join(__dirname, '../cloudfunctions/syncStreak/package.json');
  assert.ok(fs.existsSync(pkg), 'syncStreak/package.json 缺失');
  console.log('streak-cloud-backup ④ syncStreak static ok');
})();

// ===== ⑤ quickstart 返回 streak =====
(function quickstartReturnStreak() {
  const fp = path.join(__dirname, '../cloudfunctions/quickstart/index.js');
  const src = fs.readFileSync(fp, 'utf8');
  assert.ok(/streak/.test(src), 'quickstart 应读取 users.streak');
  assert.ok(/return\s*\{[\s\S]*streak[\s\S]*\}/.test(src), 'quickstart 返回值应含 streak');
  console.log('streak-cloud-backup ⑤ quickstart ok');
})();

// ===== ⑥ app.js onLaunch 链入 =====
(function appLaunchHookup() {
  const fp = path.join(__dirname, '../miniprogram/app.js');
  const src = fs.readFileSync(fp, 'utf8');
  assert.ok(/mergeFromCloud/.test(src),
    'app.js onLaunch 应调 Streak.mergeFromCloud(r.streak)');
  assert.ok(/r\.result[\s\S]{0,40}streak/.test(src),
    'app.js 应取 quickstart r.result.streak');
  console.log('streak-cloud-backup ⑥ app.js hookup ok');
})();
