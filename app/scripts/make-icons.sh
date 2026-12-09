#!/usr/bin/env bash
# Regenerates the app icon, adaptive icon, splash and favicon from the logo geometry (needs rsvg-convert: brew install librsvg).
set -euo pipefail
cd "$(dirname "$0")/../assets"

# The mark: a solid dot (you) with fading rings (the people around you who can see you). 1024 x 1024.
mark() { # $1 = colour, $2 = overall opacity of the rings
cat <<SVG
<g fill="none" stroke="$1" stroke-linecap="round">
  <circle cx="512" cy="512" r="236" stroke-width="30" opacity="0.92"/>
  <circle cx="512" cy="512" r="338" stroke-width="22" opacity="0.5"/>
  <circle cx="512" cy="512" r="440" stroke-width="16" opacity="0.24"/>
</g>
<circle cx="512" cy="512" r="116" fill="$1"/>
SVG
}

# App icon: rose gradient square, white mark (iOS rounds the corners itself).
cat > icon.svg <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#cc5079"/><stop offset="1" stop-color="#8a2d4d"/></linearGradient>
    <radialGradient id="h" cx="0.3" cy="0.2" r="0.8"><stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1024" height="1024" fill="url(#g)"/><rect width="1024" height="1024" fill="url(#h)"/>
  $(mark '#ffffff' 0.38)
</svg>
SVG
rsvg-convert -w 1024 -h 1024 icon.svg -o icon.png

# Android adaptive icon foreground: the mark inside the 66% safe zone, transparent background.
cat > adaptive-icon.svg <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <g transform="translate(512 512) scale(0.74) translate(-512 -512)">$(mark '#ffffff' 0.38)</g>
</svg>
SVG
rsvg-convert -w 1024 -h 1024 adaptive-icon.svg -o adaptive-icon.png

# Splash: the white mark on transparent (the splash screen supplies the rose background).
cat > splash-icon.svg <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">$(mark '#ffffff' 0.38)</svg>
SVG
rsvg-convert -w 1024 -h 1024 splash-icon.svg -o splash-icon.png

# Android notification icon: white on transparent, simple shape only.
cat > notification-icon.svg <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 1024 1024">$(mark '#ffffff' 1)</svg>
SVG
rsvg-convert -w 96 -h 96 notification-icon.svg -o notification-icon.png
rsvg-convert -w 48 -h 48 icon.svg -o favicon.png
rm -f icon.svg adaptive-icon.svg splash-icon.svg notification-icon.svg
echo "icons written to $(pwd)"
