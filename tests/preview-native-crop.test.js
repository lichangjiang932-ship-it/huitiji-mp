const assert = require('assert');
const path = require('path');

let pageDef;
global.getApp = () => ({ globalData: { cloudReady: true, openid: 'test_openid' } });
global.Page = def => { pageDef = def; };
global.wx = {
  editImage: ({ success }) => success({ tempFilePath: 'same-image.jpg' }),
  showToast: () => {},
  hideLoading: () => {},
  showLoading: () => {},
  getSystemInfoSync: () => ({ windowWidth: 375 }),
  cloud: { database: () => ({ command: {} }) }
};

require(path.join(__dirname, '..', 'miniprogram', 'pages', 'preview', 'preview.js'));

assert.ok(pageDef && typeof pageDef.openNativeCrop === 'function',
  'preview page should expose openNativeCrop');

function makePage(data) {
  return {
    ...pageDef,
    data: { ...pageDef.data, ...data },
    setData(patch, cb) {
      this.data = { ...this.data, ...patch };
      if (cb) cb();
    }
  };
}

(async () => {
  const page = makePage({
    imgSrc: 'same-image.jpg',
    originalSrc: 'same-image.jpg',
    canvasW: 300,
    canvasH: 200,
    mode: 'crop',
    firstCropDone: false,
    cropReturnMode: ''
  });

  page.openNativeCrop({ returnMode: 'select' });

  assert.strictEqual(page.data.mode, 'select',
    'same-path edit completion should still enter select mode');
  assert.deepStrictEqual(page.data.pendingRect, { x: 0, y: 0, w: 300, h: 200, label: '' },
    'same-path edit completion should immediately create a full-image pending rect');
  assert.strictEqual(page.data.pendingIsFull, true,
    'same-path edit completion should mark the auto full-image rect');
  assert.strictEqual(page._autoFullRect, false,
    'same-path edit completion should not wait for an image reload that may not happen');

  const multi = makePage({
    imgSrc: 'same-image.jpg',
    originalSrc: 'same-image.jpg',
    multiPages: ['same-image.jpg', 'other-image.jpg'],
    canvasW: 320,
    canvasH: 240,
    isMulti: true
  });

  // 多页改为「手动裁当前页」：openNativeCrop 不再逐页弹编辑器，只裁当前页，同样补满图框
  multi.openNativeCrop({ returnMode: 'select' });

  assert.deepStrictEqual(multi.data.pendingRect, { x: 0, y: 0, w: 320, h: 240, label: '' },
    'multi-page manual crop (current page) should also create a full-image pending rect');
  assert.strictEqual(multi._autoFullRect, false,
    'multi-page manual crop should not wait for an image reload');

  console.log('preview native crop ok');
})().catch(e => { console.error(e); process.exit(1); });
