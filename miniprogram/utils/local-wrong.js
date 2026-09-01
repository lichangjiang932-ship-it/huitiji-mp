const Log = require('../utils/log.js');
// miniprogram/utils/local-wrong.js
// 本地 wrongList 缓存的统一读写，替换 detail.js 中重复的 getStorageSync/setStorageSync 样板。
// 行为与原代码完全一致：读失败返回 []，写失败静默吞（try/catch）。

function readAll() {
  try { return wx.getStorageSync('wrongList') || []; } catch (_) { return []; }
}

function writeAll(list) {
  try { wx.setStorageSync('wrongList', list); } catch (e) { Log.warn('[local-wrong] writeAll 失败', e); }
}

function findById(id) {
  return readAll().find(x => (x._id || x.id) === id);
}

// 用 updater(item) -> newItem 更新匹配项；未匹配则原样返回。
// 返回更新后的整张表（已写回）。
function updateById(id, updater) {
  const list = readAll();
  const idx = list.findIndex(x => (x._id || x.id) === id);
  if (idx >= 0) {
    list[idx] = updater(list[idx]) || list[idx];
    writeAll(list);
  }
  return list;
}

function removeById(id) {
  const list = readAll().filter(x => (x._id || x.id) !== id);
  writeAll(list);
  return list;
}

module.exports = { readAll, writeAll, findById, updateById, removeById };
