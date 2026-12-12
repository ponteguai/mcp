import * as Sentry from '@sentry/node';
import type { SentrySettings } from './config.js';
import { scrubSentryEvent, shouldReport } from './sentry-filters.js';
import { APP_VERSION } from './version.js';

export interface ErrorContext {
  /** Tool being called (its name only: never its arguments or result). */
  tool?: string;
  method?: string;
  /** Route template, never the raw URL. */
  route?: string;
}

/** Starts the SDK once; the release is the package.json version. `overrides` is for tests (e.g. a fake transport). */
export function initSentry(settings: SentrySettings, overrides: Partial<Sentry.NodeOptions> = {}): void {
  if (Sentry.isInitialized()) return;
  Sentry.init({
    dsn: settings.dsn,
    environment: settings.environment,
    release: APP_VERSION,
    sampleRate: settings.sampleRate,
    tracesSampleRate: settings.tracesSampleRate,
    // 'static' (pre-v11 behaviour) keeps `beforeSendTransaction`, which scrubs transactions; 'stream' would bypass it
    traceLifecycle: 'static',
    // v11 replaced `sendDefaultPii` by `dataCollection`: everything that can carry personal or store data is off
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 5,
    } satisfies Sentry.ExhaustiveDataCollection,
    maxBreadcrumbs: 20,
    // The process-level handlers are installed by main.ts (it logs, flushes and exits in a controlled way)
    integrations: (defaults) => defaults.filter((integration) => !/^(OnUncaughtException|OnUnhandledRejection)$/.test(integration.name)),
    beforeSend: (event) => scrubSentryEvent(event),
    beforeSendTransaction: (event) => scrubSentryEvent(event),
    ...overrides,
  });
}

export const sentryEnabled = (): boolean => Sentry.isInitialized();

function send(error: unknown, context: ErrorContext): void {
  Sentry.withScope((scope) => {
    if (context.tool) scope.setTag('mcp.tool', context.tool);
    if (context.method) scope.setTag('http.method', context.method);
    if (context.route) scope.setTag('http.route', context.route);
    Sentry.captureException(error);
  });
}

/** Reports an unexpected error (user errors and upstream 4xx are filtered out). No-op when Sentry is not initialised. */
export function reportError(error: unknown, context: ErrorContext = {}): void {
  if (!Sentry.isInitialized() || !shouldReport(error)) return;
  send(error, context);
}

/** Reports a crash (uncaught exception / unhandled rejection): always a bug, never filtered. */
export function reportFatal(error: unknown): void {
  if (Sentry.isInitialized()) send(error, {});
}

/** Waits (bounded) for pending events to be delivered, e.g. before the process exits. */
export async function flushSentry(timeoutMs = 2_000): Promise<void> {
  if (Sentry.isInitialized()) await Sentry.flush(timeoutMs);
}
