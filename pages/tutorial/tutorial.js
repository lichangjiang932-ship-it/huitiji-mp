Page({
  data: {
    steps: [
      { n: 1, t: '拍照收题', d: '错题本 → 右下角相机 → 对准试卷拍摄', icon: 'camera' },
      { n: 2, t: '框选保存', d: '拖动手指框选错题区域，可多选',         icon: 'frame'   },
      { n: 3, t: '选科目',  d: '选择学科和年级，自动归档',              icon: 'book'   },
      { n: 4, t: '组卷打印', d: '勾选错题 → 一键组卷 → 下载 PDF',       icon: 'printer'},
      { n: 5, t: '复习分析', d: '文档页查看掌握情况和正确率',           icon: 'chart'  }
    ]
  },
  back() { wx.navigateBack(); }
});
