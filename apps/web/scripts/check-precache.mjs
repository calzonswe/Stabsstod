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
// Target is 1.5 MiB (well under Workbox's 3 MiB setting in vite.config.ts).
// Temporarily 2.5 MiB: the single app file is still ~2 MiB until Task BW3
// splits it. BW3 must lower this back to 1.5 MiB.
const LIMIT = 2.5 * 1024 * 1024;
const EXT = /\.(js|css|woff2)$/;

if (!existsSync(swPath) || !existsSync(assetsDir)) {
  console.error(`precache check failed: ${swPath} or ${assetsDir} not found (run the build first)`);
  process.exit(1);
}

const sw = readFileSync(swPath, 'utf8');
const precached = new Set([...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]));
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
