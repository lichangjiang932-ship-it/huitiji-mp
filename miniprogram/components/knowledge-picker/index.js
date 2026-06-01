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
    sheetStyle: ''   // 键盘弹起时抬高 sheet 的 inline style（bottom + max-height）
  },

  observers: {
    'subject, visible': function (subject, visible) {
      if (!visible) return
      const all = KNOWLEDGE_POINTS[subject] || KNOWLEDGE_POINTS['数学'] || []
      const selected = {}
      const currentValue = this.data.value || []
      currentValue.forEach(name => { selected[name] = true })
      this.setData({ points: all, selected, selectedCount: Object.keys(selected).length, filteredPoints: all, searchText: '' })
    }
  },

  methods: {
    onSearch(e) {
      const text = (e.detail.value || '').trim().toLowerCase()
      const points = this.data.points
      if (!text) { this.setData({ filteredPoints: points, searchText: '' }); return }

      const filtered = points.filter(p => {
        if (p.name.toLowerCase().includes(text)) return true
        if (p.aliases && p.aliases.some(a => a.toLowerCase().includes(text))) return true
        return false
      })
      this.setData({ filteredPoints: filtered, searchText: text })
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
      this.setData({ sheetStyle: '' })
      this.triggerEvent('close')
    },

    // 键盘弹起：自己把 sheet 抬到键盘上方并收窄高度（配合 adjust-position=false）
    onFocus(e) {
      const kb = (e.detail && e.detail.height) || 0
      if (!kb) return
      let winH = 0
      try { winH = wx.getSystemInfoSync().windowHeight || 0 } catch (_) {}
      const maxH = winH ? Math.max(240, winH - kb - 20) : 0
      this.setData({ sheetStyle: maxH ? `bottom:${kb}px;max-height:${maxH}px` : `bottom:${kb}px` })
    },
    onBlur() {
      this.setData({ sheetStyle: '' })
    },

    onQuickAdd() {
      // 快速添加：搜索框内容直接作为自定义知识点
      const text = this.data.searchText
      if (!text || text.length < 2) return
      const selected = { ...this.data.selected }
      selected[text] = true
      this.setData({ selected, selectedCount: Object.keys(selected).length, searchText: '' })
    }
  }
})
