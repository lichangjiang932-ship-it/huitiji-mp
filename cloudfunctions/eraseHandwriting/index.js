// eraseHandwriting: 试卷擦除 (去手迹)
// 入参: { fileID }  出参: { ok, erasedFileID, tempURL }
//
// TODO: 接入图像处理服务 (任选其一):
//   - 百度智能云 image-process /erasePaper
//   - OpenAI vision + inpainting
//   - OpenCV/Jimp 纯算法 (仅擦红蓝墨水)
// 当前为占位实现, 返回 ok=false, 前端会友好提示 "功能开发中"
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const PROVIDER = process.env.ERASE_PROVIDER || '';  // baidu | openai | jimp

exports.main = async (event) => {
  const { fileID } = event;
  if (!fileID) return { ok: false, msg: '缺 fileID' };

  if (!PROVIDER) {
    return {
      ok: false,
      msg: '试卷擦除服务未启用, 请联系管理员在云函数环境变量配置 ERASE_PROVIDER',
      pending: true
    };
  }

  // 占位: 真实接入时按 PROVIDER 分支调用
  return { ok: false, msg: '尚未实现: ' + PROVIDER, pending: true };
};
