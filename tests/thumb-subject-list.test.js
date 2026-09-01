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
});

setTimeout(() => console.log('thumb subject-list behavior ok'), 10);
