#!/usr/bin/env python3
"""Draws every brand image from one description of the logo: app icons (standard and festival), Android adaptive and
notification icons, the launch image, and the email banners. Needs Pillow and the macOS system font.
The logo is the plain word "within"; the dot of the i after the h is a small ring with a faint orbit around it.
Run from app/:  python3 scripts/make-brand.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

APP = Path(__file__).resolve().parent.parent
ASSETS = APP / 'assets'
MAIL = APP.parent / 'server' / 'internal' / 'api' / 'web' / 'mail'
FONT = '/System/Library/Fonts/SFNS.ttf'
SS = 4  # draw large, then scale down, for smooth edges

def font(px):
    f = ImageFont.truetype(FONT, px)
    f.set_variation_by_name('Bold')
    return f

def word(layer, cx, cy, width, alpha=255):
    """Draws the logo centred at (cx, cy), `width` wide, in white on a transparent layer."""
    probe = font(1000)
    letters = ['w', 'i', 't', 'h', 'ı', 'n']
    track = -0.018
    total = sum(probe.getlength(c) for c in letters) + 1000 * track * (len(letters) - 1)
    size = int(1000 * width / total)
    f = font(size)
    d = ImageDraw.Draw(layer)
    ascent_x = -f.getbbox('x', anchor='ls')[1]
    base = cy + ascent_x * 0.62
    x = cx - width / 2
    for i, c in enumerate(letters):
        d.text((x, base), c, font=f, fill=(255, 255, 255, alpha), anchor='ls')
        if i == 4:
            # where the normal dot of an i sits
            top = f.getbbox('i', anchor='ls')[1]
            mx = x + f.getlength(c) / 2
            r = size * 0.083
            dot_y = base + top + r
            lw = max(1, int(size * 0.036))
            d.ellipse([mx - r, dot_y - r, mx + r, dot_y + r], outline=(255, 255, 255, alpha), width=lw)
            orbit = size * 0.2
            thin = max(1, int(size * 0.012))
            d.ellipse([mx - orbit, dot_y - orbit, mx + orbit, dot_y + orbit], outline=(255, 255, 255, int(alpha * 0.35)), width=thin)
            s = size * 0.026
            sx, sy = mx + orbit * 0.78, dot_y - orbit * 0.62
            d.ellipse([sx - s, sy - s, sx + s, sy + s], fill=(255, 255, 255, int(alpha * 0.9)))
        x += f.getlength(c) + size * track

def gradient(w, h, top, bottom):
    a = tuple(int(top[i:i + 2], 16) for i in (1, 3, 5))
    b = tuple(int(bottom[i:i + 2], 16) for i in (1, 3, 5))
    small = Image.new('RGB', (64, 64))
    for y in range(64):
        for x in range(64):
            t = (x + y) / 126
            small.putpixel((x, y), tuple(round(a[k] + (b[k] - a[k]) * t) for k in range(3)))
    return small.resize((w, h), Image.BICUBIC).convert('RGBA')

def logo(size_w, size_h, word_width, bg=None, out=None):
    w, h = size_w * SS, size_h * SS
    layer = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    word(layer, w / 2, h / 2, word_width * SS)
    img = layer
    if bg:
        img = gradient(w, h, *bg)
        img.alpha_composite(layer)
    img = img.resize((size_w, size_h), Image.LANCZOS)
    out.parent.mkdir(parents=True, exist_ok=True)
    (img.convert('RGB') if bg else img).save(out)

ICONS = {
    'new_year': ('#3b3f9a', '#1a1c52'), 'republic': ('#e6862f', '#1c7a4a'), 'holi': ('#d6458a', '#7a3fb8'),
    'independence': ('#e6862f', '#1c7a4a'), 'diwali': ('#d98a1b', '#6b2410'), 'christmas': ('#b53a3f', '#1f5a3b'),
}
ROSE = ('#b6466c', '#933153')

logo(1024, 1024, 700, ROSE, ASSETS / 'icon.png')
logo(1024, 1024, 540, None, ASSETS / 'adaptive-icon.png')
logo(1024, 1024, 760, None, ASSETS / 'splash-icon.png')
logo(96, 96, 90, None, ASSETS / 'notification-icon.png')
logo(48, 48, 40, ROSE, ASSETS / 'favicon.png')
for name, colors in ICONS.items():
    logo(1024, 1024, 700, colors, ASSETS / 'icons' / f'{name}-icon.png')
for name, colors in {'account': ROSE, 'safety': ('#8f2f50', '#4a1630'), 'invite': ('#cc5a82', '#a63d60'), 'digest': ('#7d2848', '#3b1226')}.items():
    logo(1200, 300, 330, colors, MAIL / f'header-{name}.png')
