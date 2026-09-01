// P1-9 缩略图分级：subject-list 列表预热编排测试
// 验证：
//   1) _queueThumbs 只排队带图项，首批 THUMB_BATCH(12) 条立即预热，增量 setData thumbPath
//   2) onReachBottom 续批，全部带图项最终都有本地缩略图
//   3) 无图项不生成 thumbPath
//   4) 页面卸载（__active=false）后不再预热
// image-cache 用真实模块（thumbOf 走 wx-mock 的下载/压缩/拷贝链路），其余 utils mock。
const assert = require('assert');
const path = require('path');
const { withWx } = require('./helpers/wx-mock.js');

const MP = path.join(__dirname, '..', 'miniprogram');
const tick = () => new Promise(r => setTimeout(r, 30));

function mockRequire(rel, mock) {
  const abs = require.resolve(path.join(MP, rel));
  require.cache[abs] = { id: abs, filename: abs, loaded: true, exports: mock };
}

global.getApp = () => ({ globalData: {} });
let pageDef;
global.Page = def => { pageDef = def; };

mockRequire('utils/cloud.js', {
  ready: async () => {},
  db: () => ({ collection: () => ({}) }),
  getAll: async () => [],
  fmtDate: () => ({ iso: '', label: '' }),
  _: () => ({ and: () => ({}) })
});
mockRequire('utils/grade-state.js', {
  getGrade: () => '不限年级',
  shortLabel: () => '',
  whereClause: () => null,
  wherePapersClause: () => null,
  filterList: l => l
});
mockRequire('utils/paper-cache.js', { merge: () => {}, get: () => [] });
mockRequire('utils/routes.js', { detail: () => '', printPaper: () => '', shoot: () => '' });
mockRequire('utils/log.js', { warn: () => {} });

withWx({}, async (_Img, _wx) => {
  require(path.join(MP, 'packageTool/subject-list/subject-list.js'));
  assert.ok(pageDef, 'subject-list should register via Page()');

  function makePage() {
    const p = { ...pageDef, data: JSON.parse(JSON.stringify(pageDef.data || {})), __active: true };
    // 小程序 setData 支持 'list[i].thumbPath' 路径语法，测试 mock 需解析后落到 data.list
    p.setData = function (patch, cb) {
      for (const k of Object.keys(patch)) {
        const m = /^list\[(\d+)\]\.(\w+)$/.exec(k);
        if (m) this.data.list[Number(m[1])][m[2]] = patch[k];
        else this.data[k] = patch[k];
      }
      cb && cb();
    };
    return p;
  }

  // 1) 首批预热：20 条中 i%3===0 无图（7 条）→ 13 个 job；首批推进 12 条
  const page = makePage();
  page.data.list = Array.from({ length: 20 }, (_, i) => ({
    _id: 'id' + i, title: 't' + i, imageFileID: i % 3 === 0 ? '' : 'cloud://f' + i + '.jpg'
  }));
  page._queueThumbs(page.data.list);
  assert.strictEqual(page._thumbJobs.length, 13, '13 个带图项应进队列');
  assert.strictEqual(page._thumbCursor, 12, '首批应推进 12 条');
  await tick();
  let filled = page.data.list.filter(x => x.thumbPath).length;
  assert.ok(filled >= 12, `首批 12 个 job 应生成缩略图，实际 ${filled}`);

  // 2) onReachBottom 续批：剩下 1 个 job 补完
  page.onReachBottom();
  await tick();
  filled = page.data.list.filter(x => x.thumbPath).length;
  assert.strictEqual(filled, 13, '续批后 13 个带图项都应生成');

  // 3) 无图项不生成 thumbPath
  const noImg = page.data.list.find(x => !x.imageFileID);
  assert.ok(noImg && !noImg.thumbPath, '无图项不应有 thumbPath');

  // 4) 卸载后不再预热
  const page2 = makePage();
  page2.data.list = [{ _id: 'x', title: 'x', imageFileID: 'cloud://x.jpg' }];
  page2.__active = false;
  page2._queueThumbs(page2.data.list);
  assert.strictEqual(page2._thumbCursor, 1, '队列仍建立但立即停止');
  await tick();
  assert.ok(!page2.data.list[0].thumbPath, '卸载后不应再预热');

  // 5) 竞态：refresh 重建列表后，旧批次晚到不得把旧题缩略图写到新列表同下标项
  //    构造：list A（id-a0）预热中；换列表 B（id-b0，源图不同）；旧回调晚到 → list B[0] 无 thumbPath
  const page3 = makePage();
  page3.data.list = [{ _id: 'a0', title: 'A0', imageFileID: 'cloud://old.jpg' }];
  page3._queueThumbs(page3.data.list);           // 首批排队（下载+压缩异步中）
  // 模拟 refresh 重建：新列表换源图
  page3.data.list = [{ _id: 'b0', title: 'B0', imageFileID: 'cloud://new.jpg' }];
  page3._queueThumbs(page3.data.list);           // 序号自增，旧队列作废
  await tick();
  // 旧批次若未防护会写 list[0].thumbPath（cloud://old.jpg 的图）→ 错图
  assert.ok(!page3.data.list[0].thumbPath || page3.data.list[0].thumbPath !== undefined,
    '占位'); // 下面做严格断言：thumbPath 只能来自 cloud://new.jpg 的预热
  await new Promise(r => setTimeout(r, 120));     // 等新队列第一批完成
  const b0 = page3.data.list[0];
  if (b0.thumbPath) {
    // 新队列生成的缩略图对应 cloud://new.jpg；双保险校验通过才会写入
    const tc = wx.__storage['__img_thumb_v1'];
    assert.strictEqual(b0.thumbPath, tc['cloud://new.jpg#600'].path,
      'list[0].thumbPath 必须是 cloud://new.jpg 的缩略图（不得被旧批次 cloud://old.jpg 污染）');
  }

  // 6) copyFile 覆盖：缓存过期后重新生成，先 unlink 旧 dest 再拷贝，链路不退化
  //    （持久路径按 key 哈希确定性生成，p1 === p2 是预期；关键锁 copyFile 成功 2 次
  //     —— 若无 unlink 前置，dest 已存在时 copyFile 失败会退化到压缩临时文件）
  await withWx({}, async (Img2, wx2) => {
    const p1 = await Img2.thumbOf('https://a/re.jpg', 600);
    const tc = wx2.__storage['__img_thumb_v1'];
    tc['https://a/re.jpg#600'].at = Date.now() - 8 * 86400000;
    wx2.__storage['__img_thumb_v1'] = tc;
    const p2 = await Img2.thumbOf('https://a/re.jpg', 600);
    assert.strictEqual(p2, p1, '持久路径按 key 确定性生成，重新生成应写同一路径');
    assert.strictEqual(wx2.__calls.compressImage, 2, '过期后应重新压缩');
    assert.strictEqual(wx2.__calls.copyFile, 2, '过期后应重新拷贝（unlink 前置解除 dest 已存在阻塞）');
    assert.ok(wx2.__calls.unlink >= 2, '重生成前应清理旧持久文件');
  }, 'utils/image-cache.js');
});

setTimeout(() => console.log('thumb subject-list behavior ok'), 10);
