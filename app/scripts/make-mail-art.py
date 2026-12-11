#!/usr/bin/env python3
"""Draws the pictures used in Within's emails into server/internal/mail/art/ (served at /assets/mail/).
The character is the speech bubble from the logo, so every email is recognisably ours and nothing is licensed from
anyone. Needs rsvg-convert (brew install librsvg). Run from app/:  python3 scripts/make-mail-art.py"""
import json, math, random, subprocess, tempfile
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
OUT = APP.parent / 'server' / 'internal' / 'mail' / 'art'
LOGO = json.loads((APP / 'src/components/brand/logo.json').read_text())
ROSE, DEEP, INK, BLUSH, PAPER, GOLD, SKY, LEAF = '#a63d60', '#6e2540', '#2a1520', '#f9e4ec', '#ffffff', '#f2b134', '#7cc4dd', '#5fae86'


def render(name, w, h, body, vw=None, vh=None):
    vw, vh = vw or w, vh or h
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {vw} {vh}">{body}</svg>'
    with tempfile.NamedTemporaryFile('w', suffix='.svg', delete=False) as f:
        f.write(svg)
    subprocess.run(['rsvg-convert', '-o', str(OUT / f'{name}.png'), f.name], check=True)
    Path(f.name).unlink()


# ---- scenery: a quiet street map ----

def land(tint=BLUSH, road=PAPER):
    r = random.Random(7)
    s = f'<rect width="1200" height="540" fill="{tint}"/>'
    s += f'<g stroke="{road}" fill="none" stroke-linecap="round" opacity=".75">'
    s += '<path d="M-40 420 C 220 380, 300 500, 560 440 S 940 330, 1240 380" stroke-width="46"/>'
    s += '<path d="M120 -40 C 150 160, 60 300, 200 580" stroke-width="30"/>'
    s += '<path d="M960 -40 C 900 150, 1080 270, 1000 580" stroke-width="30"/>'
    s += '<path d="M-40 130 C 300 190, 700 40, 1240 120" stroke-width="18"/></g>'
    for _ in range(16):
        x, y = r.choice([r.uniform(20, 330), r.uniform(870, 1180)]), r.uniform(40, 500)
        s += f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{r.uniform(7, 15):.0f}" fill="{LEAF}" opacity=".28"/>'
    return s


def route(d):
    return f'<path d="{d}" fill="none" stroke="{ROSE}" stroke-width="7" stroke-linecap="round" stroke-dasharray="2 22" opacity=".8"/>'


def pin(x, y, k=1.0, color=ROSE):
    return (f'<g transform="translate({x} {y}) scale({k})"><ellipse cx="0" cy="4" rx="18" ry="6" fill="{INK}" opacity=".15"/>'
            f'<path d="M0 0C-6 -18 -26 -30 -26 -50a26 26 0 1 1 52 0C26 -30 6 -18 0 0Z" fill="{color}"/>'
            f'<circle cx="0" cy="-50" r="10" fill="{PAPER}"/></g>')


# ---- the character ----

def arm(d, color):
    return f'<path d="{d}" fill="none" stroke="{color}" stroke-width="22" stroke-linecap="round"/>'


def buddy(x, y, k=1.0, color=ROSE, left='M-118 20 q-48 18 -52 62', right='M118 20 q48 18 52 62', look=0, mood='smile', hat=''):
    """x,y is the ground between the feet."""
    s = f'<g transform="translate({x} {y}) scale({k})"><ellipse cx="0" cy="6" rx="140" ry="18" fill="{INK}" opacity=".14"/>'
    s += f'<g stroke="{DEEP}" stroke-width="24" stroke-linecap="round"><path d="M-46 -62 v50"/><path d="M52 -62 v50"/></g>'
    s += f'<ellipse cx="-56" cy="-6" rx="30" ry="14" fill="{DEEP}"/><ellipse cx="64" cy="-6" rx="30" ry="14" fill="{DEEP}"/>'
    s += f'<g transform="translate(0 -190)">{arm(left, color)}{arm(right, color)}'
    # the bubble and its tail
    s += f'<path d="M-86 -128H86C112 -128 132 -108 132 -82V72C132 98 112 118 86 118H-2L-76 178V118H-86C-112 118 -132 98 -132 72V-82C-132 -108 -112 -128 -86 -128Z" fill="{color}"/>'
    s += f'<path d="M-104 -84C-102 -100 -92 -108 -74 -108" fill="none" stroke="{PAPER}" stroke-width="13" stroke-linecap="round" opacity=".45"/>'
    for ex in (-42, 42):
        s += f'<ellipse cx="{ex}" cy="-30" rx="27" ry="32" fill="{PAPER}"/><circle cx="{ex + look}" cy="-26" r="14" fill="{INK}"/><circle cx="{ex + look + 5}" cy="-31" r="5" fill="{PAPER}"/>'
    s += f'<ellipse cx="-80" cy="14" rx="18" ry="11" fill="#f08aa8" opacity=".7"/><ellipse cx="80" cy="14" rx="18" ry="11" fill="#f08aa8" opacity=".7"/>'
    mouth = {'smile': 'M-30 26 Q0 58 30 26', 'open': 'M-30 24 Q0 74 30 24 Z', 'soft': 'M-20 34 Q0 48 20 34'}[mood]
    s += f'<path d="{mouth}" fill="{INK if mood == "open" else "none"}" stroke="{INK}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>'
    return s + hat + '</g></g>'


