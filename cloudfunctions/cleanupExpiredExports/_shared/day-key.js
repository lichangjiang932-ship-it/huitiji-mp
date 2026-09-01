// day-key.js: 配额桶的「业务日」统一取北京时间（UTC+8）。
//
// 背景：原先各处用 toISOString()（UTC 日）做配额 key，中国用户本地 0:00-8:00
// 仍算「昨天」的桶 → 额度在早上 8 点才翻篇，且凌晨调用跨桶计数错位，极反直觉。
// 2026-09 统一为北京时间日。
//
// 注意：docId/dateKey 含日期字段，切换当天所有配额桶会各多出一天额度
//（旧 UTC 桶被新 key 自然淘汰，无需迁移），一次性成本，可接受。
function cnDayKey() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

module.exports = { cnDayKey };
