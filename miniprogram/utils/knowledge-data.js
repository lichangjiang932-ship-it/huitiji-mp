/**
 * 知识点库 — 按学科分类，粒度到章节级。
 * 教师经验：好的错题分类必须精准到"不会的是哪个知识点"，而不是笼统的"数学题"。
 *
 * 结构：{ subject: [{ name, parent?, aliases }] }
 * parent 用于层级展示；aliases 用于模糊匹配
 */

const KNOWLEDGE_POINTS = {
  '数学': [
    // 小学
    { name: '四则运算', aliases: ['加减乘除', '计算'] },
    { name: '分数', parent: '数与代数', aliases: ['通分', '约分', '分数加减'] },
    { name: '小数', parent: '数与代数' },
    { name: '百分数', parent: '数与代数', aliases: ['百分比', '折扣', '利率'] },
    { name: '因数与倍数', parent: '数与代数', aliases: ['质数', '合数', '最大公因数', '最小公倍数'] },
    { name: '方程', parent: '数与代数', aliases: ['一元一次', '一元二次', '解方程', '列方程'] },
    { name: '不等式', parent: '数与代数' },
    { name: '函数', parent: '数与代数', aliases: ['一次函数', '二次函数', '反比例函数', '三角函数'] },
    { name: '平面几何', parent: '几何', aliases: ['三角形', '四边形', '圆', '相似', '全等'] },
    { name: '立体几何', parent: '几何', aliases: ['体积', '表面积', '三视图'] },
    { name: '解析几何', parent: '几何', aliases: ['坐标系', '向量', '直线方程', '圆锥曲线'] },
    { name: '概率与统计', aliases: ['排列', '组合', '期望', '方差', '正态分布'] },
    { name: '数列', aliases: ['等差数列', '等比数列'] },
    { name: '导数', aliases: ['微分', '极值', '切线'] },
    { name: '积分', aliases: ['定积分', '不定积分', '面积'] },
    { name: '集合与逻辑', aliases: ['命题', '充分必要'] },
    { name: '复数' },
    // 常见应用题类型
    { name: '行程问题', parent: '应用题', aliases: ['相遇', '追及', '速度'] },
    { name: '工程问题', parent: '应用题', aliases: ['效率', '合作'] },
    { name: '浓度问题', parent: '应用题', aliases: ['溶液', '配比'] },
    { name: '盈亏问题', parent: '应用题' },
    { name: '鸡兔同笼', parent: '应用题' },
  ],
  '语文': [
    { name: '字音字形', aliases: ['拼音', '错别字'] },
    { name: '词语运用', aliases: ['近义词', '反义词', '成语'] },
    { name: '病句修改', aliases: ['语病'] },
    { name: '标点符号' },
    { name: '修辞手法', aliases: ['比喻', '拟人', '排比', '夸张'] },
    { name: '文言文阅读', aliases: ['实词', '虚词', '翻译', '断句'] },
    { name: '古诗词鉴赏', aliases: ['意象', '情感', '手法'] },
    { name: '现代文阅读', aliases: ['说明文', '议论文', '散文', '小说'] },
    { name: '作文', aliases: ['记叙文', '议论文', '审题', '选材', '结构'] },
    { name: '名著阅读', aliases: ['文学常识'] },
  ],
  '英语': [
    { name: '词汇', aliases: ['单词', '拼写', '词义'] },
    { name: '语法—时态', aliases: ['一般现在', '一般过去', '现在完成', '过去完成', '将来时'] },
    { name: '语法—从句', aliases: ['定语从句', '状语从句', '名词性从句'] },
    { name: '语法—语态', aliases: ['被动语态'] },
    { name: '语法—非谓语', aliases: ['不定式', '动名词', '分词'] },
    { name: '语法—虚拟语气' },
    { name: '完形填空', aliases: ['完型'] },
    { name: '阅读理解', aliases: ['阅读', '主旨', '细节', '推断'] },
    { name: '七选五/六选四', aliases: ['补全短文'] },
    { name: '短文改错' },
    { name: '写作', aliases: ['书面表达', '作文', '书信', '续写'] },
    { name: '听力', aliases: ['短对话', '长对话', '独白'] },
    { name: '口语' },
  ],
  '物理': [
    { name: '运动学', aliases: ['位移', '速度', '加速度', '匀变速', '自由落体', '抛体'] },
    { name: '力学', aliases: ['牛顿定律', '摩擦力', '弹力', '受力分析', '平衡'] },
    { name: '能量', aliases: ['动能', '势能', '机械能守恒', '功', '功率'] },
    { name: '动量', aliases: ['冲量', '动量守恒', '碰撞'] },
    { name: '电场', aliases: ['库仑力', '电势', '电容器', '电场强度'] },
    { name: '磁场', aliases: ['安培力', '洛伦兹力', '电磁感应', '楞次定律'] },
    { name: '电路', aliases: ['欧姆定律', '串并联', '电功率', '基尔霍夫'] },
    { name: '光学', aliases: ['反射', '折射', '透镜', '干涉', '衍射'] },
    { name: '热学', aliases: ['温度', '热量', '热力学定律', '理想气体'] },
    { name: '原子物理', aliases: ['光电效应', '玻尔模型', '核反应'] },
    { name: '实验', aliases: ['打点计时器', '伏安法', '游标卡尺'] },
  ],
  '化学': [
    { name: '物质分类', aliases: ['纯净物', '混合物', '单质', '化合物', '氧化物'] },
    { name: '化学反应类型', aliases: ['化合', '分解', '置换', '复分解', '氧化还原'] },
    { name: '化学方程式', aliases: ['配平', '计算', '过量'] },
    { name: '物质的量', aliases: ['摩尔', '阿伏加德罗'] },
    { name: '元素周期表', aliases: ['周期', '族', '元素性质'] },
    { name: '化学键', aliases: ['离子键', '共价键', '分子间力'] },
    { name: '溶液', aliases: ['溶解度', '浓度', 'pH值', '电解质'] },
    { name: '电化学', aliases: ['原电池', '电解池', '金属腐蚀'] },
    { name: '有机化学', aliases: ['烃', '醇', '醛', '酸', '酯', '聚合'] },
    { name: '实验操作', aliases: ['蒸馏', '过滤', '萃取', '滴定'] },
  ],
  '生物': [
    { name: '细胞结构', aliases: ['细胞膜', '细胞器', '细胞核'] },
    { name: '细胞代谢', aliases: ['光合作用', '呼吸作用', '酶'] },
    { name: '遗传', aliases: ['孟德尔', '基因', 'DNA', '变异'] },
    { name: '进化', aliases: ['自然选择', '物种形成'] },
    { name: '生态', aliases: ['种群', '群落', '生态系统', '能量流动'] },
    { name: '人体生理', aliases: ['神经', '激素', '免疫', '循环', '消化', '呼吸'] },
  ],
  '政治': [
    { name: '经济生活', aliases: ['价值规律', '市场', '宏观调控'] },
    { name: '政治生活', aliases: ['政府', '人大', '政党', '国际关系'] },
    { name: '文化生活', aliases: ['文化传承', '文化创新'] },
    { name: '哲学', aliases: ['唯物论', '辩证法', '认识论', '历史唯物主义'] },
    { name: '法律', aliases: ['宪法', '民法', '刑法', '权利义务'] },
  ],
  '历史': [
    { name: '中国古代史', aliases: ['秦', '汉', '唐', '宋', '元', '明', '清'] },
    { name: '中国近现代史', aliases: ['鸦片战争', '辛亥革命', '抗日战争', '解放战争', '改革开放'] },
    { name: '世界古代史', aliases: ['古希腊', '罗马'] },
    { name: '世界近现代史', aliases: ['文艺复兴', '工业革命', '一战', '二战', '冷战'] },
  ],
  '地理': [
    { name: '自然地理', aliases: ['气候', '地形', '水文', '植被', '土壤'] },
    { name: '人文地理', aliases: ['人口', '城市', '农业', '工业', '交通'] },
    { name: '区域地理', aliases: ['中国地理', '世界地理'] },
    { name: '地图', aliases: ['等高线', '经纬度', '比例尺'] },
  ],
}

