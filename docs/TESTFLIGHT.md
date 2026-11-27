# TestFlight deployment

This walks through shipping RAWFACE to TestFlight: Apple Developer setup, the production backend,
App Store Connect (including the PRO subscription), and archiving the build.

## 1. Apple Developer account

You need a paid Apple Developer Program membership.

1. **Identifier:** Certificates, Identifiers & Profiles → Identifiers → **+** → App IDs → App.
   Bundle ID: the value you will use for `RAWFACE_BUNDLE_ID` (for example `com.yourcompany.rawface`).
   Enable **Sign in with Apple** (as a primary App ID) and **In-App Purchase**.
2. **Sign in with Apple key** (lets the backend revoke Apple credentials on account deletion, which
   App Review requires): Keys → **+** → enable *Sign in with Apple* → configure it for your App ID →
   download the `.p8` file (only downloadable once). Note the **Key ID** and your **Team ID**.
3. Find your **Team ID** under Membership details.

## 2. Production backend

Deploy `backend/` before uploading the app, because TestFlight builds use the Release configuration,
which points at your production API.

1. Provision PostgreSQL 14+ with encryption at rest and TLS.
2. Deploy the container built from `backend/Dockerfile` (it downloads Apple's root certificates at
   build time). Set these environment variables (see `backend/.env.example`):

   | Variable | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL`, `DATABASE_SSL` | your database, `require` |
   | `ANTHROPIC_API_KEY` | your production key |
   | `JWT_SECRET` | `openssl rand -hex 32` |
   | `DATA_ENCRYPTION_KEY` | `openssl rand -base64 32` (keep it safe; losing it only prevents Apple token revocation) |
   | `APPLE_BUNDLE_ID` | the bundle ID from step 1 |
   | `APPLE_TEAM_ID`, `APPLE_SIWA_KEY_ID`, `APPLE_SIWA_PRIVATE_KEY` | from step 1.2 (`\n` for newlines) |
   | `APPLE_APP_APPLE_ID` | the numeric Apple ID from App Store Connect (step 3.1) |
   | `APPSTORE_ALLOWED_ENVIRONMENTS` | `Production,Sandbox` (TestFlight and App Review purchases are Sandbox) |
   | `PUBLIC_BASE_URL` | e.g. `https://api.yourdomain.com` |
   | `SUPPORT_EMAIL` | your support address |
   | `TRUST_PROXY` | `true` behind a load balancer |
   | `AUTH_DEV_LOGIN` | `false` (the server refuses to start in production if it is `true`) |

3. Verify: `curl https://api.yourdomain.com/health/ready` returns `"billing":"configured"`, and
   `https://api.yourdomain.com/legal/privacy` renders.
4. Run one real analysis against production data stores from your machine:
   `DATABASE_URL=... ANTHROPIC_API_KEY=... npm run smoke -- selfie.jpg --age 30`.

## 3. App Store Connect

1. **My Apps → + → New App:** platform iOS, name *RAWFACE* (or your chosen name), bundle ID from step 1,
   SKU of your choice. Note the numeric **Apple ID** shown under App Information, and set it as
   `APPLE_APP_APPLE_ID` on the backend.
2. **Subscriptions:** Monetization → Subscriptions → create a group *RAWFACE PRO* and two auto-renewable
   subscriptions whose product IDs match `RAWFACE_PRO_PRODUCT_IDS` and `PRO_PRODUCT_IDS`:
   `rawface.pro.monthly` and `rawface.pro.yearly`. Add prices, localized names and descriptions, and a
   review screenshot of the paywall. Optionally add a one-week free trial to the yearly plan (the local
   `Products.storekit` mirrors this).
3. **App Store Server Notifications:** App Information → App Store Server Notifications → Version 2,
   URL `https://api.yourdomain.com/v1/appstore/notifications` for both Production and Sandbox.
4. **App Privacy:** declare *Photos or Videos* (App Functionality, not linked, not used for tracking),
   *User ID* and *Purchase History* (App Functionality, linked), and *Product Interaction* (usage
   records). These match `ios/RAWFACE/Resources/PrivacyInfo.xcprivacy`.
5. **Privacy Policy URL:** `https://api.yourdomain.com/legal/privacy`.
6. **Age rating:** answer the questionnaire honestly; RAWFACE has no user-generated content shared
   with others. The app itself requires users to be 13 or older.

## 4. Configure and archive the app

1. Create `ios/Config/Local.xcconfig`:

   ```
   RAWFACE_BUNDLE_ID = com.yourcompany.rawface
   RAWFACE_DEVELOPMENT_TEAM = ABCDE12345
   RAWFACE_SUPPORT_EMAIL = support@yourdomain.com
   RAWFACE_API_BASE_URL[config=Release] = https:/$()/api.yourdomain.com
   ```

2. Open `ios/RAWFACE.xcodeproj`, select the **RAWFACE** target → Signing & Capabilities, and confirm
   automatic signing with your team. Capabilities: Sign in with Apple, Data Protection (Complete),
   In-App Purchase.
3. Bump `CURRENT_PROJECT_VERSION` in `ios/Config/Shared.xcconfig` for every upload (and
   `MARKETING_VERSION` for each release).
4. Select **Any iOS Device (arm64)**, then **Product → Archive**.
5. In the Organizer: **Distribute App → App Store Connect → Upload**. Export compliance is pre-answered
   (`ITSAppUsesNonExemptEncryption = NO`: the app only uses standard HTTPS).

Command-line alternative:

```bash
cd ios
xcodebuild -project RAWFACE.xcodeproj -scheme RAWFACE -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/RAWFACE.xcarchive archive
```

```bash
xcodebuild -exportArchive -archivePath build/RAWFACE.xcarchive \
  -exportOptionsPlist ExportOptions.plist -exportPath build/export
```

where `ExportOptions.plist` contains `method` = `app-store-connect` and your `teamID`.

## 5. TestFlight

1. After processing (usually 10–30 minutes), open **TestFlight** in App Store Connect.
2. **Internal testing:** add team members; builds are available immediately.
3. **External testing:** create a group, fill in *Test Information* (what to test, a contact email,
   a review note explaining Sign in with Apple and that analyses call Claude via your backend), and
   submit the build for Beta App Review.
4. Testers install TestFlight, accept the invite, and test. Subscriptions in TestFlight use the
   Sandbox environment and are free; renewals are accelerated.

## 6. Pre-submission checklist

- [ ] Fresh install → onboarding → Sign in with Apple → age entry → analysis succeeds on the production backend.
- [ ] Under-13 selection blocks the flow; a 13–17 age shows *Teen analysis* and the teen safeguard note.
- [ ] Multi-person photo is rejected with guidance; quota is not consumed.
- [ ] Free daily limit → upgrade prompt; purchase in Sandbox unlocks Detailed analysis and Compare.
- [ ] Restore purchases works on a second device with the same Apple ID.
- [ ] Settings → Delete account removes the account (the app returns to onboarding; Settings → Apple ID →
      Sign in with Apple no longer lists RAWFACE).
- [ ] Terms, Privacy Policy and Contact support open correctly.
- [ ] Airplane mode during analysis shows a clear offline error and allows retry.
