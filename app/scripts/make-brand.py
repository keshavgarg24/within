#!/usr/bin/env python3
"""Draws every brand image from src/components/brand/{logo,motifs}.json, the same data the app draws on screen.
The logo reads "within": "with" followed by a speech bubble holding a map pin (the i) and the n. Festival versions
keep the colours and add one small touch around the word.
App icons are written without transparency: iOS rejects an icon with an alpha channel and may show a placeholder.
Needs rsvg-convert (brew install librsvg) and sips (macOS). Run from app/:  python3 scripts/make-brand.py"""
import json, subprocess, tempfile
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
ASSETS = APP / 'assets'
SERVER = APP.parent / 'server' / 'internal'
MAIL = SERVER / 'mail' / 'art'
SITE = SERVER / 'api' / 'web' / 'site'
LOGO = json.loads((APP / 'src/components/brand/logo.json').read_text())
MOTIFS = json.loads((APP / 'src/components/brand/motifs.json').read_text())
ROSE = '#a63d60'
BEHIND = {'diwali', 'holi'}  # these sit behind the word; everything else sits on top of it
VX, VY, VW, VH = LOGO['viewBox']


def shapes(name):
    tx, ty, k = LOGO['motif']  # festival art is drawn on its own grid and placed onto the logo
    out = ''
    for s in MOTIFS[name]:
        if s['t'] == 'c':
            out += f'<circle cx="{s["cx"]}" cy="{s["cy"]}" r="{s["r"]}" fill="{s["fill"]}" opacity="{s["o"]}"/>'
        else:
            stroke = f' stroke="{s["stroke"]}" stroke-width="{s["w"]}" stroke-linecap="round"' if 'stroke' in s else ''
            out += f'<path d="{s["d"]}" fill="{s["fill"]}" opacity="{s["o"]}"{stroke}/>'
    return f'<g transform="translate({tx} {ty}) scale({k})">{out}</g>'


def word(color='#ffffff'):
    return (f'<path d="{LOGO["word"]}" fill="{color}"/><path d="{LOGO["mark"]}" fill="{color}" fill-rule="evenodd"/>'
            f'<path d="{LOGO["dots"]}" fill="{color}"/>')


def logo(cx, cy, width, season=None, color='#ffffff'):
    k = width / VW
    g = f'<g transform="translate({cx - width / 2 - VX * k} {cy - (VY + VH / 2) * k}) scale({k})">'
    if season in BEHIND:
        g += shapes(season)
    g += word(color)
    if season and season not in BEHIND:
        g += shapes(season)
    return g + '</g>'


def mark(cx, cy, width, color='#ffffff'):
    """Only the bubble: for places too small for the whole word."""
    x, y, w, h = 1086, 900, 271, 231
    k = width / w
    return (f'<g transform="translate({cx - width / 2 - x * k} {cy - (y + h / 2) * k}) scale({k})">'
            f'<path d="{LOGO["mark"]}" fill="{color}" fill-rule="evenodd"/><path d="{LOGO["dots"]}" fill="{color}"/></g>')


def render(path, w, h, body, opaque=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', suffix='.svg', delete=False) as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{body}</svg>')
    subprocess.run(['rsvg-convert', '-w', str(w), '-h', str(h), f.name, '-o', str(path)], check=True)
    Path(f.name).unlink()
    if opaque:  # a round trip through JPEG at full quality drops the alpha channel
        jpg = path.with_suffix('.tmp.jpg')
        subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '100', str(path), '--out', str(jpg)], check=True, capture_output=True)
        subprocess.run(['sips', '-s', 'format', 'png', str(jpg), '--out', str(path)], check=True, capture_output=True)
        jpg.unlink()


def solid(w, h, color):
    return f'<rect width="{w}" height="{h}" fill="{color}"/>'


render(ASSETS / 'icon.png', 1024, 1024, solid(1024, 1024, ROSE) + logo(512, 512, 800), opaque=True)
# iOS 18 dark and tinted home screens get their own artwork instead of the system's guess
render(ASSETS / 'icon-dark.png', 1024, 1024, solid(1024, 1024, '#1c0d13') + logo(512, 512, 800, color='#f08cab'), opaque=True)
render(ASSETS / 'icon-tinted.png', 1024, 1024, solid(1024, 1024, '#000000') + logo(512, 512, 800), opaque=True)
render(ASSETS / 'adaptive-icon.png', 1024, 1024, logo(512, 512, 610))
render(ASSETS / 'monochrome-icon.png', 1024, 1024, mark(512, 512, 470))
# Android shows only the shape of this one, tinted by the system, so it must be the simple mark
render(ASSETS / 'notification-icon.png', 96, 96, mark(48, 48, 84))
render(ASSETS / 'favicon.png', 48, 48, solid(48, 48, ROSE) + mark(24, 24, 36))
# the system launch screen is only the colour: the app then animates the logo on it, so nothing jumps
render(ASSETS / 'splash-icon.png', 8, 8, '')
for name in MOTIFS:
    render(ASSETS / 'icons' / f'{name}-icon.png', 1024, 1024, solid(1024, 1024, ROSE) + logo(512, 512, 780, name), opaque=True)
    render(ASSETS / 'icons' / f'{name}-foreground.png', 1024, 1024, logo(512, 512, 590, name))
for name, bg in {'account': ROSE, 'safety': '#6e2540', 'invite': ROSE, 'digest': '#4d1d30'}.items():
    render(MAIL / f'header-{name}.png', 1200, 300, solid(1200, 300, bg) + logo(600, 150, 400))

SITE.mkdir(parents=True, exist_ok=True)
(SITE / 'logo.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{VX} {VY} {VW} {VH}">{word()}</svg>')
render(SITE / 'icon.png', 256, 256, solid(256, 256, ROSE) + mark(128, 128, 170), opaque=True)
# small previews for the admin console's app-icon chooser
render(SITE / 'appicon-default.png', 160, 160, f'<g transform="scale({160 / 1024})">{solid(1024, 1024, ROSE)}{logo(512, 512, 800)}</g>', opaque=True)
for name in MOTIFS:
    render(SITE / f'appicon-{name}.png', 160, 160, f'<g transform="scale({160 / 1024})">{solid(1024, 1024, ROSE)}{logo(512, 512, 780, name)}</g>', opaque=True)
render(SITE / 'og.png', 1200, 630, solid(1200, 630, ROSE) + logo(600, 315, 640), opaque=True)
