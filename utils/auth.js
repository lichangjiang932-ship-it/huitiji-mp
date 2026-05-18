// utils/auth.js - 微信权限统一封装
const SCOPE_NAME = {
  'scope.camera':              '相机',
  'scope.writePhotosAlbum':    '保存到相册',
  'scope.userLocation':        '位置',
  'scope.record':              '麦克风',
  'scope.subscribeMessage':    '订阅通知'
};

// 请求一个 scope，自动处理"已拒绝"→引导去设置
function request(scope) {
  return new Promise((resolve) => {
    wx.getSetting({
      success: (s) => {
        if (s.authSetting[scope] === true) return resolve(true);
        if (s.authSetting[scope] === false) {
          // 之前拒绝过 → 引导去 openSetting
          wx.showModal({
            title: '需要您的授权',
            content: `请开启「${SCOPE_NAME[scope] || scope}」权限以继续使用`,
            confirmText: '去设置',
            success: (m) => {
              if (!m.confirm) return resolve(false);
              wx.openSetting({
                success: (r) => resolve(!!r.authSetting[scope])
              });
            }
          });
          return;
        }
        // 首次询问
        wx.authorize({
          scope,
          success: () => resolve(true),
          fail:    () => resolve(false)
        });
      },
      fail: () => resolve(false)
    });
  });
}

// 选图（已封装相机/相册权限）
function chooseImage(opts = {}) {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count: opts.count || 1,
      mediaType: ['image'],
      sourceType: opts.sourceType || ['album', 'camera'],
      sizeType: opts.sizeType || ['compressed'],
      success: (r) => resolve(r.tempFiles.map(f => f.tempFilePath)),
      fail: reject
    });
  });
}

// 保存图片到相册（自动权限）
async function saveImage(path) {
  const ok = await request('scope.writePhotosAlbum');
  if (!ok) return false;
  return new Promise((resolve) => {
    wx.saveImageToPhotosAlbum({
      filePath: path,
      success: () => resolve(true),
      fail: () => resolve(false)
    });
  });
}

module.exports = { request, chooseImage, saveImage, SCOPE_NAME };
