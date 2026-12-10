# Within app (Expo / React Native)

Expo SDK 58, React Native 0.88, React 19, Expo Router. iOS uses Apple Maps; Android uses MapLibre with free tiles.

## Requirements
Node 22 (`nvm use 22.22.1`), Xcode for iOS, JDK 17 and the Android SDK for Android. No emulator is needed: builds go
straight to a phone or produce an APK.

## iPhone
```bash
npm install
npx expo prebuild --platform ios && (cd ios && pod install)    # export LANG=en_US.UTF-8 first
xcodebuild -workspace ios/Within.xcworkspace -scheme Within -configuration Release \
  -destination id=<device id> -allowProvisioningUpdates DEVELOPMENT_TEAM=WZJ85J7B92
xcrun devicectl device install app --device <device id> <path to Within.app>
```

## Android (APK, no emulator)
```bash
npx expo prebuild --platform android --no-install
echo "sdk.dir=$HOME/Library/Android/sdk" > android/local.properties
cd android && JAVA_HOME=/opt/homebrew/opt/openjdk@17 ./gradlew assembleRelease
# -> android/app/build/outputs/apk/release/app-release.apk  (copy to the phone and open it)
```
The release APK is signed with the key in `~/.within-keys` (see `plugins/android-release.js`). Keep that folder backed
up: updates must be signed with the same key. Push on Android needs `google-services.json` (Firebase) in this folder.

## Optional features, switched on by build environment
- `GOOGLE_IOS_CLIENT_ID`, `GOOGLE_WEB_CLIENT_ID`: Google sign-in (the button appears only when set).
- `EXPO_PUBLIC_API_URL`: a different backend (default is the AWS address in `app.config.ts`).

## Structure
- `src/app` screens: `(auth)`, `(tabs)` Map, Driving, Safety, Chat, Feed; space, chat, profile, settings, onboarding.
- `src/components` UI kit (`ui/`), brand (logo, splash, backdrop, illustrations), map, bottom sheet.
- `src/lib` API client, realtime socket, tracking, push, places search, units, app lock, Google sign-in.
- `src/store` auth, settings, live positions, toasts. Nothing is stored on the phone except sign-in tokens and
  the app-lock switch; all data lives in the cloud.
- `app-intents/` Swift: Siri answers from the server without opening the app, and Apple place search (iOS only).
