const Log = require('./log.js');
// utils/migrate.js · 本地 storage 版本迁移
// 在 app.onLaunch 早期调用 runMigrations()，保证老用户升级 0.1→0.2→... 不崩
//
// 规则：
//   - VERSION_KEY 存当前数据版本（不是 app version，是 storage schema version）
//   - 老用户首次进来 VERSION_KEY 为空 → 视为 v0，依次跑所有 migrate
//   - 每个 migrate 必须 idempotent（重跑不出问题）
//   - 任何失败只 warn 不抛，最坏退化到默认值

const VERSION_KEY = '__storage_schema_v';
const CURRENT = 3;

const migrations = {
  // v0 → v1: 旧版 'wrongList' 数组里可能有 grade 为英文字符串 → 全清空非中文
  1: () => {
    const list = wx.getStorageSync('wrongList') || [];
    if (!Array.isArray(list) || !list.length) return;
    list.forEach(w => {
      if (w && typeof w.grade === 'string' && /^[a-zA-Z]/.test(w.grade)) w.grade = '';
    });
    wx.setStorageSync('wrongList', list);
  },
  // v1 → v2: 旧用户 user 对象里 region 默认值 '河南' 改为留空
  2: () => {
    const u = wx.getStorageSync('user');
    if (u && u.region === '河南') {
      delete u.region;
      wx.setStorageSync('user', u);
    }
  },
  // v2 → v3: 老用户的 __err_log 可能没大小限制，截到 50 条
  3: () => {
    const log = wx.getStorageSync('__err_log');
    if (Array.isArray(log) && log.length > 50) {
      wx.setStorageSync('__err_log', log.slice(0, 50));
    }
  }
};

function runMigrations() {
  try {
    const from = Number(wx.getStorageSync(VERSION_KEY)) || 0;
    if (from >= CURRENT) return { from, to: CURRENT, ran: 0 };
    let ran = 0;
    for (let v = from + 1; v <= CURRENT; v++) {
      try {
        migrations[v] && migrations[v]();
        ran++;
      } catch (e) {
        Log.warn('[migrate] v' + v + ' failed:', e);
      }
    }
    wx.setStorageSync(VERSION_KEY, CURRENT);
    return { from, to: CURRENT, ran };
  } catch (e) {
    Log.warn('[migrate] aborted:', e);
    return { from: 0, to: CURRENT, ran: 0, err: String(e) };
  }
}

module.exports = { runMigrations, CURRENT, VERSION_KEY };
