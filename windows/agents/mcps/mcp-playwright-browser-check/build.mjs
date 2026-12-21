// Maintainer script (needs `npm install` once): builds the self-contained server used by .mcp.json.
//   dist/server.mjs            ← src/*.ts + MCP SDK + zod bundled into one file
//   vendor/playwright-core/    ← Playwright (pure JS); browsers: downloaded Chromium, else installed Chrome/Edge
// After building, the MCP runs with plain `node dist/server.mjs` — no npm install on the user's machine.
import { execSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const run = (cmd) => execSync(cmd, { stdio: "inherit" });
rmSync("dist", { recursive: true, force: true });
rmSync("vendor", { recursive: true, force: true });
cpSync("node_modules/playwright-core", "vendor/playwright-core", { recursive: true });
rmSync("vendor/playwright-core/node_modules", { recursive: true, force: true });
run('npx esbuild src/server.ts --bundle --platform=node --format=esm --target=node18 --outfile=dist/server.mjs ' +
  '--external:playwright --external:ffmpeg-static --legal-comments=external ' +
  '"--banner:js=import { createRequire as __cr } from \'node:module\'; const require = __cr(import.meta.url);"');
const out = "dist/server.mjs";
writeFileSync(out, readFileSync(out, "utf8").replaceAll('from "playwright"', 'from "../vendor/playwright-core/index.mjs"'));
console.log("Built dist/server.mjs + vendor/playwright-core");
