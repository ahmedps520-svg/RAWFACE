// Creates the RAWFACE PRO auto-renewable subscriptions in App Store Connect through the
// App Store Connect API. Idempotent: anything that already exists is left as it is.
//
//   ASC_KEY_ID=... ASC_ISSUER_ID=... ASC_KEY_P8="$(cat AuthKey_XXXX.p8)" node ios/AppStore/setup-subscriptions.mjs
//
// Run from GitHub: Actions → "App Store subscriptions" → Run workflow (uses the TestFlight secrets).
import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const BUNDLE_ID = process.env.BUNDLE_ID || "com.ahmed.rawface";
const GROUP_NAME = "RAWFACE PRO";
const SCREENSHOT = new URL("./review-paywall.png", import.meta.url);
const REVIEW_NOTE =
  "RAWFACE PRO unlocks detailed analyses, extended grooming and photography guidance, more hairstyle options, " +
  "session comparison and a higher daily limit. Open Settings > Upgrade to RAWFACE PRO (or tap Upgrade on the home screen).";
const PLANS = [
  {
    productId: "rawface.pro.monthly",
    referenceName: "RAWFACE PRO Monthly",
    period: "ONE_MONTH",
    usdPrice: "7.99",
    displayName: "RAWFACE PRO Monthly",
    description: "Detailed analysis and extended guidance",
  },
  {
    productId: "rawface.pro.yearly",
    referenceName: "RAWFACE PRO Yearly",
    period: "ONE_YEAR",
    usdPrice: "49.99",
    displayName: "RAWFACE PRO Yearly",
    description: "Detailed analysis and extended guidance",
  },
];

// ---------------------------------------------------------------------------------------------
// Authentication

function cleanPem(raw) {
  let text = raw.replace(/\r/g, "").trim().replace(/^["']|["']$/g, "");
  if (!text.includes("BEGIN")) {
    try {
      const decoded = Buffer.from(text.replace(/\s+/g, ""), "base64").toString("utf8");
      if (decoded.includes("BEGIN")) text = decoded.replace(/\r/g, "").trim();
    } catch {
      /* not base64 */
    }
  }
  const match = text.match(/-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/);
  const label = match ? match[1] : "PRIVATE KEY";
  const body = (match ? match[2] : text).replace(/[^A-Za-z0-9+/=]/g, "");
  return `-----BEGIN ${label}-----\n${body.match(/.{1,64}/g).join("\n")}\n-----END ${label}-----\n`;
}

const keyId = (process.env.ASC_KEY_ID ?? "").trim();
const issuerId = (process.env.ASC_ISSUER_ID ?? "").trim().toLowerCase();
if (!keyId || !issuerId || !process.env.ASC_KEY_P8) {
  console.error("ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_P8 are required.");
  process.exit(1);
}
const privateKey = createPrivateKey(cleanPem(process.env.ASC_KEY_P8));

let cachedToken = { value: "", expires: 0 };
function token() {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken.expires - 60 > now) return cachedToken.value;
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "ES256", kid: keyId, typ: "JWT" })}.${encode({
    iss: issuerId,
    iat: now,
    exp: now + 1100,
    aud: "appstoreconnect-v1",
  })}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key: privateKey, dsaEncoding: "ieee-p1363" });
  cachedToken = { value: `${unsigned}.${signature.toString("base64url")}`, expires: now + 1100 };
  return cachedToken.value;
}

// ---------------------------------------------------------------------------------------------
// API helpers

async function api(method, path, body) {
  const url = path.startsWith("https://") ? path : `https://api.appstoreconnect.apple.com${path}`;
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 429 && attempt < 5) {
      await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
      continue;
    }
    const text = await response.text();
    const json = text ? JSON.parse(text) : {};
    if (!response.ok) {
      const detail = (json.errors ?? []).map((e) => `${e.title}: ${e.detail}`).join(" | ") || text.slice(0, 300);
      const error = new Error(`${method} ${path} → ${response.status} ${detail}`);
      error.status = response.status;
      throw error;
    }
    return json;
  }
}

async function all(path) {
  const items = [];
  let next = path;
  while (next) {
    const page = await api("GET", next);
    items.push(...(Array.isArray(page.data) ? page.data : page.data ? [page.data] : []));
    next = page.links?.next ?? null;
  }
  return items;
}

