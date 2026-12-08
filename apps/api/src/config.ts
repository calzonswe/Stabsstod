import { isIP } from 'node:net';
import { z } from 'zod';

// "10.0.0.5" or "10.0.0.0/8" (IPv4 or IPv6, prefix within range).
function isIpOrCidr(entry: string): boolean {
  const [addr, prefix, ...rest] = entry.split('/');
  const version = isIP(addr ?? '');
  if (rest.length > 0 || version === 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (version === 4 ? 32 : 128);
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().url(),
  SITE_ADDRESS: z.string().default('localhost'),
  TZ: z.string().default('Europe/Stockholm'),
  POSTGRES_PASSWORD: z.string().min(1),
  ADMIN_USERNAME: z.string().min(1).default('admin'),
  ADMIN_PASSWORD: z.string().min(1),
  // false | true | <number of proxies in front> | comma-separated IP/CIDR list.
  // Recommended behind one proxy: 1. `true` trusts every hop (discouraged).
  TRUST_PROXY: z
    .string()
    .trim()
    .default('false')
    .transform((v): boolean | number | string => {
      if (v === '' || v === 'false') return false;
      if (v === 'true') return true;
      if (/^\d+$/.test(v)) return Number(v);
      return v;
    })
    .refine(
      (v) =>
        typeof v !== 'string' ||
        v
          .split(',')
          .map((x) => x.trim())
          .every(isIpOrCidr),
      {
        message:
          'must be false, true, a number, or a comma-separated list of IP addresses or CIDR ranges (for example 10.0.0.5,192.168.1.0/24)',
      },
    ),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(25),
  // How much the API writes to its log (docker compose logs api).
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Env = z.infer<typeof envSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(
      `Invalid configuration:\n${JSON.stringify(parsed.error.flatten().fieldErrors, null, 2)}`,
    );
  }
  return parsed.data;
}
