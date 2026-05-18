"""一次性生成项目用的 SVG 图标资源到 assets/icons/。"""
import os, sys, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT  = os.path.join(ROOT, 'assets', 'icons')
os.makedirs(OUT, exist_ok=True)

HEAD24 = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" '
          'fill="none" stroke="currentColor" stroke-width="1.75" '
          'stroke-linecap="round" stroke-linejoin="round">')

icons = {
'camera': HEAD24 + (
    '<path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8z"/>'
    '<circle cx="12" cy="13" r="3.5"/>'
) + '</svg>',

'edit': HEAD24 + (
    '<path d="M16.5 3.5l4 4L7 21H3v-4L16.5 3.5z"/>'
    '<path d="M14 6l4 4"/>'
) + '</svg>',

'check': ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" '
          'fill="none" stroke="currentColor" stroke-width="2.4" '
          'stroke-linecap="round" stroke-linejoin="round">'
          '<path d="M5 12l5 5L20 7"/></svg>'),

'close': ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" '
          'fill="none" stroke="currentColor" stroke-width="2" '
          'stroke-linecap="round" stroke-linejoin="round">'
          '<path d="M6 6l12 12M18 6L6 18"/></svg>'),

'chart': HEAD24 + (
    '<path d="M4 20V11"/><path d="M10 20V4"/>'
    '<path d="M16 20v-7"/><path d="M22 20v-4"/>'
    '<path d="M2 20h21"/>'
) + '</svg>',

'printer': HEAD24 + (
    '<path d="M7 9V3h10v6"/>'
    '<rect x="3" y="9" width="18" height="9" rx="2"/>'
    '<path d="M7 14h10v7H7z"/>'
    '<circle cx="17.5" cy="12.5" r=".6" fill="currentColor" stroke="none"/>'
) + '</svg>',

# WeChat 风格(双气泡叠加,代表 微信/客服)
'wechat': HEAD24 + (
    '<path d="M9 4C5.13 4 2 6.46 2 9.5c0 1.78 1.08 3.36 2.74 4.38L4 16.5l2.7-1.45c.74.16 1.52.25 2.3.25.16 0 .33 0 .49-.02"/>'
    '<path d="M22 14.5C22 12 19.3 10 16 10s-6 2-6 4.5 2.7 4.5 6 4.5c.66 0 1.3-.08 1.9-.23L21 20l-.7-2.1c1.04-.86 1.7-2.02 1.7-3.4z"/>'
    '<circle cx="6.5" cy="8.5" r=".7" fill="currentColor" stroke="none"/>'
    '<circle cx="10" cy="8.5" r=".7" fill="currentColor" stroke="none"/>'
    '<circle cx="14" cy="14" r=".7" fill="currentColor" stroke="none"/>'
    '<circle cx="18" cy="14" r=".7" fill="currentColor" stroke="none"/>'
) + '</svg>',

'document': HEAD24 + (
    '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z"/>'
    '<path d="M14 3v6h6"/>'
    '<path d="M8 13h8M8 17h6"/>'
) + '</svg>',

'search': HEAD24 + (
    '<circle cx="11" cy="11" r="7"/>'
    '<path d="M21 21l-4.3-4.3"/>'
) + '</svg>',

'bell': HEAD24 + (
    '<path d="M6 9a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/>'
    '<path d="M10 21a2 2 0 0 0 4 0"/>'
) + '</svg>',

'crown': HEAD24 + (
    '<path d="M3 7l4 4 5-7 5 7 4-4-1.5 13H4.5L3 7z"/>'
    '<circle cx="3" cy="7" r="1" fill="currentColor" stroke="none"/>'
    '<circle cx="21" cy="7" r="1" fill="currentColor" stroke="none"/>'
    '<circle cx="12" cy="4" r="1" fill="currentColor" stroke="none"/>'
) + '</svg>',

# 品牌吉祥物 —— 简洁几何小布(120×120 viewBox)
'mascot': ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" '
           'fill="none" stroke="currentColor" stroke-width="2.2" '
           'stroke-linecap="round" stroke-linejoin="round">'
           '<path d="M44 32c-4-9-5-19-1-22 5-2 9 5 10 16"/>'
           '<path d="M76 32c4-9 5-19 1-22-5-2-9 5-10 16"/>'
           '<ellipse cx="60" cy="64" rx="28" ry="26"/>'
           '<circle cx="50" cy="60" r="1.8" fill="currentColor" stroke="none"/>'
           '<circle cx="70" cy="60" r="1.8" fill="currentColor" stroke="none"/>'
           '<path d="M60 70v3"/>'
           '<path d="M56 76c2 2 6 2 8 0"/>'
           '<path d="M36 66l-5 0M84 66l5 0" stroke-opacity="0.5"/>'
           '<path d="M38 70l-4 2M82 70l4 2" stroke-opacity="0.5"/>'
           '</svg>'),

