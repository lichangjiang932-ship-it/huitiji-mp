// image-cache 真实行为测试（audit-fix #4：淘汰要 unlink 磁盘文件）
//
// 此前 TTL / LRU 淘汰只 delete 内存映射，磁盘文件留在 USER_DATA_PATH 直到写满配额。
// 这里用统一 wx harness 驱动真实模块，断言"淘汰 ⇒ unlink"，而不是断言源码字符串。
const assert = require('assert');
const { withWx } = require('./helpers/wx-mock.js');

const MOD = 'utils/image-cache.js';
const CACHE_KEY = '__img_cache_v1';
const DAY = 86400000;

// 1) TTL 过期淘汰：必须 unlink 旧文件，并重新下载
withWx({}, async (Img, wx) => {
  wx.__storage[CACHE_KEY] = { 'https://a/1.jpg': { path: '/tmp/userdata/old-1', at: Date.now() - 8 * DAY } };
  const p = await Img.localOf('https://a/1.jpg');
  assert.strictEqual(wx.__calls.unlink, 1, 'TTL 过期应 unlink 磁盘文件');
  assert.deepStrictEqual(wx.__unlinked, ['/tmp/userdata/old-1']);
  assert.strictEqual(wx.__calls.downloadFile, 1, '过期后应重新下载');
  assert.ok(p.startsWith('/tmp/userdata/dl-'), '应返回新下载的路径');
}, MOD);

// 2) 未过期命中：不 unlink、不重下
withWx({}, async (Img, wx) => {
  wx.__storage[CACHE_KEY] = { 'https://a/2.jpg': { path: '/tmp/userdata/fresh', at: Date.now() } };
  const p = await Img.localOf('https://a/2.jpg');
  assert.strictEqual(p, '/tmp/userdata/fresh');
  assert.strictEqual(wx.__calls.unlink, 0, '命中不应 unlink');
  assert.strictEqual(wx.__calls.downloadFile, 0, '命中不应下载');
}, MOD);

// 3) LRU 溢出淘汰：超过 200 条时删一半，且每个被删条目都 unlink
withWx({}, async (Img, wx) => {
  const m = {};
  for (let i = 0; i < 201; i++) m['https://a/x' + i] = { path: '/tmp/userdata/f' + i, at: 1000 + i };
  wx.__storage[CACHE_KEY] = m;
  await Img.localOf('https://a/new.jpg'); // 触发 setCache → 超限裁剪
  assert.strictEqual(wx.__calls.unlink, 100, `LRU 应 unlink 100 个最旧文件，实际 ${wx.__calls.unlink}`);
  // 被删的应是 at 最小的一批（最旧）
  assert.ok(wx.__unlinked.includes('/tmp/userdata/f0'), '最旧的条目应被淘汰');
  assert.ok(!wx.__unlinked.includes('/tmp/userdata/f200'), '最新的条目不应被淘汰');
}, MOD);

// 4) sweep 启动巡检：清掉过期条目及其磁盘文件，返回清理数
withWx({}, (Img, wx) => {
  wx.__storage[CACHE_KEY] = {
    old1: { path: '/tmp/userdata/o1', at: Date.now() - 9 * DAY },
    old2: { path: '/tmp/userdata/o2', at: Date.now() - 10 * DAY },
    fresh: { path: '/tmp/userdata/f', at: Date.now() }
  };
  const dropped = Img.sweep();
  assert.strictEqual(dropped, 2, 'sweep 应清理 2 个过期条目');
  assert.strictEqual(wx.__calls.unlink, 2, 'sweep 应 unlink 过期文件');
  assert.ok(wx.__unlinked.includes('/tmp/userdata/o1') && wx.__unlinked.includes('/tmp/userdata/o2'));
  assert.ok(!wx.__unlinked.includes('/tmp/userdata/f'), '未过期文件不应被删');
}, MOD);

// 5) clearCache：把所有磁盘文件一起删掉，而不是只丢索引
withWx({}, (Img, wx) => {
  wx.__storage[CACHE_KEY] = {
    a: { path: '/tmp/userdata/a', at: Date.now() },
    b: { path: '/tmp/userdata/b', at: Date.now() }
  };
  Img.clearCache();
  assert.strictEqual(wx.__calls.unlink, 2, 'clearCache 应 unlink 全部缓存文件');
}, MOD);

// 6) unlink 抛错不影响缓存逻辑（fail-safe）
withWx({
  getFileSystemManager: () => ({ unlink: () => { throw new Error('boom'); } })
}, async (Img, wx) => {
  wx.__storage[CACHE_KEY] = { 'https://a/3.jpg': { path: '/tmp/userdata/x', at: Date.now() - 8 * DAY } };
  const p = await Img.localOf('https://a/3.jpg');
  assert.ok(p.startsWith('/tmp/userdata/dl-'), 'unlink 失败仍应正常重新下载');
}, MOD);

setTimeout(() => console.log('utils image-cache behavior ok'), 10);
