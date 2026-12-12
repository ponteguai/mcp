#!/usr/bin/env node
import './instrument.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StorefrontApi } from './api-client.js';
import { loadConfig } from './config.js';
import { createHttpServer } from './http.js';
import { flushSentry, reportFatal, sentryEnabled } from './sentry.js';
import { scrubString } from './sentry-filters.js';
import { createStorefrontServer } from './server.js';

// stdout carries the protocol in stdio mode: logs go to stderr only
const log = (message: string) => process.stderr.write(`${message}\n`);

// Crashes are reported and flushed before exiting; without Sentry this matches Node's default (exit 1)
function installFatalHandlers(): void {
  const crash = (kind: string) => (error: unknown) => {
    log(`${kind}: ${scrubString(error instanceof Error ? (error.stack ?? error.message) : String(error))}`);
    reportFatal(error);
    void flushSentry().finally(() => process.exit(1));
  };
  process.on('uncaughtException', crash('uncaughtException'));
  process.on('unhandledRejection', crash('unhandledRejection'));
}

async function main(): Promise<void> {
  const config = loadConfig();
  const api = new StorefrontApi(config.STOREFRONT_API_URL);
  installFatalHandlers();
  if (sentryEnabled()) log('error tracking enabled (unexpected errors only)');

  if (process.argv.includes('--http')) {
    const server = createHttpServer(config, (pinned) => createStorefrontServer({ api, defaultStore: pinned ?? config.STORE_SLUG }));
    server.listen(config.PORT, config.HOST, () => log(`ponteguai-mcp listening on http://${config.HOST}:${config.PORT}/mcp`));
    const stop = () => server.close(() => void flushSentry().finally(() => process.exit(0)));
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return;
  }

  await createStorefrontServer({ api, defaultStore: config.STORE_SLUG }).connect(new StdioServerTransport());
  log('ponteguai-mcp ready (stdio)');
}

main().catch((error: unknown) => {
  log(error instanceof Error ? error.message : String(error));
  reportFatal(error);
  void flushSentry().finally(() => process.exit(1));
});
