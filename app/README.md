# Within app (React Native / Expo)

Expo SDK 54, React Native 0.81, React 19.1, Expo Router, MapLibre (free OpenStreetMap basemaps), Zustand.

**Why SDK 54 and not 55:** the Mac has Xcode 16.2. Expo SDK 55 modules that handle permissions (`expo-location`,
`expo-notifications`, `expo-image-picker`, `expo-image`) do not compile with it (they need Swift 6.2 / Xcode 26), and
Within needs all of them. SDK 54 supports Xcode 16.2 officially. Moving to SDK 55 later requires a newer Xcode.

## Run on the iPhone
```bash
nvm use 20.19.4
npm install
npm run prebuild:ios && (cd ios && pod install)   # export LANG=en_US.UTF-8 first
npm run ios            # builds with Xcode and installs on the connected iPhone
npm start              # Metro dev server for live reload
```
Bundle id `com.keshavgarg.within`, team `WZJ85J7B92`, development signing only. Never archived or uploaded.

## Structure
- `src/app` screens (Expo Router): `(auth)` welcome/sign in/up, `(tabs)` Map, Family, Chat, Feed, Me, plus circle, chat room, compose, stories, friends, notifications.
- `src/components` UI kit, floating tab bar, in-app toasts, session manager (socket, push, tracking).
- `src/lib` API client with token refresh, realtime socket, location tracking (foreground + background task), push registration.
- `src/store` auth, live positions, toasts, people.
- `src/theme` brand `#a63d60`, light/dark following the phone.

Backend: the CloudFront address in `app.config.ts` (`extra.apiUrl`).
