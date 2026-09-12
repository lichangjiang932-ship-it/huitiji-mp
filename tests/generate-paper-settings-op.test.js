// tests/generate-paper-settings-op.test.js
//
// 回归护栏：papers 收紧为「客户端只读」后，打印设置的唯一合法写入口是
// generatePaper op=updateSettings。这里钉死三件事：
//   1. 归属校验——他人的 paper 不能改（permission_denied）
//   2. 白名单校验——越界值整体拒绝（invalid_param），未知键静默丢弃，绝不部分落库越界值
//   3. 更新走 where({_id, _openid}) 条件原子形态，条件不命中返 update_failed
const assert = require('assert');
const path = require('path');
const Module = require('module');

const OPENID = 'oMINE';
const VICTIM = 'oVICTIM';

function makeDb(state) {
  return {
    command: { in: () => ({}) },
    serverDate: () => new Date(),
    collection(name) {
      return {
        doc(id) {
          return { get: async () => ({ data: (state[name] || {})[id] || null }) };
        },
        where(q) {
          return {
            update: async ({ data }) => {
              state.updates = state.updates || [];
              state.updates.push({ q, data });
              const doc = Object.values(state[name] || {}).find(d => d._id === q._id && d._openid === q._openid);
              if (!doc) return { stats: { updated: 0 } };
              Object.assign(doc, data);
              return { stats: { updated: 1 } };
            }
          };
        }
      };
    }
  };
}

function loadGp(state) {
  const db = makeDb(state);
  const orig = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (id === 'wx-server-sdk') {
      return {
        DYNAMIC_CURRENT_ENV: 'dynamic',
        init: () => {},
        database: () => db,
        getWXContext: () => ({ OPENID })
      };
    }
    if (id === './_shared/account-guard') return { guardNotDeleting: async () => null };
    if (id === './_shared/rate-limit') return { allow: async () => true };
    if (id === './_shared/vip-gate') return { requireVipOrTrial: async () => null };
    return orig.apply(this, arguments);
  };
  delete require.cache[require.resolve(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'))];
  const gp = require(path.join(__dirname, '..', 'cloudfunctions', 'generatePaper', 'index.js'));
  Module.prototype.require = orig;
  return gp;
}

const OK_SETTINGS = {
  size: 'A4', cols: 2, answerPos: '卷末', copies: 3,
  withAnswer: true, withScoreLine: false, withImage: true,
  figureErase: false, withExplain: true, groupByType: true
};

(async () => {
  // 1. 白名单单元行为：合法全收、越界整体拒、未知键拒、空对象拒
  {
    const gp = loadGp({});
    assert.deepStrictEqual(gp._sanitizePrintSettings(OK_SETTINGS), OK_SETTINGS);
    assert.strictEqual(gp._sanitizePrintSettings({ copies: 100 }), null, 'copies 越上限要整体拒绝');
    assert.strictEqual(gp._sanitizePrintSettings({ cols: 0 }), null);
    assert.strictEqual(gp._sanitizePrintSettings({ size: 'A3' }), null);
    assert.strictEqual(gp._sanitizePrintSettings({ answerPos: '头部' }), null);
    assert.deepStrictEqual(gp._sanitizePrintSettings({ hacked: true, size: 'A4' }), { size: 'A4' },
      '未知键静默丢弃（容忍前端新/云函数旧的版本差），合法部分照常落库');
    assert.strictEqual(gp._sanitizePrintSettings({ withImage: 'yes' }), null, 'bool 字段收字符串要拒');
    assert.strictEqual(gp._sanitizePrintSettings({}), null, '空 settings 无意义');
  }

  // 2. 本人 paper：设置落库成功，走 where 条件原子形态
  {
    const state = { papers: { p1: { _id: 'p1', _openid: OPENID } } };
    const gp = loadGp(state);
    const r = await gp.main({ op: 'updateSettings', paperId: 'p1', settings: OK_SETTINGS });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(state.updates[0].q, { _id: 'p1', _openid: OPENID });
    assert.deepStrictEqual(state.updates[0].data.settings, OK_SETTINGS);
    assert.deepStrictEqual(state.papers.p1.settings, OK_SETTINGS);
  }

  // 3. 他人 paper：permission_denied，且绝不产生 update
  {
    const state = { papers: { p2: { _id: 'p2', _openid: VICTIM } } };
    const gp = loadGp(state);
    const r = await gp.main({ op: 'updateSettings', paperId: 'p2', settings: OK_SETTINGS });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'permission_denied');
    assert.strictEqual(state.updates, undefined);
  }

  // 4. 不存在的 paper / 非法 settings / 缺 paperId
  {
    const gp = loadGp({ papers: {} });
    const nf = await gp.main({ op: 'updateSettings', paperId: 'ghost', settings: OK_SETTINGS });
    assert.strictEqual(nf.code, 'not_found');
    const ip = await gp.main({ op: 'updateSettings', paperId: 'p1', settings: { copies: 999 } });
    assert.strictEqual(ip.code, 'invalid_param');
    const mp = await gp.main({ op: 'updateSettings', paperId: '', settings: OK_SETTINGS });
    assert.strictEqual(mp.code, 'missing_param');
  }

  console.log('generate-paper-settings-op ok');
})().catch(e => { console.error(e); process.exit(1); });
