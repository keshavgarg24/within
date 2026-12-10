# Website, admin console and Google sign-in

## Addresses
Everything is served from `https://within.keshavgarg.com`:
home page `/`, privacy `/privacy`, terms `/terms`, admin console `/admin`.

## Custom domain
DNS is at Vercel (CAA allowing `amazon.com`, the ACM validation CNAME, `within` CNAME to CloudFront); the certificate
is in ACM us-east-1 and renews itself while the validation CNAME stays. `server/deploy/aws/deploy.sh` keeps the
address attached.

## Admin console
- **Send notification**: now or later; by platform, inactivity or email; quiet, normal or urgent; opens a chosen screen.
- **Automatic notifications**: editable and switchable; at most one per person every three days, 10 am to 8 pm local.
- **Branding**: any picture is resized in the browser; the home-screen icon is chosen from the ones built into the app.
- **App settings**: banners, oldest version allowed (the app shows an update screen), support email, website text.

## Google sign-in
In Google Cloud Console, project *OAuth consent screen* (Branding):

| Field | Value |
|---|---|
| Application home page | `https://within.keshavgarg.com` |
| Privacy policy | `https://within.keshavgarg.com/privacy` |
| Terms of service | `https://within.keshavgarg.com/terms` |
| Authorised domain | `keshavgarg.com` |

Then create three OAuth client IDs (Credentials): **Web**, **iOS** (bundle `com.keshavgarg.within`) and **Android**
(package `com.consumer.within`, SHA-1 `6F:74:9F:C8:F0:91:0D:E1:9E:13:CA:AE:52:5A:F7:0C:44:0A:36:82`).
The server needs `GOOGLE_CLIENT_IDS`; the app is built with `GOOGLE_IOS_CLIENT_ID` and `GOOGLE_WEB_CLIENT_ID`.

## Brand images
`app/src/components/brand/logo.json` is the logo. After changing it run `python3 scripts/make-brand.py` in `app/`.