def confetti(seed, n=70):
    r = random.Random(seed)
    s = ''
    for _ in range(n):
        x, y = r.uniform(40, 1160), r.uniform(20, 360)
        c = r.choice([ROSE, GOLD, SKY, LEAF, DEEP])
        s += f'<rect x="{x:.0f}" y="{y:.0f}" width="{r.uniform(8, 20):.0f}" height="{r.uniform(5, 9):.0f}" rx="2" fill="{c}" transform="rotate({r.uniform(0, 180):.0f} {x:.0f} {y:.0f})" opacity=".85"/>'
    return s


def card(x, y, w, h, tilt=0):
    return f'<g transform="translate({x} {y}) rotate({tilt})"><rect x="{-w / 2 + 6}" y="{-h / 2 + 12}" width="{w}" height="{h}" rx="22" fill="{INK}" opacity=".12"/><rect x="{-w / 2}" y="{-h / 2}" width="{w}" height="{h}" rx="22" fill="{PAPER}"/>'


def envelope(x, y, k=1.0, tilt=0):
    return (f'<g transform="translate({x} {y}) rotate({tilt}) scale({k})"><rect x="-80" y="-54" width="160" height="108" rx="14" fill="{PAPER}" stroke="{DEEP}" stroke-width="8"/>'
            f'<path d="M-74 -46 L0 14 L74 -46" fill="none" stroke="{DEEP}" stroke-width="8" stroke-linejoin="round"/></g>')


def heart(x, y, k=1.0, color=ROSE):
    return f'<path transform="translate({x} {y}) scale({k})" d="M0 22C-30 0 -34 -26 -16 -30C-6 -32 0 -22 0 -18C0 -22 6 -32 16 -30C34 -26 30 0 0 22Z" fill="{color}"/>'


def hero(name, body):
    render(f'hero-{name}', 1200, 540, body)


OUT.mkdir(parents=True, exist_ok=True)

# a code to type in: holding up a ticket of dots
dots = ''.join(f'<circle cx="{-105 + i * 42}" cy="0" r="13" fill="{ROSE}"/>' for i in range(6))
hero('code', land() + route('M210 460 C 330 330, 400 300, 470 330') + pin(205, 465, 1.3) +
     buddy(470, 492, 1.05, right='M118 30 q70 10 108 -26', look=9) + card(780, 280, 310, 130, -6) + dots + '</g>' +
     f'<g transform="translate(960 130)"><circle r="46" fill="none" stroke="{GOLD}" stroke-width="22"/><path d="M34 34 L120 120 M92 92 l26 -26 M120 120 l22 -22" stroke="{GOLD}" stroke-width="22" stroke-linecap="round" fill="none"/></g>')

hero('welcome', land() + confetti(3) + route('M170 450 C 260 300, 330 480, 470 400') + pin(170, 455, 1.2) + pin(1050, 250, 1.1, DEEP) +
     f'<g transform="translate(940 450)"><rect x="-80" y="-110" width="160" height="110" rx="8" fill="{PAPER}"/><path d="M-102 -100 L0 -180 L102 -100 Z" fill="{DEEP}"/><rect x="-24" y="-64" width="48" height="64" rx="6" fill="{GOLD}"/></g>' +
     buddy(560, 495, 1.12, left='M-118 20 q-48 18 -52 62', right='M118 0 q64 -26 58 -100', mood='open') +
     buddy(780, 495, 0.62, color=DEEP, left='M-118 0 q-60 -20 -60 -92', right='M118 20 q48 18 52 62', look=-8))

