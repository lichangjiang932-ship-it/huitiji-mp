// ocrImage: 腾讯云 OCR · GeneralBasic
// 入参: { fileID }  出参: { ok, text, blocks }
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const tencentcloud = require('tencentcloud-sdk-nodejs');

const SecretId = process.env.TENCENT_SECRET_ID || '';
const SecretKey = process.env.TENCENT_SECRET_KEY || '';

exports.main = async (event) => {
  const { fileID } = event;
  if (!fileID) return { ok: false, msg: '缺 fileID' };
  if (!SecretId || !SecretKey) {
    return { ok: false, msg: '云函数未配 OCR key, 请在 cloudfunctions/ocrImage/.env 填 TENCENT_SECRET_ID/KEY' };
  }

  // 1. 从云存储下载图片 Buffer
  let buf;
  try {
    const r = await cloud.downloadFile({ fileID });
    buf = r.fileContent;
  } catch (e) {
    return { ok: false, msg: '图片下载失败: ' + e.message };
  }

  // 2. 调 OCR
  const OcrClient = tencentcloud.ocr.v20181119.Client;
  const client = new OcrClient({
    credential: { secretId: SecretId, secretKey: SecretKey },
    region: 'ap-guangzhou',
    profile: { httpProfile: { endpoint: 'ocr.tencentcloudapi.com', reqTimeout: 30 } }
  });

  try {
    const resp = await client.GeneralBasicOCR({
      ImageBase64: buf.toString('base64'),
      LanguageType: 'zh'
    });
    const blocks = (resp.TextDetections || []).map(t => ({
      text: t.DetectedText,
      conf: t.Confidence,
      box: t.ItemPolygon
    }));
    const text = blocks.map(b => b.text).join('\n');
    return { ok: true, text, blocks, total: blocks.length };
  } catch (e) {
    return { ok: false, msg: 'OCR 失败: ' + (e.message || e.code) };
  }
};
