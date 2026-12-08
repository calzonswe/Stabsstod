import { existsSync } from 'node:fs';
import { STATUS_CODES } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import type { FastifyError, FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { Pool } from 'pg';
import { loadConfig, type Env } from './config.js';
import { registerAuth } from './auth.js';
import { registerAdmin } from './admin.js';
import { registerIncidents } from './incidents.js';
import { registerSync } from './sync.js';
import { registerAttachments, type AttachmentOptions } from './attachments.js';
import { registerExport } from './export.js';
import { registerGeo } from './geo.js';

const __dirname = dirname(fileURLToPath(import.meta.url)); // /app/apps/api/src
const WEB_DIST = __dirname + '/../../web/dist'; // /app/apps/web/dist
const DEFAULT_MAPS_DIR = __dirname + '/../../../data/maps'; // /app/data/maps

export interface BuildAppOptions {
  config?: Env;
  pool?: Pool;
  /** Overrides for the attachment routes (tests: temp dir, short idle timeout). */
  attachments?: Partial<AttachmentOptions>;
  /** Where log lines go (tests capture them); default stdout. */
  logStream?: { write(msg: string): void };
}

export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = opts.config ?? loadConfig();
  const pool = opts.pool ?? new Pool({ connectionString: config.DATABASE_URL });

  // A number means "this many proxies in front": trust the nearest N hops.
  const trustProxy =
    typeof config.TRUST_PROXY === 'number'
      ? (_addr: string, hop: number) => hop < (config.TRUST_PROXY as number)
      : config.TRUST_PROXY;
  // Logger (pino, built into Fastify): one JSON line per event on stdout,
  // which Docker keeps (docker compose logs api). Fastify's own per-request
  // lines are off: the reverse proxy keeps the access log, and the sync
  // polling would drown the lines that matter (errors, status changes).
  // Cookies and Authorization headers are never written.
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.cookie',
          'req.headers.authorization',
          'headers.cookie',
          'headers.authorization',
          'res.headers["set-cookie"]',
        ],
        censor: '[redacted]',
      },
      ...(opts.logStream ? { stream: opts.logStream } : {}),
    },
    disableRequestLogging: true,
    trustProxy,
  });

  // ---------------------------------------------------------------------------
  // Security headers (plan.md §7 / M38). Set on every response from this
  // server, including static assets, so the headers are correct no matter how
  // the organisation's own reverse proxy forwards the request. The proxy
  // terminates TLS; HSTS is harmless over plain HTTP and takes effect once
  // the site is served over HTTPS.
  // ---------------------------------------------------------------------------
  const CONTENT_SECURITY_POLICY = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' blob: data:", // blob: for attachment previews (URL.createObjectURL)
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:", // service worker + maplibre's inlined tile worker (blob URL)
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Strict-Transport-Security', 'max-age=31536000');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    // A route may set a stricter policy of its own (attachment downloads).
    if (!reply.hasHeader('Content-Security-Policy')) {
      reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    }
  });

  // App-wide error handler (B12 fix round 1): an unexpected error (e.g. the
  // database is unreachable) answers with a generic 500; the details go to
  // the log only. Client errors (4xx, e.g. malformed JSON) keep their status
  // and Fastify's message, which never contains internals.
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status =
      typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500
        ? err.statusCode
        : 500;
    if (status >= 500) {
      req.log.error({ err, method: req.method, url: req.url }, 'request failed');
      return reply.status(500).send({ error: 'internal error' });
    }
    return reply.status(status).send({
      statusCode: status,
      code: err.code,
      error: STATUS_CODES[status] ?? 'Error',
      message: err.message,
    });
  });

  await app.register(fastifyCookie);

  // Serve the built web app. The static plugin maps URLs straight onto the
  // dist directory: /assets/index-*.js → dist/assets/index-*.js, /sw.js →
  // dist/sw.js, /manifest.webmanifest, /pwa-*.svg, and so on.
  //
  // A URL that matches no file (and no API or map route) reaches the
  // not-found handler below: browsers asking for HTML — SPA navigations such
  // as /login or /incidents/<id> — get index.html, anything else gets a 404.
  const webDist = process.env.WEB_DIST ?? WEB_DIST;
  const webAvailable = existsSync(webDist);
  if (webAvailable) {
    await app.register(async (scope) => {
      // Cache rules (docs/reverse-proxy.md): hashed files under /assets/ never
      // change, so browsers may keep them for a year; everything else (sw.js,
      // index.html, manifest, icons) must be re-checked every time, otherwise a
      // device could keep running an old app after an update.
      scope.register(fastifyStatic, {
        root: webDist,
        cacheControl: false,
        setHeaders: (reply, filePath) => {
          const isHashedAsset = filePath.startsWith(join(webDist, 'assets') + sep);
          reply.header(
            'Cache-Control',
            isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
          );
        },
      });
      scope.setNotFoundHandler(async (req, reply) => {
        const wantsHtml =
          req.method === 'GET' && String(req.headers.accept ?? '').includes('text/html');
        if (wantsHtml) {
          const html = await readFile(join(webDist, 'index.html'), 'utf8');
          return reply
            .header('Cache-Control', 'no-cache')
            .type('text/html; charset=utf-8')
            .send(html);
        }
        return reply.code(404).send({
          message: 'Not Found',
          error: 'Not Found',
          statusCode: 404,
        });
      });
    });
  }

  // Serve map tiles (PMTiles) and map assets (glyphs/sprites) from the maps
  // directory (MAPS_DIR, default data/maps). @fastify/static (via
  // @fastify/send) supports the HTTP range requests the pmtiles:// protocol
  // relies on.
  // Each registration is encapsulated in its own scope: the plugin decorates
  // reply.sendFile, which Fastify only allows once per encapsulation context.
  // /tiles/sweden.pmtiles → <maps>/sweden.pmtiles
  // /map-assets/fonts/... → <maps>/map-assets/fonts/...
  const mapsDir = process.env.MAPS_DIR ?? DEFAULT_MAPS_DIR;
  if (existsSync(mapsDir)) {
    await app.register(async (scope) =>
      scope.register(fastifyStatic, { root: mapsDir, prefix: '/tiles' }),
    );
    await app.register(async (scope) =>
      scope.register(fastifyStatic, { root: join(mapsDir, 'map-assets'), prefix: '/map-assets' }),
    );
  }

  app.get('/api/health', async (_request, reply) => {
    let db = false;
    try {
      await pool.query('SELECT 1');
      db = true;
    } catch {
      // Database unreachable: report db: false while keeping ok: true.
    }
    return reply.send({ ok: true, db });
  });

  registerAuth(app, config, pool);
  registerAdmin(app, pool, { maxUploadMb: config.MAX_UPLOAD_MB });
  registerIncidents(app, pool);
  registerSync(app, pool);
  registerAttachments(app, pool, { maxUploadMb: config.MAX_UPLOAD_MB, ...opts.attachments });
  registerExport(app, pool);
  registerGeo(app, pool);

  app.addHook('onClose', async () => {
    if (!opts.pool) {
      await pool.end().catch(() => undefined);
    }
  });

  return app;
}
