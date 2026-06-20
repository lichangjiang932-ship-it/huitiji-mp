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

// 错题本「默认封面」图：新建错题本默认选中它；未设过封面的本子与虚拟「全科本」回退它。
// 用户可在新建/更换封面里改成别的（自选会覆盖默认）。必须是 PRESET_COVER_NAMES 中的一张。
const DEFAULT_COVER_NAME = 'ChatGPT Image 2026年5月26日 17_39_19.png';

// 默认封面的完整 cloud:// fileID；PRESET_BUCKET 未配置时为 ''（调用方回退 CSS 封面）
function defaultCoverId() {
  if (!PRESET_BUCKET) return '';
  return PRESET_BUCKET + '/images/' + DEFAULT_COVER_NAME;
}

// 默认封面在预设列表中的下标（供 newbook 设默认选中项）；不在列表时返回 -1
function defaultCoverIndex() {
  return PRESET_COVER_NAMES.indexOf(DEFAULT_COVER_NAME);
}

module.exports = {
  PRESET_BUCKET, PRESET_COVER_NAMES, presetCoverIds,
  DEFAULT_COVER_NAME, defaultCoverId, defaultCoverIndex
};
