// P1-9 缩略图分级：thumbOf 行为测试
// 验证：
//   1) 首次 thumbOf：下载原图 → compressImage 压缩 → copyFile 持久化 → 返回持久路径，写 __img_thumb_v1
//   2) 命中本地缩略图缓存：不再下载/压缩
//   3) 压缩失败：fail-open 回落原图本地路径
//   4) 缩略图缓存独立于原图缓存（__img_cache_v1），互不挤兑 LRU
//   5) 同一 key 并发只压缩一次（in-flight 去重）
//   6) 不同 maxSide 是不同缓存条目
//
// 注意：多个 withWx 必须串行 await —— image-cache 内部直接引用 global.wx，
// 并发 withWx 会让调用计数串台到后建的 wx 实例上（曾导致计数断言 0 !== 1）。
const assert = require('assert');
const { withWx } = require('./helpers/wx-mock.js');

const MOD = 'utils/image-cache.js';
const THUMB_KEY = '__img_thumb_v1';

(async () => {
  // 1) 首次生成链路
  await withWx({}, async (Img, wx) => {
    const p = await Img.thumbOf('https://a/big.jpg', 600);
    assert.ok(p.startsWith('/tmp/userdata/thumb-'), `应返回持久化路径，实际 ${p}`);
    assert.strictEqual(wx.__calls.downloadFile, 1, '首次应下载原图');
    assert.strictEqual(wx.__calls.compressImage, 1, '首次应压缩');
    assert.strictEqual(wx.__calls.copyFile, 1, '压缩产物应拷贝到持久目录');
    const tc = wx.__storage[THUMB_KEY];
    assert.ok(tc && tc['https://a/big.jpg#600'], '缩略图缓存应写入 __img_thumb_v1');
    assert.strictEqual(tc['https://a/big.jpg#600'].path, p);
  }, MOD);

  // 2) 命中缓存：零网络
  await withWx({}, async (Img, wx) => {
    wx.__storage[THUMB_KEY] = {
      'https://a/big.jpg#600': { path: '/tmp/userdata/thumb-hit.jpg', at: Date.now() }
    };
    const p = await Img.thumbOf('https://a/big.jpg', 600);
    assert.strictEqual(p, '/tmp/userdata/thumb-hit.jpg');
    assert.strictEqual(wx.__calls.downloadFile, 0, '命中不应下载原图');
    assert.strictEqual(wx.__calls.compressImage, 0, '命中不应压缩');
    assert.strictEqual(wx.__calls.copyFile, 0, '命中不应拷贝');
  }, MOD);

  // 3) 压缩失败：fail-open 回落原图本地路径
  await withWx({
    compressImage: ({ fail }) => { fail && fail({ errMsg: 'compress fail' }); }
  }, async (Img, _wx) => {
    const p = await Img.thumbOf('https://a/big.jpg', 600);
    assert.ok(p.startsWith('/tmp/userdata/dl-'), `压缩失败应回落原图本地路径，实际 ${p}`);
  }, MOD);

  // 4) 缩略图缓存与原图缓存独立：原图缓存塞满 201 条触发 LRU 时，缩略图条目不受影响
  await withWx({}, async (Img, wx) => {
    const m = {};
    for (let i = 0; i < 201; i++) m['https://a/x' + i] = { path: '/tmp/userdata/f' + i, at: 1000 + i };
    wx.__storage['__img_cache_v1'] = m;
    wx.__storage[THUMB_KEY] = {
      'https://a/keep.jpg#600': { path: '/tmp/userdata/thumb-keep.jpg', at: Date.now() }
    };
    await Img.thumbOf('https://a/keep.jpg', 600); // 命中缩略图
    await Img.localOf('https://a/new.jpg');        // 触发原图 LRU 裁剪
    const tc2 = wx.__storage[THUMB_KEY];
    assert.ok(tc2 && tc2['https://a/keep.jpg#600'], '原图 LRU 裁剪不应影响缩略图缓存');
  }, MOD);

  // 5) in-flight 去重：同一 key 并发只压缩一次
  await withWx({}, async (Img, wx) => {
    const [p1, p2] = await Promise.all([
      Img.thumbOf('https://a/dup.jpg', 300),
      Img.thumbOf('https://a/dup.jpg', 300)
    ]);
    assert.strictEqual(p1, p2, '并发应返回同一路径');
    assert.strictEqual(wx.__calls.downloadFile, 1, '并发只应下载一次原图');
    assert.strictEqual(wx.__calls.compressImage, 1, '并发只应压缩一次');
  }, MOD);

  // 6) 不同 maxSide 是不同缓存条目
  await withWx({}, async (Img, wx) => {
    wx.__storage[THUMB_KEY] = {
      'https://a/size.jpg#600': { path: '/tmp/userdata/thumb-600.jpg', at: Date.now() }
    };
    const p600 = await Img.thumbOf('https://a/size.jpg', 600);
    const p300 = await Img.thumbOf('https://a/size.jpg', 300);
    assert.strictEqual(p600, '/tmp/userdata/thumb-600.jpg', '600 命中缓存');
    assert.ok(p300.startsWith('/tmp/userdata/thumb-'), '300 未命中应重新生成');
  }, MOD);

  console.log('thumb-cache behavior ok');
})().catch(e => { console.error(e); process.exit(1); });
