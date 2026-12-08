import dotenv from 'dotenv';
import { randomUUID } from 'crypto';
import { hash } from '@node-rs/argon2';
import { Pool } from 'pg';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { closeAllSseStreams } from './sync.js';

dotenv.config();

const config = loadConfig();
const pool = new Pool({ connectionString: config.DATABASE_URL });
const app = await buildApp({ config, pool });

async function bootstrapAdmin() {
  const { rows } = await pool.query('SELECT COUNT(*) AS c FROM users');
  if (Number(rows[0].c) > 0) {
    return;
  }
  const id = randomUUID();
  const passwordHash = await hash(config.ADMIN_PASSWORD);
  await pool.query(
    'INSERT INTO users (id, username, role, must_change_password, password_hash) VALUES ($1, $2, $3, $4, $5)',
    [id, config.ADMIN_USERNAME, 'admin', true, passwordHash],
  );
  console.log(`admin user bootstrapped: ${config.ADMIN_USERNAME} (must-change-password)`);
}

const start = async () => {
  try {
    await bootstrapAdmin();
    await app.listen({ port: config.PORT, host: config.HOST });
    console.log(`stabsstod api listening on http://${config.HOST}:${config.PORT}`);
  } catch (err) {
    console.error('failed to start api', err);
    await pool.end().catch(() => undefined);
    process.exit(1);
  }
};

void start();

// Graceful stop (docker stop sends SIGTERM): close the listener and SSE
// streams, then the database pool, and exit 0. A second signal or a hang of
// more than 8 s forces exit so the container never waits for SIGKILL.
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) {
    console.error(`received ${signal} again, forcing exit`);
    process.exit(1);
  }
  stopping = true;
  console.log(`received ${signal}, shutting down`);
  const force = setTimeout(() => {
    console.error('shutdown timed out, forcing exit');
    process.exit(1);
  }, 8000);
  force.unref();
  try {
    closeAllSseStreams();
    await app.close();
    await pool.end();
    console.log('shutdown complete');
    process.exit(0);
  } catch (err) {
    console.error('error during shutdown', err);
    process.exit(1);
  }
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
