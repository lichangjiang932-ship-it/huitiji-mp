// utils/cover-presets.js · newbook / change-cover / 其他选封面页面共用
// image = cloud:// fileID (DB 存); imageUrl = https tempURL (页面渲染, 各页 onLoad 时 wx.cloud.getTempFileURL 签)
const IMG_COVERS = [
  { id: 'img1', cls: 'img', image: 'cloud://cloud1-7g56gaj702c99bfd.636c-cloud1-7g56gaj702c99bfd-1383759218/images/ChatGPT Image 2026年5月26日 18_19_48.png' },
  { id: 'img2', cls: 'img', image: 'cloud://cloud1-7g56gaj702c99bfd.636c-cloud1-7g56gaj702c99bfd-1383759218/images/ChatGPT Image 2026年5月26日 18_16_49.png' },
  { id: 'img3', cls: 'img', image: 'cloud://cloud1-7g56gaj702c99bfd.636c-cloud1-7g56gaj702c99bfd-1383759218/images/ChatGPT Image 2026年5月26日 18_18_10.png' },
  { id: 'img4', cls: 'img', image: 'cloud://cloud1-7g56gaj702c99bfd.636c-cloud1-7g56gaj702c99bfd-1383759218/images/ChatGPT Image 2026年5月26日 17_39_19.png' },
  { id: 'img5', cls: 'img', image: 'cloud://cloud1-7g56gaj702c99bfd.636c-cloud1-7g56gaj702c99bfd-1383759218/images/ChatGPT Image 2026年5月26日 17_42_56.png' }
];

// 自定义上传的 cover 占位 (UI 用); 用户点它会触发选图 + 上传
const UPLOAD_PLACEHOLDER = { id: 'upload', cls: 'img upload', image: '' };

// 批量给 covers 签 https tempURL
async function signCoverImages(covers) {
  const ids = covers.map(c => c.image).filter(Boolean);
  if (!ids.length) return covers;
  try {
    const r = await new Promise((res, rej) => {
      wx.cloud.getTempFileURL({ fileList: ids, success: res, fail: rej });
    });
    const map = {};
    (r.fileList || []).forEach(it => {
      if (it && it.fileID && it.tempFileURL) map[it.fileID] = it.tempFileURL;
    });
    return covers.map(c => c.image && map[c.image] ? { ...c, imageUrl: map[c.image] } : c);
  } catch (e) {
    return covers;
  }
}

// 用户选本地图 → 上传到云存储 user 私有路径 → 返 { fileID, tempURL }
async function uploadCustomCover() {
  const choose = await new Promise((res, rej) => {
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: res, fail: rej
    });
  });
  const tmpPath = choose.tempFiles && choose.tempFiles[0] && choose.tempFiles[0].tempFilePath;
  if (!tmpPath) throw new Error('未选到图');

  const app = getApp();
  const openid = (app && app.globalData && app.globalData.openid) || 'anon';
  const ts = Date.now();
  const ext = ((tmpPath.match(/\.(\w+)$/) || [, 'png'])[1] || 'png').toLowerCase();
  const cloudPath = `images/user/${openid}/cover-${ts}.${ext}`;

  const up = await new Promise((res, rej) => {
    wx.cloud.uploadFile({ cloudPath, filePath: tmpPath, success: res, fail: rej });
  });
  const sign = await new Promise((res, rej) => {
    wx.cloud.getTempFileURL({ fileList: [up.fileID], success: res, fail: rej });
  });
  const tempURL = (sign.fileList && sign.fileList[0] && sign.fileList[0].tempFileURL) || '';
  return { fileID: up.fileID, tempURL };
}

module.exports = { IMG_COVERS, UPLOAD_PLACEHOLDER, signCoverImages, uploadCustomCover };
