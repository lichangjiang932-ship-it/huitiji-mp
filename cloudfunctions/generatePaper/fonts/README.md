# PDF 渲染所需中文字体

`generatePaper` 用 pdfkit 渲染 PDF。pdfkit 自带的 Helvetica 不含中文，必须放一份中文字体在这里。

## 必备文件

| 文件名 (必须严格一致) | 用途 | 必填 |
|---|---|---|
| `NotoSansSC-Regular.ttf` | 正文 | 是 |
| `NotoSansSC-Bold.ttf`    | 标题加粗 | 可选 (不放则标题用 Regular) |

## 哪里下载

**推荐**：Google Noto Sans SC（思源黑体简体的免费替代）

直链下载（GitHub Release）：
- Regular: https://github.com/notofonts/noto-cjk/raw/main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf
- Bold:    https://github.com/notofonts/noto-cjk/raw/main/Sans/SubsetOTF/SC/NotoSansSC-Bold.otf

下完把 `.otf` **后缀改成 `.ttf`** 即可（PDFKit 对两者都支持，扩展名不影响）。

或者用国内镜像：https://googlefonts.cn/dl?ff=Noto+Sans+SC

## 体积控制 (可选)

完整的 Noto Sans SC Regular 约 10 MB。可用 `fonttools` 做子集减到 2-3 MB：

```bash
pip install fonttools
pyftsubset NotoSansSC-Regular.otf \
  --unicodes="U+0020-007E,U+4E00-9FFF,U+3000-303F,U+FF00-FFEF,U+2000-206F" \
  --output-file=NotoSansSC-Regular.ttf
```

只保留 ASCII + CJK 统一汉字 + 中文标点。

## 部署

字体放好之后右键 `cloudfunctions/generatePaper/` → 上传并部署：云端安装依赖。
云函数部署包总大小限制 50 MB，10 MB 字体 + 600 KB pdfkit + 依赖 ≈ 12 MB，足够。

## 不放字体会怎样

云函数仍能跑（不会崩），但 PDF 里中文会显示成空白方框。控制台返回的响应里 `fontMissing: true` 会提示。