/**
 * 错因模板 — 覆盖学生做错题的 6 大类原因。
 * 针对不同错因，复习策略完全不同。
 */
const ERROR_TYPES = [
  {
    id: 'careless',
    name: '粗心大意',
    icon: '😅',
    desc: '审题不清、计算失误、抄错数字',
    strategy: '放慢速度，做完检查，圈关键词',
    color: '#f59e0b'
  },
  {
    id: 'concept',
    name: '概念不清',
    icon: '🤔',
    desc: '对定义/定理/公式理解不深',
    strategy: '回归课本，重新理解概念，画思维导图',
    color: '#6366f1'
  },
  {
    id: 'method',
    name: '方法不知',
    icon: '🧩',
    desc: '知道概念但不知道怎么用',
    strategy: '做同类变式题，掌握解题模板',
    color: '#10b981'
  },
  {
    id: 'read',
    name: '审题偏差',
    icon: '🔍',
    desc: '漏看条件、理解错题意',
    strategy: '逐字读题，划出已知条件和所求',
    color: '#ec4899'
  },
  {
    id: 'forget',
    name: '遗忘',
    icon: '💭',
    desc: '以前会但现在忘了',
    strategy: '间隔复习，加强记忆检索',
    color: '#8b5cf6'
  },
  {
    id: 'noid',
    name: '毫无思路',
    icon: '😵',
    desc: '完全不知道从何下手',
    strategy: '先看例题和解析，理解后再独立做一遍',
    color: '#ef4444'
  },
]

/**
 * 难度自评
 */
const DIFFICULTY_LEVELS = [
  { value: 1, label: '很简单', desc: '只是不小心做错了' },
  { value: 2, label: '一般', desc: '正常难度，需要巩固' },
  { value: 3, label: '较难', desc: '有点吃力，需要多练' },
  { value: 4, label: '很难', desc: '考试压轴题级别' },
  { value: 5, label: '超难', desc: '竞赛级别，暂时超纲' },
]

// audit4 P2-6: errorNameOf 在 detail.js / export-wrongs.js 两处重复，
// 抽到这里做单一来源，下次错因表加项只改 ERROR_TYPES 一处。
// 老数据兼容：未匹配（如已是中文）原样返回，与 detail.js 历史行为一致。
function errorNameOf(v) {
  if (!v) return ''
  const hit = ERROR_TYPES.find(t => t.id === v)
  return hit ? hit.name : v
}

module.exports = { KNOWLEDGE_POINTS, ERROR_TYPES, DIFFICULTY_LEVELS, errorNameOf }
