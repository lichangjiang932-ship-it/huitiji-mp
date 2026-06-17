/**
 * 知识点选择器组件 — knowledge-picker
 *
 * 用法：
 *   <knowledge-picker subject="{{subject}}" value="{{knowledgePoints}}" bind:change="onKpChange"/>
 */

// eslint-disable-next-line no-undef
const _data = require('../../utils/knowledge-data.js')
const KNOWLEDGE_POINTS = _data.KNOWLEDGE_POINTS

Component({
  properties: {
    subject: { type: String, value: '数学' },
    value: { type: Array, value: [] },
    visible: { type: Boolean, value: false }
  },

  data: {
    points: [],
    selected: {},
    selectedCount: 0,
    searchText: '',
    filteredPoints: [],
    kbHeight: 0   // 键盘高度（px），mask padding-bottom 布局位移用
  },

  observers: {
    'subject, visible': function (subject, visible) {
      if (!visible) {
        // 关闭时复位键盘位移，避免下次打开残留空白
        if (this.data.kbHeight) this.setData({ kbHeight: 0 })
        return
      }
      const all = KNOWLEDGE_POINTS[subject] || KNOWLEDGE_POINTS['数学'] || []
      const selected = {}
      const currentValue = this.data.value || []
      currentValue.forEach(name => { selected[name] = true })
      this.setData({ points: all, selected, selectedCount: Object.keys(selected).length, filteredPoints: all, searchText: '' })
    }
  },

  methods: {
    // 键盘高度 → mask padding-bottom（bindfocus 与 bindkeyboardheightchange 双保险，
    // 部分机型只触发其一；e.detail.height 为 0 或缺失时不动）
    onKbShow(e) {
      const h = (e && e.detail && e.detail.height) || 0
      if (h && h !== this.data.kbHeight) this.setData({ kbHeight: h })
    },
    onKbHide() {
      if (this.data.kbHeight) this.setData({ kbHeight: 0 })
    },

    onSearch(e) {
      // searchText 必须存「原样」输入：input 的 value 绑定了 searchText，
      // 若回写 trim/lowercase 后的文本会打断安卓中文输入法连打、英文被强制小写
      // （自定义知识点「DNA」会变「dna」）。仅在过滤比较时做 lowercase。
      const raw = e.detail.value || ''
      const text = raw.trim().toLowerCase()
      const points = this.data.points
      if (!text) { this.setData({ filteredPoints: points, searchText: raw }); return }

      const filtered = points.filter(p => {
        if (p.name.toLowerCase().includes(text)) return true
        if (p.aliases && p.aliases.some(a => a.toLowerCase().includes(text))) return true
        return false
      })
      this.setData({ filteredPoints: filtered, searchText: raw })
    },

    onTap(e) {
      const name = e.currentTarget.dataset.name
      const selected = { ...this.data.selected }
      if (selected[name]) {
        delete selected[name]
      } else {
        if (Object.keys(selected).length >= 5) {
          wx.showToast({ title: '最多选 5 个知识点', icon: 'none' })
          return
        }
        selected[name] = true
      }
      this.setData({ selected, selectedCount: Object.keys(selected).length })
    },

    onConfirm() {
      const selected = Object.keys(this.data.selected)
      this.triggerEvent('change', { value: selected })
      this.onClose()
    },

    onClose() {
      this.triggerEvent('close')
    },

    // sheet 背景的 catch 占位：拦住点击冒泡到遮罩 onClose（空字符串 catchtap 不生效，必须绑真实方法）
    noop() {},

    onQuickAdd() {
      // 快速添加：搜索框内容直接作为自定义知识点。
      // 键盘确认键（confirm-type=search 的 bindconfirm）与「+ 添加」行共用本入口。
      const text = (this.data.searchText || '').trim()
      if (!text || text.length < 2) return
      const selected = { ...this.data.selected }
      // H2: ≥5 闸门 —— 仅当会新增一项且总数将超 5 时拦截（已存在则为去重无操作，放行）
      if (!selected[text] && Object.keys(selected).length + 1 > 5) {
        wx.showToast({ title: '最多选 5 个知识点', icon: 'none' })
        return
      }
      selected[text] = true
      // 自定义项不在预置列表里 → 插到列表最前并重置过滤，让用户「看得见已选中」。
      // 旧实现只更新计数不进列表，看起来像没生效（用户反馈"无法自定义"的主因之一）。
      let points = this.data.points || []
      if (!points.some(p => p.name === text)) {
        points = [{ name: text, custom: true }, ...points]
      }
      this.setData({
        selected,
        selectedCount: Object.keys(selected).length,
        searchText: '',
        points,
        filteredPoints: points
      })
      wx.showToast({ title: `已添加「${text}」`, icon: 'none', duration: 1200 })
    }
  }
})
