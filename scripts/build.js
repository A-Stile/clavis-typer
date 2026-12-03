import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Netlify publishes `dist/`, so the backend source, database directory and
// tooling never ship as static assets. Local `npm start` still serves the
// repository root directly.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist");
const entries = ["index.html", "css", "js", "_headers"];

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

for (const entry of entries) {
  await cp(path.join(root, entry), path.join(out, entry), { recursive: true });
}

console.log(`built ${path.relative(process.cwd(), out) || out}`);
