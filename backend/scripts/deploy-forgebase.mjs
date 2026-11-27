// Deploys dist-forgebase/** (from `npm run build:forgebase`) to the RAWFACE `api` edge function
// through ForgeBase's MCP endpoint.
//
//   FORGEBASE_MCP_TOKEN=fbmcp_... FORGEBASE_PROJECT=<ref> node scripts/deploy-forgebase.mjs
//
// Create the token in ForgeBase Studio → Settings → AI assistants (write access is enough).
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const token = process.env.FORGEBASE_MCP_TOKEN;
const project = process.env.FORGEBASE_PROJECT;
const endpoint = process.env.FORGEBASE_MCP_URL ?? "https://forgebase.art/mcp";
const fn = process.env.FORGEBASE_FUNCTION ?? "api";
const root = "dist-forgebase";
if (!token || !project) {
  console.error("Set FORGEBASE_MCP_TOKEN and FORGEBASE_PROJECT.");
  process.exit(1);
}

let id = 0;
async function tool(name, args) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
  });
  let text = await response.text();
  if (text.startsWith("event:") || text.startsWith("data:")) {
    text = text.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5)).join("\n");
  }
  const message = JSON.parse(text);
  if (message.error) throw new Error(`${name}: ${message.error.message}`);
  const content = (message.result?.content ?? []).map((item) => item.text ?? "").join("\n");
  if (message.result?.isError) throw new Error(`${name}: ${content}`);
  try {
    return JSON.parse(content);
  } catch {
    return content;
  }
}

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else files.push(path.relative(root, full).split(path.sep).join("/"));
  }
};
walk(root);
if (!files.includes("index.js")) throw new Error("Run `npm run build:forgebase` first.");

const current = await tool("get_edge_function", { project, name: fn });
if (typeof current !== "object" || !Array.isArray(current.files)) {
  throw new Error(`Unexpected get_edge_function response: ${String(current).slice(0, 200)}`);
}
const stale = current.files.map((file) => file.path).filter((file) => !files.includes(file));

for (const file of files.sort((a, b) => (a === "index.js") - (b === "index.js"))) {
  await tool("update_edge_function_files", {
    project,
    name: fn,
    files: [{ path: file, content: readFileSync(path.join(root, file), "utf8") }],
  });
  console.log(`uploaded ${file}`);
}
if (stale.length) {
  await tool("update_edge_function_files", { project, name: fn, files: [], delete: stale });
  console.log(`removed ${stale.join(", ")}`);
}
const deployed = await tool("deploy_edge_function", { project, name: fn });
console.log(`deployed ${fn} version ${deployed.function?.version ?? "?"}`);
