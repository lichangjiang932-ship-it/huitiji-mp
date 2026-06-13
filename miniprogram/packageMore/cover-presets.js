// utils/cover-presets.js · newbook / change-cover / 其他选封面页面共用
// image = cloud:// fileID (DB 存); imageUrl = https tempURL (页面渲染, 各页 onLoad 时 wx.cloud.getTempFileURL 签)
// 预设封面 fileID 单源在 utils/cloud-assets.js（换云环境只改那里）；
// PRESET_BUCKET 未配置时为空列表，选择器只剩自定义上传。
const { presetCoverIds } = require('../utils/cloud-assets.js');
const IMG_COVERS = presetCoverIds().map((fid, i) => ({ id: 'img' + (i + 1), cls: 'img', image: fid }));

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

  // codex-audit #6: openid 未就绪时不再落 'anon' 路径（anon 文件注销清理收不到、归属校验对不上）
  const C = require('../utils/cloud.js');
  const openid = await C.readyOpenid();
  if (!openid) {
    const err = new Error('openid 未就绪');
    err.code = 'openid_required';
    throw err;
  }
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
