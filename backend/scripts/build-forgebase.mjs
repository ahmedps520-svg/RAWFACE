// Bundles the RAWFACE API for a ForgeBase edge function:
//   node scripts/build-forgebase.mjs   →   dist-forgebase/index.js → app.js (+ chunks/*.js)
//
// ForgeBase stores each function file up to 1 MB, so the bundle is split by package: each
// src/forgebase/vendor/*.ts anchor pulls one large dependency into its own chunk.
import { build } from "esbuild";
import { readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const outdir = "dist-forgebase";
const MAX_FILE_BYTES = 1_000_000;
rmSync(outdir, { recursive: true, force: true });

const vendorDir = "src/forgebase/vendor";
const entryPoints = { app: "src/forgebase/handler.ts" };
for (const file of readdirSync(vendorDir)) entryPoints[`vendor/${path.basename(file, ".ts")}`] = path.join(vendorDir, file);

await build({
  entryPoints,
  outdir,
  bundle: true,
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  platform: "node",
  target: "node22",
  format: "esm",
  minify: true,
  legalComments: "none",
  // CommonJS dependencies call require(); give every ES module file one.
  banner: {
    js: "import { createRequire as __rawfaceCreateRequire } from 'node:module'; const require = __rawfaceCreateRequire(import.meta.url);",
  },
  // Development-only logger transport, resolved by name at runtime and never used on ForgeBase.
  external: ["pino-pretty"],
  logLevel: "warning",
});

// ForgeBase's entry file stays a one-line stub so its function details stay small.
writeFileSync(
  path.join(outdir, "index.js"),
  "// RAWFACE API on ForgeBase. Built by `npm run build:forgebase` from backend/src; redeploy from the repo.\nexport { default } from './app.js';\n",
);

let total = 0;
let tooLarge = false;
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) walk(file);
    else {
      const size = statSync(file).size;
      total += size;
      if (size > MAX_FILE_BYTES) tooLarge = true;
      console.log(`${String(Math.round(size / 1024)).padStart(5)} KB  ${path.relative(outdir, file)}${size > MAX_FILE_BYTES ? "  <-- over 1 MB" : ""}`);
    }
  }
};
walk(outdir);
console.log(`total ${Math.round(total / 1024)} KB`);
if (tooLarge) {
  console.error("A file is over ForgeBase's 1 MB limit; add a vendor anchor for the largest package.");
  process.exit(1);
}