'atom': ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" '
         'fill="none" stroke="currentColor" stroke-width="1.5" '
         'stroke-linecap="round" stroke-linejoin="round">'
         '<circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>'
         '<ellipse cx="12" cy="12" rx="10" ry="4"/>'
         '<ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)"/>'
         '<ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)"/>'
         '</svg>'),

'flask': HEAD24 + (
    '<path d="M9 3h6"/>'
    '<path d="M10 3v6L4.8 18.5A2 2 0 0 0 6.6 21.5h10.8a2 2 0 0 0 1.8-3l-5.2-9.5V3"/>'
    '<path d="M7 15c2-1 4 1 6 0s4 1 5 0"/>'
) + '</svg>',

'leaf': HEAD24 + (
    '<path d="M11 20A8 8 0 0 0 19 12V4h-7a8 8 0 0 0-8 8c0 3 1 5 3 7"/>'
    '<path d="M4 21l8-9"/>'
) + '</svg>',

'scale': HEAD24 + (
    '<path d="M12 4v17"/>'
    '<path d="M5 21h14"/>'
    '<path d="M6 6l-4 7c0 2 2 3 4 3s4-1 4-3l-4-7z"/>'
    '<path d="M18 6l-4 7c0 2 2 3 4 3s4-1 4-3l-4-7z"/>'
    '<path d="M6 6h12"/>'
    '<circle cx="12" cy="4" r="1.4"/>'
) + '</svg>',

'scroll': HEAD24 + (
    '<path d="M19 17h-3V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v2h3"/>'
    '<path d="M3 7h13v12a2 2 0 0 0 2 2H9a2 2 0 0 1-2-2V7"/>'
    '<path d="M9 11h6M9 15h6"/>'
) + '</svg>',

'globe': HEAD24 + (
    '<circle cx="12" cy="12" r="9"/>'
    '<path d="M3 12h18"/>'
    '<path d="M12 3c2.5 2.7 4 6.3 4 9s-1.5 6.3-4 9c-2.5-2.7-4-6.3-4-9s1.5-6.3 4-9z"/>'
) + '</svg>',

'folder': HEAD24 + (
    '<path d="M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>'
) + '</svg>',

'phone': HEAD24 + (
    '<path d="M5 4a2 2 0 0 1 2-2h2a1 1 0 0 1 1 .8l1 4a1 1 0 0 1-.3 1L9 9.6a14 14 0 0 0 5.4 5.4l1.8-1.7a1 1 0 0 1 1-.2l4 1a1 1 0 0 1 .8 1V17a2 2 0 0 1-2 2A17 17 0 0 1 5 4z"/>'
) + '</svg>',

'chat': HEAD24 + (
    '<path d="M21 11.5a8 8 0 0 1-12 7l-5 1.5L5.5 15A8 8 0 1 1 21 11.5z"/>'
    '<circle cx="8.5" cy="11.5" r=".7" fill="currentColor" stroke="none"/>'
    '<circle cx="12" cy="11.5" r=".7" fill="currentColor" stroke="none"/>'
    '<circle cx="15.5" cy="11.5" r=".7" fill="currentColor" stroke="none"/>'
) + '</svg>',

'megaphone': HEAD24 + (
    '<path d="M3 11v2a2 2 0 0 0 2 2h2l8 5V4l-8 5H5a2 2 0 0 0-2 2z"/>'
    '<path d="M18 8a4 4 0 0 1 0 8"/>'
) + '</svg>',

'flash': HEAD24 + (
    '<path d="M13 2L4 14h7l-2 8 9-12h-7l2-8z"/>'
) + '</svg>',

'book': HEAD24 + (
    '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>'
    '<path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5V4.5A2.5 2.5 0 0 1 6.5 2z"/>'
    '<path d="M8 7h8"/>'
) + '</svg>',

'trend-down': HEAD24 + (
    '<path d="M3 7l6 6 4-4 8 8"/>'
    '<path d="M21 17v-4h-4"/>'
) + '</svg>',

'cloud': HEAD24 + (
    '<path d="M17 19H6a4 4 0 0 1-1-7.9 6 6 0 0 1 11.7-1.4A4.5 4.5 0 0 1 17 19z"/>'
) + '</svg>',

'gift': HEAD24 + (
    '<path d="M20 12v9H4v-9"/>'
    '<path d="M2 7h20v5H2z"/>'
    '<path d="M12 21V7"/>'
    '<path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/>'
    '<path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>'
) + '</svg>',

'book-open': HEAD24 + (
    '<path d="M2 5h7c1.7 0 3 1.3 3 3v13c0-1.7-1.3-3-3-3H2V5z"/>'
    '<path d="M22 5h-7c-1.7 0-3 1.3-3 3v13c0-1.7 1.3-3 3-3h7V5z"/>'
) + '</svg>',

