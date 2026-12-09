/* global console, process */
// Build guard: every JS/CSS/font file in dist/assets must be in the service
// worker's offline cache list, and no single file may come close to Workbox's
// size cut-off (files over the cut-off are silently left out of the cache,
// which would break offline mode). Exits 1 with a clear message on failure.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const swPath = join(dist, 'sw.js');
const assetsDir = join(dist, 'assets');
// 1.5 MiB per file (well under Workbox's 3 MiB setting in vite.config.ts).
// The largest file today is the on-demand map chunk, ~1 MB.
const LIMIT = 1.5 * 1024 * 1024;
const EXT = /\.(js|css|woff2)$/;

if (!existsSync(swPath) || !existsSync(assetsDir)) {
  console.error(`precache check failed: ${swPath} or ${assetsDir} not found (run the build first)`);
  process.exit(1);
}

const sw = readFileSync(swPath, 'utf8');
// Workbox writes each entry as {url:"…",revision:…}.
const precached = new Set([...sw.matchAll(/\{url:"([^"]+)",revision:/g)].map((m) => m[1]));
if (precached.size === 0) {
  console.error('precache check failed: no entries found in sw.js (did the sw.js format change?)');
  process.exit(1);
}
if (!precached.has('index.html')) {
  console.error('precache check failed: index.html is not in the offline cache list');
  process.exit(1);
}
const problems = [];

for (const name of readdirSync(assetsDir)) {
  if (!EXT.test(name)) continue;
  const size = statSync(join(assetsDir, name)).size;
  if (!precached.has(`assets/${name}`)) {
    problems.push(`not in the offline cache: assets/${name} (${size} bytes)`);
  }
  if (size > LIMIT) {
    problems.push(`too large (${size} bytes, limit ${LIMIT}): assets/${name}`);
  }
}

if (problems.length > 0) {
  console.error('precache check failed: the offline cache would be incomplete.');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`precache check OK: ${precached.size} files in the offline cache, all assets covered.`);
