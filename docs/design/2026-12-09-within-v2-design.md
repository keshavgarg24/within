# Within v2: Life360-parity redesign and Apple integration

## Goal
Match the Life360 experience shown by the owner (map + sheet, member timeline, driving report, safety, map types),
with every paid software feature free, real-time behaviour that works with the app closed, iOS system integration
(widgets, Lock Screen, Dynamic Island, Siri, push) and the same features on Android where the OS allows.

## Look
Neutral surfaces (white / near-black), charcoal primary buttons, brand rose `#a63d60` only as accent (selection,
pins, routes, toggles). Large rounded cards. iOS: native Liquid Glass tab bar and glass floating controls, Apple Maps.
Android: Material tabs, MapLibre. Light and dark follow the phone.

## Navigation
Tabs: Circles (map), Driving, Safety, Chat, Feed (Android allows at most five).
Top bar: settings (left), circle switcher (centre), inbox (right).

## Screens
- Circles: full-screen map, markers (avatar bubble, battery, "here for"), saved places, Map type sheet
  (Auto / Street / Satellite), SOS button, draggable sheet with People / Pets / Places / Lists / Events.
- Member: back, sheet with avatar notch, status ("At Home, since ..."), battery, quick replies, place alert switch,
  weekly drives, day-grouped timeline of stays and drives with route previews, bottom bar Directions/Call/Text/Notify.
- Driving: week selector, four event counters with trend, top speed, drives, km, per-person cards, drive detail.
- Safety: SOS with countdown, crash detection, check-in, emergency contacts, "Follow my journey", bubbles.
- Chat: search, status notes row, conversation list with unread dots; room with photos, reactions, replies.

## Server additions
Timeline (stays + drives with events and simplified path), weekly driving report, stay-since on members,
watch mode (viewer asks a phone for high-frequency fixes), per-person place alerts, bubbles, pets and care log,
circle events, journeys with ETA, Live Activity push tokens and APNs `liveactivity` pushes.
All reads of location-derived data keep the existing rule: a point is visible only if it was shared with a circle
both people are in and stored after both joined.

## Not buildable (and not faked)
Roadside assistance, emergency dispatch operators, ID-theft insurance (human services). Tile / AirTag tracking
(no public API). Apple critical alerts and CarPlay (need Apple approval). Speed-limit based speeding (no free
speed-limit data: a fixed threshold is used). Phone-use detection is a heuristic.

## Later
Apple Watch app (needs a separate native watchOS target).
