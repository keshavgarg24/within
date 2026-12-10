#!/usr/bin/env python3
"""Draws every brand image from src/components/brand/{logo,motifs}.json, the same data the app draws on screen.
The logo reads "within": the i after the h is the straight side of a soft D that rings the n. Festival versions keep
the colours and add one small touch around the word.
Needs rsvg-convert (brew install librsvg). Run from app/:  python3 scripts/make-brand.py"""
import json, subprocess, tempfile
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
ASSETS = APP / 'assets'
MAIL = APP.parent / 'server' / 'internal' / 'api' / 'web' / 'mail'
LOGO = json.loads((APP / 'src/components/brand/logo.json').read_text())
MOTIFS = json.loads((APP / 'src/components/brand/motifs.json').read_text())
ROSE = '#a2405f'
# these sit behind the word; everything else sits on top of it
BEHIND = {'diwali', 'holi'}

def shapes(name):
    out = ''
    for s in MOTIFS[name]:
        if s['t'] == 'c':
            out += f'<circle cx="{s["cx"]}" cy="{s["cy"]}" r="{s["r"]}" fill="{s["fill"]}" opacity="{s["o"]}"/>'
        else:
            stroke = f' stroke="{s["stroke"]}" stroke-width="{s["w"]}" stroke-linecap="round"' if 'stroke' in s else ''
            out += f'<path d="{s["d"]}" fill="{s["fill"]}" opacity="{s["o"]}"{stroke}/>'
    return out

def logo(cx, cy, width, season=None, color='#ffffff'):
    vx, vy, vw, vh = LOGO['viewBox']
    s = width / vw
    g = f'<g transform="translate({cx - width / 2 - vx * s} {cy - (vy + vh / 2) * s}) scale({s})">'
    if season in BEHIND:
        g += shapes(season)
    for l in LOGO['letters']:
        g += f'<path transform="translate({l["x"]} 0)" d="{l["d"]}" fill="{color}"/>'
    g += f'<path d="{LOGO["d"]}" fill="none" stroke="{color}" stroke-width="{LOGO["stroke"]}" stroke-linejoin="round"/>'
    if season and season not in BEHIND:
        g += shapes(season)
    return g + '</g>'

def render(path, w, h, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', suffix='.svg', delete=False) as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{body}</svg>')
    subprocess.run(['rsvg-convert', '-w', str(w), '-h', str(h), f.name, '-o', str(path)], check=True)
    Path(f.name).unlink()

def solid(w, h, color):
    return f'<rect width="{w}" height="{h}" fill="{color}"/>'

render(ASSETS / 'icon.png', 1024, 1024, solid(1024, 1024, ROSE) + logo(512, 512, 780))
render(ASSETS / 'adaptive-icon.png', 1024, 1024, logo(512, 512, 600))
render(ASSETS / 'notification-icon.png', 96, 96, f'<g transform="scale({96 / 1024})">{logo(512, 512, 970)}</g>')
render(ASSETS / 'favicon.png', 48, 48, f'<g transform="scale({48 / 1024})">{solid(1024, 1024, ROSE)}{logo(512, 512, 880)}</g>')
# the system launch screen is only the colour: the app then animates the logo on it, so nothing jumps
render(ASSETS / 'splash-icon.png', 8, 8, '')
for name in MOTIFS:
    render(ASSETS / 'icons' / f'{name}-icon.png', 1024, 1024, solid(1024, 1024, ROSE) + logo(512, 512, 760, name))
    render(ASSETS / 'icons' / f'{name}-foreground.png', 1024, 1024, logo(512, 512, 580, name))
for name, bg in {'account': ROSE, 'safety': '#6e2540', 'invite': ROSE, 'digest': '#4d1d30'}.items():
    render(MAIL / f'header-{name}.png', 1200, 300, solid(1200, 300, bg) + logo(600, 150, 430))
