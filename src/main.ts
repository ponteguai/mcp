#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StorefrontApi } from './api-client.js';
import { loadConfig } from './config.js';
import { createHttpServer } from './http.js';
import { createStorefrontServer } from './server.js';

// stdout carries the protocol in stdio mode: logs go to stderr only
const log = (message: string) => process.stderr.write(`${message}\n`);

async function main(): Promise<void> {
  const config = loadConfig();
  const api = new StorefrontApi(config.STOREFRONT_API_URL);

  if (process.argv.includes('--http')) {
    const server = createHttpServer(config, (pinned) => createStorefrontServer({ api, defaultStore: pinned ?? config.STORE_SLUG }));
    server.listen(config.PORT, config.HOST, () => log(`ponteguai-mcp listening on http://${config.HOST}:${config.PORT}/mcp`));
    const stop = () => server.close(() => process.exit(0));
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return;
  }

  await createStorefrontServer({ api, defaultStore: config.STORE_SLUG }).connect(new StdioServerTransport());
  log('ponteguai-mcp ready (stdio)');
}

main().catch((error) => {
  log(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
