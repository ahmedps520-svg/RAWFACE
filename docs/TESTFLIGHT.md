# TestFlight deployment

This walks through shipping RAWFACE to TestFlight: Apple Developer setup, the production backend,
App Store Connect (including the PRO subscription), and building the app. **A Mac is not required:**
everything except the build happens in a web browser, and the build runs on GitHub Actions
(step 4, option A). You test the app on your iPhone with Apple's TestFlight app.

## 1. Apple Developer account

You need a paid Apple Developer Program membership. You can enrol at developer.apple.com or in the
Apple Developer app on an iPhone.

1. **Identifier:** Certificates, Identifiers & Profiles → Identifiers → **+** → App IDs → App.
   Bundle ID: the value you will use for `RAWFACE_BUNDLE_ID` (for example `com.yourcompany.rawface`).
   Enable **Sign in with Apple** (as a primary App ID) and **In-App Purchase**.
2. **Sign in with Apple key** (lets the backend revoke Apple credentials on account deletion, which
   App Review requires): Keys → **+** → enable *Sign in with Apple* → configure it for your App ID →
   download the `.p8` file (only downloadable once). Note the **Key ID** and your **Team ID**.
3. Find your **Team ID** under Membership details.

## 2. Production backend (ForgeBase)

The API already runs as the `api` edge function in the **RAWFACE** project on ForgeBase:
`https://api.forgebase.art/p/yrdbbgdmdzgjcmcctmdi/functions/v1/api`. Release builds of the app point there (`ios/Config/Release.xcconfig`).

1. In ForgeBase Studio → RAWFACE → **API & Keys → Env & secrets**, add:

   | Variable | Value | Secret |
   |---|---|---|
   | `ANTHROPIC_API_KEY` | your Anthropic API key | yes |
   | `APPLE_BUNDLE_ID` | the bundle ID from step 1 | no |
   | `APPLE_APP_APPLE_ID` | the numeric Apple ID from App Store Connect (step 3.1); needed for Production purchases | no |
   | `APPLE_TEAM_ID`, `APPLE_SIWA_KEY_ID` | from step 1.2 (lets account deletion revoke Sign in with Apple) | no |
   | `APPLE_SIWA_PRIVATE_KEY` | the `.p8` contents from step 1.2 (`\n` for newlines) | yes |
   | `SUPPORT_EMAIL` | your support address (optional) | no |

   Everything else is already set: `NODE_ENV`, `DATABASE_URL` (the project's private `rawface` SQLite
   database, not exposed through ForgeBase's REST API), the generated `JWT_SECRET` and
   `DATA_ENCRYPTION_KEY`, `PUBLIC_BASE_URL`, `TRUST_PROXY`, `APPSTORE_ALLOWED_ENVIRONMENTS`, and the
   `ANALYSIS_DEADLINE_MS` / `ANTHROPIC_TIMEOUT_MS` limits that keep analyses inside ForgeBase's 2-minute
   request cap. Never delete `JWT_SECRET` or `DATA_ENCRYPTION_KEY`: that signs everyone out and makes
   stored Apple tokens unreadable.
2. Restart the function so it reads the new values: Edge Functions → `api` → Deploy (or from the repo,
   `npm run deploy:forgebase`).
3. Check `https://api.forgebase.art/p/yrdbbgdmdzgjcmcctmdi/functions/v1/api/health/ready`: `ai` and `signInWithApple` should say `configured`; `billing` says
   `configured` once `APPLE_BUNDLE_ID` is set. `https://api.forgebase.art/p/yrdbbgdmdzgjcmcctmdi/functions/v1/api/legal/privacy` is your Privacy Policy URL.

**Redeploying after code changes** (from any computer with Node.js 22, including Windows):

```bash
cd backend
npm ci
FORGEBASE_MCP_TOKEN=fbmcp_... FORGEBASE_PROJECT=yrdbbgdmdzgjcmcctmdi npm run deploy:forgebase
```

The token comes from ForgeBase Studio → Settings → AI assistants (write access). The build splits the
API into files under ForgeBase's 1 MB-per-file limit and fails if one is too large.

**Self-hosting instead:** `backend/Dockerfile` runs the same API with PostgreSQL on any container host
(see `backend/.env.example`; `DATABASE_SSL=require`, `TRUST_PROXY=true`, `AUTH_DEV_LOGIN=false`).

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
   URL `https://api.forgebase.art/p/yrdbbgdmdzgjcmcctmdi/functions/v1/api/v1/appstore/notifications` for both Production and Sandbox.
4. **App Privacy:** declare *Photos or Videos* (App Functionality, not linked, not used for tracking),
   *User ID* and *Purchase History* (App Functionality, linked), and *Product Interaction* (usage
   records). These match `ios/RAWFACE/Resources/PrivacyInfo.xcprivacy`.
5. **Privacy Policy URL:** `https://api.forgebase.art/p/yrdbbgdmdzgjcmcctmdi/functions/v1/api/legal/privacy`.
6. **Age rating:** answer the questionnaire honestly; RAWFACE has no user-generated content shared
   with others. The app itself requires users to be 13 or older.

## 4. Build and upload

### Option A: no Mac (GitHub Actions) — recommended if you don't own a Mac

GitHub's macOS machines run Xcode for you. Apple signs the build in the cloud using an
App Store Connect API key, so you never need a certificate on your own computer.

1. **Create an App Store Connect API key** (browser): App Store Connect → Users and Access →
   Integrations → App Store Connect API → Team Keys → **+**. Name it `GitHub`, access **Admin**
   (cloud signing needs it). Download the `.p8` file (only downloadable once) and note the
   **Key ID** and the **Issuer ID** shown above the list.
2. **Add GitHub secrets** (repository → Settings → Secrets and variables → Actions → *Secrets*):
   - `ASC_KEY_ID`: the Key ID
   - `ASC_ISSUER_ID`: the Issuer ID
   - `ASC_KEY_P8`: open the `.p8` file in a text editor (Notepad works) and paste its entire contents
3. **Add GitHub variables** (same page → *Variables*):
   - `APPLE_TEAM_ID`: your 10-character Team ID (developer.apple.com → Account → Membership)
   - `APPLE_BUNDLE_ID` (optional): only if you change the bundle ID from `com.ahmed.rawface`
   - `RAWFACE_API_BASE_URL` (optional): only if the backend moves away from ForgeBase
   - `RAWFACE_SUPPORT_EMAIL` (optional): your support email
4. **Run it:** repository → Actions → **TestFlight** → *Run workflow*. It takes about 10–15 minutes.
   Each run uploads a new build number automatically.
5. If it fails, open the run: the *Check configuration* step names any missing setting, and failed
   runs attach `archive.log` / `export.log`.

The other workflows keep working without a Mac too: **iOS** compiles the app and runs its tests on
a simulator on every push, and **Backend** runs the server tests.

### Option B: with a Mac and Xcode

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
4. Select **Any iOS Device (arm64)**, then **Product → Archive**, and in the Organizer choose
   **Distribute App → App Store Connect → Upload**. Export compliance is pre-answered
   (`ITSAppUsesNonExemptEncryption = NO`: the app only uses standard HTTPS).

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
