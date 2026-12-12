import { InvalidInputError, StorefrontApiError } from './api-client.js';

// Pure helpers (no Sentry import): decide what is worth reporting and clean what leaves the process.

export const REDACTED = '[REDACTED]';

const MAX_STRING_LENGTH = 2_000;
const MAX_DEPTH = 6;

// Keys whose values are credentials or bearer material, matched by substring on the lower-cased key
const SENSITIVE_KEY = /(authorization|cookie|password|passwd|secret|token|api[-_]?key|private[-_]?key|signature|credential|session|jwt|bearer|dsn)/i;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PATTERNS: Array<[RegExp, string]> = [
  [/data:[a-z0-9.+/-]+;base64,[A-Za-z0-9+/=_-]{16,}/gi, 'data:[REDACTED];base64,[REDACTED]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${REDACTED}`],
  [/\bBasic\s+[A-Za-z0-9+/=]{8,}/g, `Basic ${REDACTED}`],
  [/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{3,}/g, REDACTED],
  [/\b(?:sk|pk|rk|whsec|ak)_[A-Za-z0-9_]{8,}/g, REDACTED],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\bAIza[A-Za-z0-9_-]{20,}/g, REDACTED],
  // Credentials inside URLs: user:pass@host and secret-looking query parameters
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]*:[^\s/@]+@/gi, `$1${REDACTED}@`],
  [/([?&](?:token|key|secret|signature|sig|password|code|apikey|api_key|access_token|preview)=)[^&\s"']+/gi, `$1${REDACTED}`],
];

// Order and preview tokens are long opaque strings; UUIDs (ids) are not secrets
const OPAQUE_RUN = /[A-Za-z0-9_-]{32,}(?:\.[A-Za-z0-9_-]{8,})*/g;

/** Removes secrets from free text (error messages, URLs). */
export function scrubString(input: string): string {
  let text = input.length > MAX_STRING_LENGTH * 4 ? input.slice(0, MAX_STRING_LENGTH * 4) : input;
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);
  text = text.replace(OPAQUE_RUN, (match) => (UUID.test(match) ? match : REDACTED));
  return text.length > MAX_STRING_LENGTH ? `${text.slice(0, MAX_STRING_LENGTH)}...[truncated]` : text;
}

export const isSensitiveKey = (key: string): boolean => SENSITIVE_KEY.test(key);

/** Copy of `value` that is safe to send out: sensitive keys masked, strings scrubbed, depth and size bounded. */
export function redactDeep(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return scrubString(value);
  if (value === null || typeof value !== 'object') return typeof value === 'function' || typeof value === 'symbol' ? undefined : value;
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactDeep(item, depth + 1, seen));
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
    result[key] = isSensitiveKey(key) ? REDACTED : redactDeep(item, depth + 1, seen);
  }
  return result;
}

type Loose = Record<string, unknown>;
const record = (value: unknown): Loose => (value !== null && typeof value === 'object' ? (value as Loose) : {});
const list = (value: unknown): Loose[] => (Array.isArray(value) ? value.map(record) : []);

/** The path of a URL, without query string or fragment (a path can carry tokens too: it is scrubbed). */
export function pathOnly(url: string): string {
  try {
    return scrubString(new URL(url, 'http://localhost').pathname);
  } catch {
    return '(unparseable)';
  }
}

const KEPT_HEADERS = /^(x-request-id|user-agent|content-type)$/i;
const KEPT_CRUMB_DATA = ['method', 'status_code'];

// For labels like "POST /mcp?x=1" or "GET https://host/path?q=1" (a bare URL goes through pathOnly)
const stripQuery = (label: string): string => label.replace(/\?\S*/g, '');

/**
 * Last line of defence before an event leaves the process (`beforeSend`): drops request bodies, cookies, query strings,
 * every header but a short allow-list, the user and breadcrumb payloads, and scrubs the strings that remain.
 */
export function scrubSentryEvent<T extends object>(event: T): T {
  const source = event as Loose;
  const clean: Loose = { ...source };

  if (source.request) {
    const request = record(source.request);
    clean.request = {
      method: request.method,
      url: typeof request.url === 'string' ? pathOnly(request.url) : undefined,
      headers: Object.fromEntries(
        Object.entries(record(request.headers))
          .filter(([name]) => KEPT_HEADERS.test(name))
          .map(([name, value]) => [name, redactDeep(value)]),
      ),
    };
  }
  delete clean.user;
  if (typeof source.message === 'string') clean.message = scrubString(source.message);
  if (typeof source.transaction === 'string') clean.transaction = scrubString(stripQuery(source.transaction));

  const exception = record(source.exception);
  if (exception.values) {
    clean.exception = {
      ...exception,
      values: list(exception.values).map((value) => {
        const stacktrace = record(value.stacktrace);
        return {
          ...value,
          value: typeof value.value === 'string' ? scrubString(value.value) : value.value,
          // Local variables of the frames could hold tool arguments or API payloads
          ...(value.stacktrace ? { stacktrace: { ...stacktrace, frames: list(stacktrace.frames).map(({ vars: _vars, ...frame }) => frame) } } : {}),
        };
      }),
    };
  }
  for (const key of ['extra', 'contexts', 'tags'] as const) if (source[key]) clean[key] = redactDeep(source[key]);

  if (Array.isArray(source.breadcrumbs)) {
    clean.breadcrumbs = list(source.breadcrumbs)
      .filter((crumb) => crumb.category !== 'console')
      .map((crumb) => {
        const data = record(crumb.data);
        return {
          ...crumb,
          message: typeof crumb.message === 'string' ? scrubString(crumb.message) : undefined,
          data: {
            ...Object.fromEntries(KEPT_CRUMB_DATA.filter((key) => key in data).map((key) => [key, data[key]])),
            ...(typeof data.url === 'string' ? { url: pathOnly(data.url) } : {}),
          },
        };
      });
  }
  if (Array.isArray(source.spans)) {
    clean.spans = list(source.spans).map((span) => ({
      ...span,
      description: typeof span.description === 'string' ? scrubString(stripQuery(span.description)) : span.description,
      data: undefined,
    }));
  }
  return clean as T;
}

const CLIENT_GONE = /^(ECONNRESET|EPIPE|ERR_STREAM_PREMATURE_CLOSE|ABORT_ERR)$/;

/**
 * Only unexpected failures are worth a report: bad input, upstream 4xx (not found, rate limited...) and a client that
 * hung up are normal operation. An unreachable or failing (5xx) upstream is an outage and is reported.
 */
export function shouldReport(error: unknown): boolean {
  if (error instanceof InvalidInputError) return false;
  if (error instanceof StorefrontApiError) return error.status === 0 || error.status >= 500;
  if (error instanceof Error) {
    if (error.name === 'AbortError') return false;
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && CLIENT_GONE.test(code)) return false;
  }
  return true;
}
