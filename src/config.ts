import { z } from 'zod';

const empty = (value: unknown) => (value === '' ? undefined : value);

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

// Optional error tracking (Sentry). Without a DSN nothing is initialised or sent.
const sentrySchema = z.object({
  SENTRY_DSN: z.preprocess(empty, z.url().optional()),
  // Defaults to NODE_ENV (see `sentrySettings`)
  SENTRY_ENVIRONMENT: z.preprocess(empty, z.string().min(1).max(64).optional()),
  // Share of error events sent (0-1)
  SENTRY_SAMPLE_RATE: z.preprocess(empty, z.coerce.number().min(0).max(1).default(1)),
  SENTRY_TRACES_SAMPLE_RATE: z.preprocess(empty, z.coerce.number().min(0).max(1).default(0)),
});

const schema = sentrySchema.extend({
  // Public URL of the platform API, as a browser sees it: it ends up in the code the AI generates.
  STOREFRONT_API_URL: z
    .url()
    .refine((value) => /^https?:$/.test(new URL(value).protocol), 'must be http(s)')
    .transform((value) => value.replace(/\/+$/, '')),
  // Default store for tools that take an optional `store` (stdio setups usually pin one).
  STORE_SLUG: z.preprocess(empty, z.string().regex(SLUG_PATTERN, 'not a valid store slug').optional()),
  PORT: z.preprocess(empty, z.coerce.number().int().min(1).max(65535).default(3100)),
  HOST: z.preprocess(empty, z.string().default('127.0.0.1')),
  // Browsers calling the HTTP endpoint (comma separated). MCP clients are not browsers, so none is the safe default.
  MCP_ALLOWED_ORIGINS: z.preprocess(
    empty,
    z
      .string()
      .default('')
      .transform((value) => value.split(',').map((item) => item.trim()).filter(Boolean)),
  ),
  // Host header values accepted by the HTTP endpoint (DNS-rebinding protection). Defaults to loopback names.
  MCP_ALLOWED_HOSTS: z.preprocess(
    empty,
    z
      .string()
      .default('')
      .transform((value) => value.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)),
  ),
  MCP_RATE_LIMIT_PER_MINUTE: z.preprocess(empty, z.coerce.number().int().min(1).max(100_000).default(120)),
  // Number of reverse proxies in front of the HTTP endpoint (to read the client IP from X-Forwarded-For).
  TRUST_PROXY_HOPS: z.preprocess(empty, z.coerce.number().int().min(0).max(10).default(0)),
});

export type Config = z.infer<typeof schema>;
type SentryEnv = z.infer<typeof sentrySchema>;

export interface SentrySettings {
  dsn: string;
  environment: string;
  sampleRate: number;
  tracesSampleRate: number;
}

function parse<T extends z.ZodType>(validator: T, source: NodeJS.ProcessEnv): z.infer<T> {
  const result = validator.safeParse(source);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new Error(`Invalid configuration: ${details}`);
  }
  return result.data;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  return parse(schema, source);
}

/** The Sentry variables alone (the preload module cannot require the rest of the configuration). Null when there is no DSN. */
export function loadSentrySettings(source: NodeJS.ProcessEnv = process.env): SentrySettings | null {
  return sentrySettingsOf(parse(sentrySchema, source), source);
}

function sentrySettingsOf(config: SentryEnv, source: NodeJS.ProcessEnv): SentrySettings | null {
  if (!config.SENTRY_DSN) return null;
  return {
    dsn: config.SENTRY_DSN,
    environment: config.SENTRY_ENVIRONMENT ?? (source.NODE_ENV || 'production'),
    sampleRate: config.SENTRY_SAMPLE_RATE,
    tracesSampleRate: config.SENTRY_TRACES_SAMPLE_RATE,
  };
}
