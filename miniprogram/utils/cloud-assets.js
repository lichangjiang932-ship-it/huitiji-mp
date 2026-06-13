// utils/cloud-assets.js · 云存储静态资源（预设封面图）fileID 单源配置
// 换云环境后唯一要改的文件：
//   1. 把 5 张预设封面图上传到新环境云存储的 images/ 目录（文件名保持不变，见 PRESET_COVER_NAMES）；
//   2. 在云开发控制台复制其中任意一张的 fileID，去掉末尾「/images/文件名.png」，
//      把前缀粘贴到 PRESET_BUCKET（形如 'cloud://<envId>.<hash>-<envId>-<uin>'）。
// PRESET_BUCKET 留空时优雅降级：封面选择器隐藏预设图（只剩自定义上传）、
// 首页「全科错题本」回退 CSS 封面，其余功能不受影响。
const PRESET_BUCKET = 'cloud://cloud1-d1g5fya62f7319918.636c-cloud1-d1g5fya62f7319918-1442474703';

// 预设封面图在云存储 images/ 目录下的文件名（与 PRESET_BUCKET 拼成完整 fileID）
const PRESET_COVER_NAMES = [
  'ChatGPT Image 2026年5月26日 18_19_48.png',
  'ChatGPT Image 2026年5月26日 18_16_49.png',
  'ChatGPT Image 2026年5月26日 18_18_10.png',
  'ChatGPT Image 2026年5月26日 17_39_19.png',
  'ChatGPT Image 2026年5月26日 17_42_56.png'
];

// 返回 5 张预设封面的 cloud:// fileID；PRESET_BUCKET 未配置时返回 []（各页自行降级）
function presetCoverIds() {
  if (!PRESET_BUCKET) return [];
  return PRESET_COVER_NAMES.map((n) => PRESET_BUCKET + '/images/' + n);
}

module.exports = { PRESET_BUCKET, PRESET_COVER_NAMES, presetCoverIds };
