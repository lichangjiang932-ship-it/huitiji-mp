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

  // 新契约：单图录题用微信原生裁剪框出错题后，整张裁好的图当一道错题，
  // 跳过应用内「框选错题」步骤，直接弹科目选择器保存。
  assert.deepStrictEqual(page.data.rects, [{ x: 0, y: 0, w: 300, h: 200, label: '' }],
    'single-image crop completion treats the whole cropped image as one wrong');
  assert.strictEqual(page.data.pendingRect, null,
    'single-image crop completion goes straight to save (no manual framing rect)');
  assert.strictEqual(page.data.skipFraming, true,
    'single-image crop completion hides the in-app framing step');
  assert.strictEqual(page.data.showPicker, true,
    'single-image crop completion opens the save picker directly');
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
