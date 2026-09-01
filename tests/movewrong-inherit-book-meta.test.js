// tests/movewrong-inherit-book-meta.test.js
// 分类归档核心：moveWrong 移入「真实本」时，题目 subject/grade/gradeBase/term 从目标本继承
// （与 addWrong「本子为准」同源）。这是「快速记录」本分类归档能生效的关键——快速记录的题
// subject/grade 为空，归档进《数学高二上错题试卷》后必须带上科目/年级，否则被年级筛选隐藏。
// 场景：
//   1) 移入 {subject:'数学', grade:'高二上', gradeBase:'高二', term:'上学期'} 本 → wrong 继承这四个字段
//   2) 移入 {subject:'', grade:''} 的自定义本 → wrong 原有 subject/grade 不被抹掉（守卫：目标本非空才继承）
//   3) 移入全科本（targetBookId:'all' → target ''）→ 仅清 bookId，不动 subject/grade
const assert = require('assert');
const Module = require('module');
// 与 move-wrong-atomic.test.js 同做法：绕过 VIP 门禁专注测功能。
process.env.VIP_GATE_DISABLED = '1';

function patchRequire(stubMap) {
  const original = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubMap, id)) return stubMap[id];
    return original.apply(this, arguments);
  };
  return () => { Module.prototype.require = original; };
}

const command = {
  inc: (n) => ({ __op: 'inc', n }),
  in: (arr) => ({ __op: 'in', arr }),
};

function matches(doc, query) {
  for (const k in query) {
    const q = query[k];
    if (q && q.__op === 'in') { if (!q.arr.includes(doc[k])) return false; }
    else if (doc[k] !== q) return false;
  }
  return true;
}

function applyPatch(doc, data) {
  const out = { ...doc };
  for (const k in data) {
    const v = data[k];
    if (v && v.__op === 'inc') out[k] = (out[k] || 0) + v.n;
    else out[k] = v;
  }
  return out;
}

function makeDb(state) {
  function chainFor(name, query) {
    const sel = () => Object.values(state[name] || {}).filter(d => matches(d, query || {}));
    const c = {
      field: () => c,
      limit: () => c,
      get: () => Promise.resolve({ data: sel() }),
      count: () => Promise.resolve({ total: sel().length }),
      update: ({ data }) => {
        let updated = 0;
        Object.keys(state[name] || {}).forEach(id => {
          if (matches(state[name][id], query || {})) { state[name][id] = applyPatch(state[name][id], data); updated++; }
        });
        return Promise.resolve({ stats: { updated } });
      },
    };
    return c;
  }
  return {
    command,
    serverDate() { return new Date(); },
    collection(name) {
      return {
        doc(id) {
          return {
            get: () => {
              const d = (state[name] || {})[id];
              if (!d) return Promise.reject(new Error('not found'));
              return Promise.resolve({ data: d });
            },
          };
        },
        where(q) { return chainFor(name, q); },
      };
    },
  };
}

function makeCloud(state) {
  return {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    getWXContext() { return { OPENID: 'oTEST' }; },
    database() { return makeDb(state); },
  };
}

function loadMoveWrong(state) {
  const restore = patchRequire({
    'wx-server-sdk': makeCloud(state),
    './_shared/account-guard': { guardNotDeleting: async () => null, assertNotDeleting: async () => {} },
    './_shared/rate-limit': { allow: async () => true },
    './_shared/vip-gate': { requireVipOrTrial: async () => null },
  });
  delete require.cache[require.resolve('../cloudfunctions/moveWrong/index.js')];
  const moveWrong = require('../cloudfunctions/moveWrong/index.js');
  return { moveWrong, restore };
}

