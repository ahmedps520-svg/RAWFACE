# RAWFACE

**Brutally honest AI facial presentation analysis. Native iOS app + secure backend.**

Users take or upload a photo of their face and get a direct, specific and structured
analysis of how they present in photos: lighting, clarity, composition, grooming,
hairstyle and expression, with an actionable improvement plan. Analyses are generated
by Claude (Anthropic's vision model) through a backend, so **the Anthropic API key
never ships in the app**.

```
┌────────────────────┐   HTTPS (JWT)    ┌──────────────────────────┐   HTTPS   ┌────────────────┐
│  iOS app (SwiftUI) │ ───────────────▶ │  RAWFACE API (Fastify)   │ ────────▶ │  Claude API    │
│  Swift 6, iOS 18   │ ◀─────────────── │  ForgeBase fn + SQLite   │ ◀──────── │  Opus 5.5      │
└────────────────────┘  structured JSON └──────────────────────────┘           └────────────────┘
   on-device history,                      age policy, content filter,
   photos (opt-in),                        quotas, usage tracking,
   StoreKit 2                              StoreKit JWS verification
```

| Path | What it is |
|---|---|
| `ios/` | Xcode project: SwiftUI app (`RAWFACE`) and Swift Testing unit tests (`RAWFACETests`) |
| `backend/` | TypeScript API: auth, Claude integration, prompt template, policies, billing, database |
| `backend/src/analysis/prompt.ts` | The facial presentation analysis prompt template |
| `backend/src/analysis/schema.ts` | Structured output schema Claude must follow |
| `backend/src/analysis/policy.ts` | Server-side content policy (independent of the prompt) |
| `backend/src/db/` | Database layer: PostgreSQL and SQLite adapters, schema (`migrations.ts`), repositories |
| `backend/src/forgebase/` | ForgeBase edge-function entry point (the production deployment) |
| `docker-compose.yml` | Local Postgres + API |
| `docs/TESTFLIGHT.md` | Step-by-step TestFlight deployment |
| `.github/workflows/` | CI: backend tests on Postgres; iOS build + tests on a simulator; one-click TestFlight upload |

---

## Features

**User journey:** onboarding (3 screens + disclaimer) → Sign in with Apple → *"First, how old
are you?"* (wheel picker + confirmation) → home → take/upload photo → on-device quality checks →
explicit consent → Claude analysis → results dashboard → history / comparison.

- **Results dashboard:** animated presentation index, Swift Charts score breakdown, per-dimension
  rationale, overall assessment (labelled *AI opinion*), strengths, prioritised improvements (red for
  high impact), visual observations, hairstyle suggestions with what to ask a barber, grooming,
  skincare basics, photography tips, and a today / this week / this month action plan.
- **Scores only where measurable:** lighting, image clarity, composition and grooming presentation
  (0–100, with rubric anchors in the prompt). The index is their arithmetic mean, computed on the
  server, and explicitly *not* an attractiveness rating.
- **Age-aware analysis:** the declared age is sent with every request. The server validates it and
  applies restrictions itself (details below). Results show only an age-group label (*Teen analysis*,
  *Young adult analysis*, *Adult analysis*); the exact age never leaves the device except in the
  analysis request and is never stored server-side.
- **On-device photo checks (Vision):** exactly one face, face size, head angle, brightness on the
  face, capture quality; reminders for sunglasses, filters and expression. Claude re-checks the image
  and the server rejects photos without exactly one clearly visible person, without charging quota.
- **History:** stored only on the device with iOS Data Protection (`NSFileProtectionComplete`).
  Delete one analysis, delete all photos, or delete everything. PRO users can compare metrics across
  sessions; the UI states that score changes reflect photos, not changes to the face.
- **RAWFACE PRO (StoreKit 2):** Apple's `SubscriptionStoreView` (no custom payment UI), purchases
  tied to the account via `appAccountToken`, every transaction re-verified on the server against
  Apple's certificate chain, plus App Store Server Notifications V2 for renewals and refunds.
  PRO unlocks detailed analysis (higher effort, more items), extended grooming, more hairstyle
  options, detailed photography guidance, session comparison and a higher daily limit.
- **Settings:** account, age (edit), subscription (upgrade, manage, restore), privacy & data
  (delete photos / analyses), Terms, Privacy Policy, contact support, delete account.

## Safety and age policy

Enforced on the server for every request, **independently of the prompt**:

| Rule | Where |
|---|---|
| Age must be an integer 13–120; under 13 is refused (`403 age_not_supported`) | `analysis/age.ts` |
| Under 18 → separate system prompt **and** a separate output schema that cannot express observations about facial structure (symmetry, proportions) | `prompt.ts`, `schema.ts` |
| Claude flags an apparent minor despite an adult age → minor safeguards applied anyway | `policy.ts` |
| Output content filter: cosmetic/medical procedures and prescription treatments, pseudoscientific face-reshaping, attractiveness ratings/rankings, insults, sexualised language, structural judgments, sensitive inferences (ethnicity, health, personality…). Minors additionally: looks-based compliments, weight/diet, teeth whitening, negative framing of developing features | `policy.ts` |
| Violating list items are removed; violations in required text trigger one corrective regeneration, then the analysis is blocked (no quota charged) | `service.ts` |
| Depth limits and score clamping are applied after generation | `policy.ts` |
| Consent flag is required in the request body | `routes/analyses.ts` |

The prompt itself forbids inferring personality, intelligence, ethnicity, health or other sensitive
characteristics, rating attractiveness, applying narrow or ethnicity-based beauty standards,
humiliating language, and using age to infer anything beyond tailoring recommendations.

## Privacy

- Photos are compressed and re-encoded on the device, which strips EXIF/GPS metadata, and are sent
  over TLS. The server validates them **in memory** and forwards them to Claude; they are never written
  to disk, logs or the database. Anthropic does not train on API data.
- Photos are discarded after analysis unless the user turns on *Save photo with this analysis*
  (off by default). Saved photos are encrypted at rest on the device and excluded from backups.
- The server stores only: Apple's anonymous user identifier, an AES-256-GCM-encrypted Apple refresh
  token (for revocation), hashed refresh tokens, subscription records and usage records (time, status,
  age group, depth, tokens). No names, emails, photos, analysis text or exact ages.
- Account deletion revokes the Sign in with Apple credential and cascades through every server table,
  then wipes the device.
- Privacy Policy and Terms are served by the backend at `/legal/privacy` and `/legal/terms` (review
  them with counsel before launch).

---

## Local setup

### Requirements

- **No Mac?** The backend runs on Windows, Linux or macOS, and the iOS app is built, tested and
  uploaded to TestFlight by GitHub Actions. Follow [docs/TESTFLIGHT.md](docs/TESTFLIGHT.md) (option A)
  and test on your iPhone. Section 2 below is only for people with a Mac.
- For local iOS development: macOS with **Xcode 16 or newer** (iOS 18 SDK, Swift 6)
- Node.js **22+**
- PostgreSQL **14+** (or Docker)
- An Anthropic API key (console.anthropic.com → API Keys)

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env
```

Fill in `.env` (see comments in the file). Minimum for local development:

```bash
DATABASE_URL=postgres://rawface:rawface@localhost:5432/rawface
ANTHROPIC_API_KEY=sk-ant-...
JWT_SECRET=$(openssl rand -hex 32)          # paste the output
DATA_ENCRYPTION_KEY=$(openssl rand -base64 32)
APPLE_BUNDLE_ID=com.yourcompany.rawface      # must match the iOS bundle id
AUTH_DEV_LOGIN=true                          # lets the simulator sign in without Apple (dev only)
```

Start Postgres (either works):

```bash
docker compose up -d db
```

```bash
createdb rawface   # if you run Postgres yourself
```

Run the API (migrations run automatically on start):

```bash
npm run dev
```

Check it: `curl localhost:8080/health/ready` → `{"status":"ready",...}`.

For StoreKit verification, download Apple's root certificates once:

```bash
./scripts/fetch-apple-root-cas.sh
```

### 2. iOS app (Mac only; otherwise use the GitHub Actions workflows)

1. Copy `ios/Config/Local.xcconfig.example` to `ios/Config/Local.xcconfig` and set
   `RAWFACE_BUNDLE_ID` and `RAWFACE_DEVELOPMENT_TEAM` (your 10-character Team ID).
2. Open `ios/RAWFACE.xcodeproj`. The project uses Xcode 16 synchronized folders, so new files added
   under `ios/RAWFACE/` are picked up automatically.
3. In **Signing & Capabilities**, confirm *Sign in with Apple* and *Data Protection* are present
   (they come from `ios/Config/RAWFACE.entitlements`). Add **In-App Purchase** if your Xcode version
   lists it separately.
4. Run the `RAWFACE` scheme on a simulator. Debug builds talk to `http://localhost:8080`
   (`ios/Config/Debug.xcconfig`). On a physical device, set the Mac's LAN address there.
5. The scheme uses `ios/Config/Products.storekit`, so PRO purchases work locally without App Store
   Connect. Because local StoreKit transactions are signed by Xcode, add `Xcode` to
   `APPSTORE_ALLOWED_ENVIRONMENTS` in your **local** `.env` to verify them (never in production).
6. Sign in with Apple works on a simulator signed into an Apple ID. Otherwise, in Debug builds, use
   **Developer sign-in (local backend)** on the sign-in screen (requires `AUTH_DEV_LOGIN=true`).

### 3. Tests

```bash
cd backend && npm run test:all    # every test on PostgreSQL, then again on SQLite (the ForgeBase setup)
```

`TEST_DATABASE_URL` defaults to `postgres://postgres@127.0.0.1:55432/rawface_test`; point it at any
empty database. `npm run test:sqlite` needs no database server. In Xcode, press ⌘U to run the iOS unit tests (contract decoding against fixtures
generated from the backend, history storage and deletion, and photo metadata stripping).

### 4. Real end-to-end analysis from the command line

Runs the full HTTP stack (real Postgres, real Claude) exactly as the app calls it:

```bash
cd backend
npm run smoke -- ~/Desktop/selfie.jpg --age 29
npm run smoke -- ~/Desktop/selfie.jpg --age 16 --depth detailed
```

Regenerate the iOS contract fixtures after changing the API response shape:

```bash
npx tsx scripts/export-contract-fixtures.ts
```

---

## API

All endpoints return JSON; errors use `{ "error": { "code", "message", "details"? } }`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/health`, `/health/ready` | – | Liveness / readiness (DB) |
| GET | `/v1/config` | – | Minimum age, product IDs, limits, legal URLs |
| POST | `/v1/auth/apple` | – | Exchange a Sign in with Apple identity token (+ raw nonce) for tokens |
| POST | `/v1/auth/refresh` | – | Rotate refresh token (reuse revokes the token family) |
| POST | `/v1/auth/logout` | – | Revoke the session |
| GET | `/v1/me` | Bearer | Entitlement, today's quota, 30-day usage |
| DELETE | `/v1/me` | Bearer | Delete account (revokes Apple credential) |
| POST | `/v1/analyses` | Bearer | `{ image: { data, mediaType }, age, consent: { processing: true }, depth }` |
| GET | `/v1/analyses/quota` | Bearer | Rolling 24-hour quota |
| POST | `/v1/subscriptions/sync` | Bearer | Verify StoreKit 2 JWS transactions |
| POST | `/v1/appstore/notifications` | Apple | App Store Server Notifications V2 |
| GET | `/legal/privacy`, `/legal/terms` | – | Legal pages |

Error codes the app handles specifically include `age_not_supported`, `consent_required`,
`image_rejected` (with Claude's issues and retake guidance), `daily_limit_reached`, `pro_required`,
`analysis_in_progress`, `analysis_declined`, `analysis_timeout` and `ai_busy`.

### Claude integration

- Model `claude-opus-5-5` (configurable via `ANTHROPIC_MODEL`) with vision, adaptive thinking,
  effort `medium` (standard) or `high` (detailed), and **structured outputs** (`output_config.format`
  generated from the Zod schema) so every response follows one schema.
- The system prompt depends only on age band and depth, so it is cached across users
  (`cache_control`); the declared age goes in the user turn.
- Server-side refusal fallbacks (`fallbacks: "default"`, toggle with `ANTHROPIC_ENABLE_FALLBACKS`).
  `stop_reason` is checked before reading content; refusals, truncation and invalid output map to
  clear errors.
- 150 s timeout, one SDK retry for transient errors, image validation (JPEG/PNG magic bytes,
  dimensions, ≤ 5 MB), and per-request usage accounting (input/output/cache tokens, latency,
  attempts) in `analysis_requests`.
- Rate limiting: per-IP limits on every route (stricter on auth and analysis) plus per-account rolling
  24-hour quotas (free 3, PRO 20 by default) and one in-flight analysis per account, enforced in a
  row-locked transaction.

## Deployment

- **Backend on ForgeBase (live):** the API runs as the `api` edge function in the RAWFACE project:
  `https://api.forgebase.art/p/yrdbbgdmdzgjcmcctmdi/functions/v1/api`. It is the same Fastify app, bundled by `npm run build:forgebase` into files under
  ForgeBase's 1 MB limit and deployed with `npm run deploy:forgebase`. Data lives in the project's
  private `rawface` SQLite database (not exposed through ForgeBase's REST API; row-level security on).
  Analyses are kept inside ForgeBase's 2-minute request cap by `ANALYSIS_DEADLINE_MS`. Setup and
  variables: [docs/TESTFLIGHT.md](docs/TESTFLIGHT.md), section 2.
- **Self-hosted alternative:** `backend/Dockerfile` with PostgreSQL on any container host (Fly.io, Railway,
  AWS, GCP). Set the variables from `.env.example` (`NODE_ENV=production`, `DATABASE_SSL=require`,
  `TRUST_PROXY=true`, `AUTH_DEV_LOGIN=false`) and expose HTTPS.
- **iOS / TestFlight:** see [docs/TESTFLIGHT.md](docs/TESTFLIGHT.md).