async function optional(path) {
  try {
    return (await api("GET", path)).data ?? null;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

const ref = (type, id) => ({ data: { type, id } });

// ---------------------------------------------------------------------------------------------
// Setup

const apps = await all(`/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}`);
const app = apps.find((item) => item.attributes.bundleId === BUNDLE_ID);
if (!app) {
  console.error(`No App Store Connect app with bundle ID ${BUNDLE_ID}. Create it under Apps → New App first.`);
  process.exit(1);
}
console.log(`App: ${app.attributes.name} (${BUNDLE_ID}), Apple ID ${app.id}`);

const groups = await all(`/v1/apps/${app.id}/subscriptionGroups?limit=50`);
let group = groups.find((item) => item.attributes.referenceName === GROUP_NAME);
if (!group) {
  group = (
    await api("POST", "/v1/subscriptionGroups", {
      data: { type: "subscriptionGroups", attributes: { referenceName: GROUP_NAME }, relationships: { app: ref("apps", app.id) } },
    })
  ).data;
  console.log(`Created subscription group "${GROUP_NAME}"`);
} else {
  console.log(`Subscription group "${GROUP_NAME}" exists`);
}

const groupLocalizations = await all(`/v1/subscriptionGroups/${group.id}/subscriptionGroupLocalizations`);
if (!groupLocalizations.some((item) => item.attributes.locale === "en-US")) {
  await api("POST", "/v1/subscriptionGroupLocalizations", {
    data: {
      type: "subscriptionGroupLocalizations",
      attributes: { locale: "en-US", name: GROUP_NAME, customAppName: "RAWFACE" },
      relationships: { subscriptionGroup: ref("subscriptionGroups", group.id) },
    },
  });
  console.log("  added group localization (en-US)");
}

const territories = await all("/v1/territories?limit=200");
const existingSubscriptions = await all(`/v1/subscriptionGroups/${group.id}/subscriptions?limit=50`);
const screenshot = readFileSync(SCREENSHOT);

for (const plan of PLANS) {
  console.log(`\n${plan.productId}`);
  let subscription = existingSubscriptions.find((item) => item.attributes.productId === plan.productId);
  if (!subscription) {
    subscription = (
      await api("POST", "/v1/subscriptions", {
        data: {
          type: "subscriptions",
          attributes: {
            name: plan.referenceName,
            productId: plan.productId,
            subscriptionPeriod: plan.period,
            familySharable: false,
            reviewNote: REVIEW_NOTE,
            groupLevel: 1,
          },
          relationships: { group: ref("subscriptionGroups", group.id) },
        },
      })
    ).data;
    console.log("  created subscription");
  } else {
    console.log("  subscription exists");
  }

  const localizations = await all(`/v1/subscriptions/${subscription.id}/subscriptionLocalizations`);
  if (!localizations.some((item) => item.attributes.locale === "en-US")) {
    await api("POST", "/v1/subscriptionLocalizations", {
      data: {
        type: "subscriptionLocalizations",
        attributes: { locale: "en-US", name: plan.displayName, description: plan.description },
        relationships: { subscription: ref("subscriptions", subscription.id) },
      },
    });
    console.log("  added localization (en-US)");
  }

  if (!(await optional(`/v1/subscriptions/${subscription.id}/subscriptionAvailability`))) {
    await api("POST", "/v1/subscriptionAvailabilities", {
      data: {
        type: "subscriptionAvailabilities",
        attributes: { availableInNewTerritories: true },
        relationships: {
          subscription: ref("subscriptions", subscription.id),
          availableTerritories: { data: territories.map((t) => ({ type: "territories", id: t.id })) },
        },
      },
    });
    console.log(`  made available in ${territories.length} territories`);
  }

  const prices = await api("GET", `/v1/subscriptions/${subscription.id}/prices?limit=1`);
  if ((prices.data ?? []).length === 0) {
    const usaPoints = await all(`/v1/subscriptions/${subscription.id}/pricePoints?filter[territory]=USA&limit=200`);
    const target = Number(plan.usdPrice);
    const point =
      usaPoints.find((p) => Number(p.attributes.customerPrice) === target) ??
      usaPoints
        .filter((p) => Number(p.attributes.customerPrice) >= target)
        .sort((a, b) => Number(a.attributes.customerPrice) - Number(b.attributes.customerPrice))[0];
    if (!point) throw new Error(`No USA price point near $${plan.usdPrice}`);
    const equalized = await all(`/v1/subscriptionPricePoints/${point.id}/equalizations?limit=200&include=territory`);
    const pricePoints = [{ id: point.id, territory: "USA" }, ...equalized.map((p) => ({ id: p.id, territory: p.relationships?.territory?.data?.id }))];
    let created = 0;
    for (const pricePoint of pricePoints) {
      await api("POST", "/v1/subscriptionPrices", {
        data: {
          type: "subscriptionPrices",
          attributes: { startDate: null, preserveCurrentPrice: false },
          relationships: {
            subscription: ref("subscriptions", subscription.id),
            subscriptionPricePoint: ref("subscriptionPricePoints", pricePoint.id),
            ...(pricePoint.territory ? { territory: ref("territories", pricePoint.territory) } : {}),
          },
        },
      });
      created += 1;
    }
    console.log(`  set price $${point.attributes.customerPrice} (USA) and equivalents in ${created} territories`);
  } else {
    console.log("  prices already set");
  }

  if (!(await optional(`/v1/subscriptions/${subscription.id}/appStoreReviewScreenshot`))) {
    const reservation = (
      await api("POST", "/v1/subscriptionAppStoreReviewScreenshots", {
        data: {
          type: "subscriptionAppStoreReviewScreenshots",
          attributes: { fileName: "review-paywall.png", fileSize: screenshot.length },
          relationships: { subscription: ref("subscriptions", subscription.id) },
        },
      })
    ).data;
    for (const operation of reservation.attributes.uploadOperations ?? []) {
      const headers = Object.fromEntries((operation.requestHeaders ?? []).map((h) => [h.name, h.value]));
      const chunk = screenshot.subarray(operation.offset, operation.offset + operation.length);
      const upload = await fetch(operation.url, { method: operation.method, headers, body: chunk });
      if (!upload.ok) throw new Error(`Screenshot upload failed: ${upload.status}`);
    }
    await api("PATCH", `/v1/subscriptionAppStoreReviewScreenshots/${reservation.id}`, {
      data: {
        type: "subscriptionAppStoreReviewScreenshots",
        id: reservation.id,
        attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(screenshot).digest("hex") },
      },
    });
    console.log("  uploaded review screenshot");
  }

  const current = await api("GET", `/v1/subscriptions/${subscription.id}`);
  console.log(`  status: ${current.data.attributes.state}`);
}

console.log(`\nDone. App Apple ID: ${app.id}`);
console.log(
  "If a status is MISSING_METADATA, open the subscription in App Store Connect to see what Apple still wants. " +
    "Purchases (including TestFlight) also need the Paid Apps Agreement: App Store Connect → Business.",
);
