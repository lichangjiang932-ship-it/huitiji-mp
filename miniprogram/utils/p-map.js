// utils/p-map.js · 简易并发限流
// 用法：await pMap(items, 2, async (item, idx) => ...)
async function pMap(items, concurrency, fn) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const c = Math.max(1, Math.min(concurrency | 0 || 1, list.length));
  const results = new Array(list.length);
  let cursor = 0;
  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= list.length) return;
      try {
        results[idx] = await fn(list[idx], idx);
      } catch (e) {
        results[idx] = { __err: e };
      }
    }
  }
  await Promise.all(Array.from({ length: c }, worker));
  return results;
}

module.exports = { pMap };
