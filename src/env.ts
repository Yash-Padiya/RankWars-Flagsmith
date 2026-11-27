import 'dotenv/config';
import { z } from 'zod';

// .env files often contain `KEY=` (empty). Treat that as "not set".
const optionalUrl = z.preprocess((v) => (v === '' ? undefined : v), z.url().optional());

// Fail fast at boot with a clear message instead of a confusing error on the first request.
const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Enables GET /dev/products for scripts/simulate.ts. Keep off otherwise.
  SIM_MODE: z
    .enum(['true', 'false', ''])
    .default('false')
    .transform((v) => v === 'true'),
  FLAGSMITH_SERVER_KEY: z.string().min(1, 'FLAGSMITH_SERVER_KEY is required (Environment settings -> Keys)'),
  // Self-hosted Flagsmith only. Leave empty for Flagsmith Cloud.
  FLAGSMITH_API_URL: optionalUrl,
  FLAGSMITH_EVENTS_URL: optionalUrl,
});

export const env = EnvSchema.parse(process.env);