hero('security', land('#efe6f3') + buddy(450, 492, 1.05, right='M118 30 q56 24 96 12', look=9, mood='soft') +
     f'<g transform="translate(760 270)"><path d="M0 -150 L130 -102 V8 C130 92 74 150 0 178 C-74 150 -130 92 -130 8 V-102 Z" fill="{DEEP}"/>'
     f'<path d="M0 -118 L100 -80 V6 C100 70 58 118 0 142 C-58 118 -100 70 -100 6 V-80 Z" fill="{PAPER}"/>'
     f'<path d="M-52 4 L-12 44 L58 -36" fill="none" stroke="{LEAF}" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/></g>')

hero('missyou', land('#fbe9de') + route('M300 380 C 480 120, 760 120, 930 200') +
     f'<g transform="translate(965 205) rotate(14)"><path d="M-80 0 L90 -56 L20 70 L-4 20 Z" fill="{PAPER}" stroke="{DEEP}" stroke-width="8" stroke-linejoin="round"/><path d="M-4 20 L90 -56" stroke="{DEEP}" stroke-width="8"/></g>' +
     heart(720, 180, 1.8) + heart(780, 120, 1.1, '#e78ba7') + heart(662, 128, .8, '#e78ba7') +
     buddy(470, 495, 1.1, mood='soft', left='M-118 40 q-20 60 24 84', right='M118 10 q58 -10 70 -70', look=10))

hero('invite', land() + confetti(9, 30) + envelope(600, 170, 1.25, -8) + heart(600, 70, 1.3) +
     buddy(390, 495, .98, right='M118 -4 q62 -30 54 -100', look=10, mood='open') +
     buddy(820, 495, .98, color=DEEP, left='M-118 -4 q-62 -30 -54 -100', look=-10, mood='open'))

hero('news', land('#fdf0d8') + buddy(430, 495, 1.08, right='M118 10 q50 6 86 -26', look=10, mood='open') +
     f'<g transform="translate(700 250) rotate(-12)"><path d="M-70 -34 L90 -110 V110 L-70 34 Z" fill="{ROSE}"/><rect x="-124" y="-38" width="62" height="76" rx="14" fill="{DEEP}"/><ellipse cx="90" cy="0" rx="26" ry="112" fill="{GOLD}"/><rect x="-108" y="34" width="34" height="62" rx="12" fill="{DEEP}"/></g>'
     f'<g stroke="{ROSE}" stroke-width="14" stroke-linecap="round" fill="none"><path d="M860 190 l56 -34"/><path d="M880 252 h66"/><path d="M860 316 l56 34"/></g>')

bars = ''.join(f'<rect x="{i * 74}" y="{-h}" width="48" height="{h}" rx="12" fill="{c}"/>' for i, (h, c) in enumerate([(90, SKY), (150, GOLD), (120, LEAF), (214, ROSE)]))
hero('digest', land('#e7f1f4') + buddy(420, 495, 1.05, right='M118 10 q60 -14 84 -60', look=9) + card(790, 290, 380, 300) +
     f'<g transform="translate(-134 108)">{bars}</g><path d="M-140 -86 h150" stroke="{INK}" stroke-width="16" stroke-linecap="round" opacity=".7"/></g>')

hero('places', land('#e6f0e9') + route('M240 470 C 330 260, 520 420, 640 300 S 880 160, 960 230') + pin(240, 475, 1.4) + pin(960, 235, 1.7, DEEP) + pin(655, 300, 1.1, GOLD) +
     buddy(480, 495, .95, right='M118 0 q60 -20 66 -84', look=10, mood='open'))

hero('goodbye', land('#ece8ea', '#ffffff') + buddy(560, 495, 1.1, right='M118 -4 q62 -30 54 -100', mood='soft') +
     f'<g transform="translate(790 440)"><rect x="-76" y="-76" width="152" height="104" rx="18" fill="{DEEP}"/><path d="M-30 -76 v-20 a14 14 0 0 1 14 -14 h32 a14 14 0 0 1 14 14 v20" fill="none" stroke="{DEEP}" stroke-width="13"/><path d="M-76 -34 h152" stroke="{GOLD}" stroke-width="11"/></g>')

