# Within app (React Native / Expo)

Expo SDK 55, React Native 0.83, React 19, Expo Router, MapLibre (free OpenStreetMap basemaps), Zustand.
Pinned exactly like the Beat22 app so it builds with the Xcode 16.2 on this Mac
(`expo-modules-core` is held at 55.0.26: 55.0.27 needs Swift 6.2).

## Run on the iPhone
```bash
nvm use 20.19.4
npm install
npm run prebuild:ios && (cd ios && pod install)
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
