// CLI: node dist/import-places.js <places.geojson> <areas.geojson>
import { Pool } from 'pg';
import { formatSummary, importPlaces } from './importPlaces.js';

async function main() {
  const [placesPath, areasPath] = process.argv.slice(2);
  if (!placesPath || !areasPath) {
    console.error('usage: node dist/import-places.js <places.geojson> <areas.geojson>');
    process.exit(2);
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(2);
  }
  const pool = new Pool({ connectionString: url });
  try {
    const summary = await importPlaces(pool, placesPath, areasPath, (m) => console.log(m));
    console.log(formatSummary(summary));
  } finally {
    await pool.end();
  }
}

void main().catch((err) => {
  console.error('import failed:', err instanceof Error ? err.message : err);
  console.error('Part of the data may already be stored. This is harmless: fix the problem and run the same command again.');
  process.exit(1);
});
