// pages/preview/helpers/crop-canvas.js · P3-3 拆分
// 把 applyCrop 里的"canvas drawImage → canvasToTempFilePath"画布操作抽出来
//
// 接口为 Promise，调用方只管 loading / setData，不再关心 canvas 节点

const H = require('./rect.js');

/**
 * @param {object} opts
 * @param {WechatMiniprogram.Page} opts.page    - this（用于 createSelectorQuery）
 * @param {string} opts.selector  - '#export-canvas'
 * @param {string} opts.imgSrc    - 当前图源
 * @param {{sx,sy,sw,sh}} opts.src
 * @param {{destW,destH}} opts.dest
 * @returns {Promise<{tempFilePath:string, destW:number, destH:number}>}
 */
function cropToTempFile({ page, selector, imgSrc, src, dest }) {
  const { sx, sy, sw, sh } = src;
  const { destW, destH } = dest;
  return new Promise((resolve, reject) => {
    const query = wx.createSelectorQuery().in(page);
    query.select(selector).fields({ node: true, size: true }).exec((res) => {
      if (!res || !res[0] || !res[0].node) return reject(new Error('canvas_node_missing'));
      const canvas = res[0].node;
      const ctx = canvas.getContext('2d');
      canvas.width = destW; canvas.height = destH;
      const img = canvas.createImage();
      img.onload = () => {
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, destW, destH);
        wx.canvasToTempFilePath({
          canvas, x: 0, y: 0, width: destW, height: destH, destWidth: destW, destHeight: destH,
          fileType: 'jpg', quality: H.CROP_JPG_QUALITY,
          success: (r) => resolve({ tempFilePath: r.tempFilePath, destW, destH }),
          fail: (e) => reject(e || new Error('canvasToTempFilePath_fail')),
        });
      };
      img.onerror = () => reject(new Error('image_load_fail'));
      img.src = imgSrc;
    });
  });
}

module.exports = { cropToTempFile };