lights = '<path d="M0 40 Q 150 130 300 40 T 600 40 T 900 40 T 1200 40" fill="none" stroke="#6e2540" stroke-width="6"/>'
for i in range(1, 24):
    x = i * 50
    t = (x % 300) / 300
    y = 40 + (1 if (x // 300) % 2 == 0 else -1) * 90 * 2 * t * (1 - t)
    lights += f'<ellipse cx="{x}" cy="{y + 22:.0f}" rx="13" ry="19" fill="{[GOLD, ROSE, SKY, LEAF][i % 4]}"/>'
party = f'<path d="M-46 -126 L6 -232 L58 -126 Z" fill="{GOLD}"/><circle cx="6" cy="-236" r="17" fill="{PAPER}"/><path d="M-26 -162 h66 M-6 -196 h30" stroke="{DEEP}" stroke-width="9"/>'
hero('festival', land() + confetti(21) + lights + buddy(600, 505, 1.02, left='M-118 -4 q-62 -30 -54 -100', right='M118 -4 q62 -30 54 -100', mood='open', hat=party))

# the wordmark for the top bar
vx, vy, vw, vh = LOGO['viewBox']
svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="360" height="{round(360 * vh / vw)}" viewBox="{vx} {vy} {vw} {vh}">'
       f'<path d="{LOGO["word"]}" fill="#fff"/><path d="{LOGO["mark"]}" fill="#fff" fill-rule="evenodd"/><path d="{LOGO["dots"]}" fill="#fff"/></svg>')
with tempfile.NamedTemporaryFile('w', suffix='.svg', delete=False) as f:
    f.write(svg)
subprocess.run(['rsvg-convert', '-o', str(OUT / 'logo.png'), f.name], check=True)

# small pictures beside each feature
stroke = f'fill="none" stroke="{ROSE}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"'
GLYPHS = {
    'pin': f'<path d="M56 88C42 72 30 60 30 46a26 26 0 0 1 52 0C82 60 70 72 56 88Z" {stroke}/><circle cx="56" cy="46" r="8" fill="{ROSE}"/>',
    'bell': f'<path d="M34 76h44c-6-6-8-12-8-24a14 14 0 0 0-28 0c0 12-2 18-8 24Z" {stroke}/><path d="M50 86h12M56 32v-6" {stroke}/>',
    'lock': f'<rect x="32" y="52" width="48" height="34" rx="8" {stroke}/><path d="M42 52v-8a14 14 0 0 1 28 0v8" {stroke}/><circle cx="56" cy="68" r="5" fill="{ROSE}"/>',
    'phone': f'<path d="M36 30h12l7 18-9 7c5 11 12 18 23 23l7-9 18 7v12c0 5-4 8-9 8C58 94 20 56 28 38c1-5 4-8 8-8Z" {stroke} transform="translate(-4 -4)"/>',
    'sos': f'<path d="M56 24 90 84H22Z" {stroke}/><path d="M56 46v18" {stroke}/><circle cx="56" cy="74" r="4.5" fill="{ROSE}"/>',
    'car': f'<path d="M26 72V58l8-20h44l8 20v14Z M26 58h60" {stroke}/><circle cx="40" cy="78" r="7" fill="{ROSE}"/><circle cx="72" cy="78" r="7" fill="{ROSE}"/>',
    'link': f'<path d="M48 64 64 48M50 40l8-8a18 18 0 0 1 24 24l-8 8M62 72l-8 8a18 18 0 0 1-24-24l8-8" {stroke}/>',
    'people': f'<circle cx="44" cy="44" r="12" {stroke}/><path d="M24 82c2-30 38-30 40 0" {stroke}/><circle cx="76" cy="48" r="9" {stroke}/><path d="M70 66c14-4 22 6 22 16" {stroke}/>',
}
for name, g in GLYPHS.items():
    render(f'icon-{name}', 112, 112, f'<rect width="112" height="112" rx="30" fill="{BLUSH}"/>{g}')

print('wrote', len(list(OUT.glob('*.png'))), 'pictures,', sum(p.stat().st_size for p in OUT.glob('*.png')) // 1024, 'KB')