async function run() {
  // —— 场景 1：移入有科目/年级的本 → 题目继承 ————————————————————————
  {
    const state = {
      wrongs: {
        w1: { _id: 'w1', _openid: 'oTEST', bookId: 'quick', subject: '其他', grade: '' },
      },
      books: {
        quick:  { _id: 'quick', _openid: 'oTEST', name: '试题提取', subject: '', grade: '', count: 1 },
        target: { _id: 'target', _openid: 'oTEST', name: '数学高二上错题试卷', subject: '数学', grade: '高二上', gradeBase: '高二', term: '上学期', count: 0 },
      },
    };
    const { moveWrong, restore } = loadMoveWrong(state);
    try {
      const r = await moveWrong.main({ ids: ['w1'], targetBookId: 'target' });
      assert.strictEqual(r.ok, true, '场景1 move ok');
      const w = state.wrongs.w1;
      assert.strictEqual(w.bookId, 'target', '场景1: bookId 应更新为 target');
      assert.strictEqual(w.subject, '数学', '场景1: subject 应从目标本继承为 数学');
      assert.strictEqual(w.grade, '高二上', '场景1: grade 应继承为 高二上');
      assert.strictEqual(w.gradeBase, '高二', '场景1: gradeBase 应继承为 高二');
      assert.strictEqual(w.term, '上学期', '场景1: term 应继承为 上学期');
    } finally { restore(); }
  }

  // —— 场景 2：移入空科目/年级的自定义本 → 不抹掉题目原有科目/年级 ————————
  {
    const state = {
      wrongs: {
        w1: { _id: 'w1', _openid: 'oTEST', bookId: 'src', subject: '物理', grade: '八年级下', gradeBase: '八年级', term: '下学期' },
      },
      books: {
        src:    { _id: 'src', _openid: 'oTEST', name: '来源本', subject: '物理', grade: '八年级下', count: 1 },
        custom: { _id: 'custom', _openid: 'oTEST', name: '易错本', subject: '', grade: '', count: 0 },
      },
    };
    const { moveWrong, restore } = loadMoveWrong(state);
    try {
      const r = await moveWrong.main({ ids: ['w1'], targetBookId: 'custom' });
      assert.strictEqual(r.ok, true, '场景2 move ok');
      const w = state.wrongs.w1;
      assert.strictEqual(w.bookId, 'custom', '场景2: bookId 应更新为 custom');
      assert.strictEqual(w.subject, '物理', '场景2: 目标本 subject 为空 → 题目原 subject 不被抹掉');
      assert.strictEqual(w.grade, '八年级下', '场景2: 目标本 grade 为空 → 题目原 grade 不被抹掉');
      assert.strictEqual(w.gradeBase, '八年级', '场景2: 原 gradeBase 不被抹掉');
      assert.strictEqual(w.term, '下学期', '场景2: 原 term 不被抹掉');
    } finally { restore(); }
  }

  // —— 场景 3：移入虚拟全科本（'all' → ''）→ 仅清 bookId，不动 subject/grade ——
  {
    const state = {
      wrongs: {
        w1: { _id: 'w1', _openid: 'oTEST', bookId: 'src', subject: '英语', grade: '高一上', gradeBase: '高一', term: '上学期' },
      },
      books: {
        src: { _id: 'src', _openid: 'oTEST', name: '来源本', subject: '英语', grade: '高一上', count: 1 },
      },
    };
    const { moveWrong, restore } = loadMoveWrong(state);
    try {
      const r = await moveWrong.main({ ids: ['w1'], targetBookId: 'all' });
      assert.strictEqual(r.ok, true, '场景3 move ok');
      const w = state.wrongs.w1;
      assert.strictEqual(w.bookId, '', '场景3: 全科本 → bookId 置空');
      assert.strictEqual(w.subject, '英语', '场景3: 全科本不继承 → subject 不变');
      assert.strictEqual(w.grade, '高一上', '场景3: 全科本不继承 → grade 不变');
    } finally { restore(); }
  }

  console.log('movewrong-inherit-book-meta ok');
}

run().catch(e => { console.error(e); process.exit(1); });
