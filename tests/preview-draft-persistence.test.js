// Regression: multi-page preview drafts survive process interruption with edit state intact.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const helperPath = path.join(root, 'miniprogram/pages/preview/helpers/draft.js');
assert.ok(fs.existsSync(helperPath), 'preview draft helper should exist');

const storage = {};
const files = new Set(['/tmp/a.jpg', '/tmp/b.png']);
const removed = [];
const fileSystem = {
  accessSync(filePath) {
    if (!files.has(filePath)) throw new Error('missing');
  },
  copyFileSync(src, dest) {
    if (!files.has(src)) throw new Error('missing source');
    files.add(dest);
  },
  unlinkSync(filePath) {
    files.delete(filePath);
    removed.push(filePath);
  },
};

global.wx = {
  env: { USER_DATA_PATH: '/user' },
  getFileSystemManager: () => fileSystem,
  getStorageSync: (key) => storage[key],
  setStorageSync: (key, value) => { storage[key] = value; },
  removeStorageSync: (key) => { delete storage[key]; },
};

delete require.cache[require.resolve('../miniprogram/pages/preview/helpers/draft.js')];
const Draft = require('../miniprogram/pages/preview/helpers/draft.js');

['persistPages', 'loadDraft', 'saveDraft', 'clearDraft'].forEach((name) => {
  assert.strictEqual(typeof Draft[name], 'function', `draft helper should expose ${name}`);
});

const pages = Draft.persistPages(['/tmp/a.jpg', '/tmp/b.png']);
assert.strictEqual(pages.length, 2);
assert.ok(pages.every((p) => p.indexOf('/user/multi-draft-') === 0),
  'captured pages should be copied into USER_DATA_PATH');

Draft.saveDraft({
  pages,
  bookId: 'book-1',
  flow: 'wrong',
  currentPageIdx: 1,
  multiPageRects: { 0: { rects: [{ x: 1, y: 2, w: 3, h: 4 }] } },
});
const loaded = Draft.loadDraft();
assert.strictEqual(loaded.currentPageIdx, 1);
assert.strictEqual(loaded.bookId, 'book-1');
assert.strictEqual(loaded.multiPageRects[0].rects.length, 1);

Draft.clearDraft(loaded);
assert.strictEqual(storage.multiPagesDraft, undefined);
assert.ok(pages.every((p) => removed.includes(p)), 'clearing a draft should remove managed page files');

const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const shoot = read('miniprogram/pages/shoot/shoot.js');
const preview = read('miniprogram/pages/preview/preview.js');
const rect = read('miniprogram/pages/preview/helpers/rect.js');

assert.ok(/persistPages/.test(shoot), 'shoot should persist captured multi-page images');
assert.ok(/saveDraft/.test(preview) && /currentPageIdx/.test(preview) && /multiPageRects/.test(preview),
  'preview should save current page index and page snapshots');
assert.ok(/onHide\(\)[\s\S]{0,160}_saveMultiDraft/.test(preview),
  'preview should save a draft when hidden');
assert.ok(/onUnload\(\)[\s\S]{0,200}_saveMultiDraft/.test(preview),
  'preview should save a draft when unloaded');
assert.ok(/index === currentPageIdx/.test(preview),
  'only the current page should override its canonical page source from an in-memory snapshot');
assert.ok(/imgSrc:\s*data\.imgSrc/.test(rect),
  'page snapshots should include the current edited image source');

console.log('preview draft persistence ok');