'paper-stack': HEAD24 + (
    '<rect x="4" y="3" width="13" height="16" rx="2"/>'
    '<path d="M8 7h7M8 11h7M8 15h5"/>'
    '<path d="M20 7v12a2 2 0 0 1-2 2H7"/>'
) + '</svg>',

# 选区框选(⬚)
'frame': ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" '
          'fill="none" stroke="currentColor" stroke-width="1.75" '
          'stroke-linecap="round" stroke-linejoin="round">'
          '<rect x="3.5" y="3.5" width="17" height="17" rx="2" stroke-dasharray="3 2.5"/>'
          '<path d="M9 10l3 3 3-3M12 13V7"/>'
          '</svg>'),

# 朋友圈(◐, 半阴半阳)
'moments': ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" '
            'fill="none" stroke="currentColor" stroke-width="1.75" '
            'stroke-linecap="round" stroke-linejoin="round">'
            '<circle cx="12" cy="12" r="9"/>'
            '<path d="M12 3a9 9 0 0 1 0 18V3z" fill="currentColor" stroke="none"/>'
            '</svg>'),

# 旋转(顺时针)
'rotate-cw': HEAD24 + (
    '<path d="M21 12a9 9 0 1 1-3.6-7.2"/>'
    '<path d="M21 4v5h-5"/>'
) + '</svg>',

# 重置(逆时针)
'rotate-ccw': HEAD24 + (
    '<path d="M3 12a9 9 0 1 0 3.6-7.2"/>'
    '<path d="M3 4v5h5"/>'
) + '</svg>',

# 裁剪
'crop': HEAD24 + (
    '<path d="M6 2v14a2 2 0 0 0 2 2h14"/>'
    '<path d="M18 22V8a2 2 0 0 0-2-2H2"/>'
) + '</svg>',

# 相册
'album': HEAD24 + (
    '<rect x="3" y="3" width="18" height="18" rx="2"/>'
    '<circle cx="9" cy="9" r="1.6"/>'
    '<path d="M21 16l-5-5L8 19"/>'
) + '</svg>',

# 首页(房子)
'home': HEAD24 + (
    '<path d="M3 11l9-7 9 7v9a2 2 0 0 1-2 2h-4v-7h-6v7H5a2 2 0 0 1-2-2v-9z"/>'
) + '</svg>',

# 时钟(秒表)
'clock': HEAD24 + (
    '<circle cx="12" cy="12" r="9"/>'
    '<path d="M12 7v5l3 3"/>'
) + '</svg>',

# 无穷大
'infinity': HEAD24 + (
    '<path d="M18.18 8.04a4 4 0 0 0-5.66 0L12 8.56l-.52-.52a4 4 0 1 0 0 5.66l.52-.52.52.52a4 4 0 0 0 5.66-5.66z"/>'
) + '</svg>',
}

import base64

for name, body in icons.items():
    p = os.path.join(OUT, name + '.svg')
    with open(p, 'w', encoding='utf-8') as f:
        f.write(body)
    print('wrote', p)

# 同时生成 assets/icons.wxss(全部 base64 内联,WXSS 内可用 mask-image)
wxss_path = os.path.join(ROOT, 'assets', 'icons.wxss')
lines = []
lines.append('/* 自动生成: 高级线型图标(mask-image, 颜色继承 currentColor) */')
lines.append('.icon {')
lines.append('  display: inline-block;')
lines.append('  vertical-align: middle;')
lines.append('  width: 1em;')
lines.append('  height: 1em;')
lines.append('  background-color: currentColor;')
lines.append('  -webkit-mask-repeat: no-repeat;')
lines.append('  -webkit-mask-position: center;')
lines.append('  -webkit-mask-size: contain;')
lines.append('          mask-repeat: no-repeat;')
lines.append('          mask-position: center;')
lines.append('          mask-size: contain;')
lines.append('}')
lines.append('.icon-lg { width: 2em; height: 2em; }')
lines.append('.icon-xl { width: 3em; height: 3em; }')

for name, body in icons.items():
    b64 = base64.b64encode(body.encode('utf-8')).decode('ascii')
    url = f'url("data:image/svg+xml;base64,{b64}")'
    lines.append(f'.icon-{name} {{ -webkit-mask-image: {url}; mask-image: {url}; }}')

with open(wxss_path, 'w', encoding='utf-8') as f:
    f.write('\n'.join(lines) + '\n')
print('wrote', wxss_path)

print(f'\nTotal: {len(icons)} svg files in {OUT}')
print(f'WXSS size: {os.path.getsize(wxss_path)} bytes')

# ===== TabBar PNG 图标 =====
from PIL import Image, ImageDraw

TAB_OUT = os.path.join(ROOT, 'assets', 'tab')
os.makedirs(TAB_OUT, exist_ok=True)
SIZE = 162  # 高清两倍图,微信推荐 81×81;用 2× 渲染再缩放
W = SIZE
GRAY = (153, 153, 153, 255)   # #999999 未选中
GREEN = (62, 194, 143, 255)   # #3ec28f 选中

def make_canvas():
    return Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))

def stroke_width():
    return 8  # 在 2× 画布上的描边宽度

def draw_home(active):
    """书本 / 笔记本"""
    img = make_canvas()
    d = ImageDraw.Draw(img)
    color = GREEN if active else GRAY
    sw = stroke_width()
    # 书脊在左侧,书页朝右
    left, right = 32, 130
    top, bot  = 24, 138
    # 外框
    d.rounded_rectangle((left, top, right, bot), radius=10, outline=color, width=sw,
                        fill=color if active else None)
    # 书脊竖线(在左侧 1/4 处)
    spine_x = left + 22
    line_color = (255, 255, 255, 255) if active else color
    d.line((spine_x, top + 12, spine_x, bot - 12), fill=line_color, width=sw - 2)
    # 内部书签三角(中间偏上)
    if active:
        # 在填充态画一个白色书签
        d.polygon([(94, top + 8), (114, top + 8), (104, top + 36)], fill=(255,255,255,255))
    else:
        d.polygon([(94, top + 8), (114, top + 8), (104, top + 36)], outline=color, width=sw - 2)
    return img

def draw_docs(active):
    """文档 + 横线"""
    img = make_canvas()
    d = ImageDraw.Draw(img)
    color = GREEN if active else GRAY
    sw = stroke_width()
    left, right = 36, 126
    top, bot   = 22, 140
    # 折角效果: 主体路径
    corner = 26
    if active:
        # 填充版
        pts = [(left, top), (right - corner, top), (right, top + corner),
               (right, bot), (left, bot)]
        d.polygon(pts, fill=color)
        # 折角小三角(白色)
        d.polygon([(right - corner, top), (right - corner, top + corner), (right, top + corner)], fill=(255,255,255,255))
        # 文本横线(白色)
        line_color = (255,255,255,255)
        for i, y in enumerate([74, 96, 118]):
            x2 = right - 18 if i < 2 else right - 40
            d.line((left + 16, y, x2, y), fill=line_color, width=sw - 2)
    else:
        # 线条版
        pts = [(left, top), (right - corner, top), (right, top + corner),
               (right, bot), (left, bot), (left, top)]
        d.line(pts, fill=color, width=sw, joint='curve')
        # 折角
        d.line([(right - corner, top), (right - corner, top + corner), (right, top + corner)],
               fill=color, width=sw, joint='curve')
        # 文本横线
        for i, y in enumerate([74, 96, 118]):
            x2 = right - 18 if i < 2 else right - 40
            d.line((left + 16, y, x2, y), fill=color, width=sw - 2)
    return img

def draw_user(active):
    """半身人像: 头(圆) + 肩(半椭圆)"""
    img = make_canvas()
    d = ImageDraw.Draw(img)
    color = GREEN if active else GRAY
    sw = stroke_width()
    # 头
    head_cx, head_cy, head_r = 81, 56, 26
    if active:
        d.ellipse((head_cx-head_r, head_cy-head_r, head_cx+head_r, head_cy+head_r), fill=color)
    else:
        d.ellipse((head_cx-head_r, head_cy-head_r, head_cx+head_r, head_cy+head_r), outline=color, width=sw)
    # 肩部(底部半圆)
    sh_left, sh_top, sh_right, sh_bot = 22, 92, 140, 188
    if active:
        # 创建剪切掩码: 只取上半部分
        d.pieslice((sh_left, sh_top, sh_right, sh_bot), 180, 360, fill=color)
    else:
        d.arc((sh_left, sh_top, sh_right, sh_bot), 180, 360, fill=color, width=sw)
    return img

specs = [
    ('home',  False, draw_home),
    ('home',  True,  draw_home),
    ('docs',  False, draw_docs),
    ('docs',  True,  draw_docs),
    ('me',    False, draw_user),
    ('me',    True,  draw_user),
]
for name, active, fn in specs:
    img = fn(active)
    # 缩到 81×81 输出
    out = img.resize((81, 81), Image.LANCZOS)
    fn_name = f'{name}-on.png' if active else f'{name}.png'
    out.save(os.path.join(TAB_OUT, fn_name), 'PNG')
    print('wrote', fn_name, os.path.getsize(os.path.join(TAB_OUT, fn_name)), 'bytes')

print(f'\nTab icons: 6 files in {TAB_OUT}')
