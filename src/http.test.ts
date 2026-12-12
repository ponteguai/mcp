import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StorefrontApi } from './api-client.js';
import { loadConfig } from './config.js';
import { createHttpServer } from './http.js';
import { createStorefrontServer } from './server.js';
import { FakeStorefrontApi } from './testing/fake-api.js';
import { APP_VERSION } from './version.js';

describe('HTTP transport', () => {
  const fake = new FakeStorefrontApi();
  let server: Server;
  let base: string;

  before(async () => {
    await fake.start();
    const config = loadConfig({ STOREFRONT_API_URL: fake.baseUrl, MCP_RATE_LIMIT_PER_MINUTE: '40', MCP_ALLOWED_ORIGINS: 'https://app.example.com' });
    const api = new StorefrontApi(fake.baseUrl, 1_000);
    server = createHttpServer(config, (pinned) => createStorefrontServer({ api, defaultStore: pinned }));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fake.stop();
  });

  const rpc = (path: string, init: RequestInit = {}) => {
    const { headers, ...rest } = init;
    return fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(headers as Record<string, string>) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      ...rest,
    });
  };

  it('serves a real MCP client, stateless, with the store from the URL', async () => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/stores/minha-loja/mcp`)));
    const products = await client.callTool({ name: 'list_products', arguments: {} });
    assert.match((products.content as { text: string }[])[0]!.text, /Cabo USB-C/);
    await client.close();

    const generic = new Client({ name: 'test', version: '1' });
    await generic.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    const noStore = await generic.callTool({ name: 'list_products', arguments: {} });
    assert.equal(noStore.isError, true);
    const withStore = await generic.callTool({ name: 'list_products', arguments: { store: 'minha-loja' } });
    assert.notEqual(withStore.isError, true);
    await generic.close();
  });

  it('answers health checks and unknown routes', async () => {
    assert.deepEqual(await (await fetch(`${base}/health`)).json(), { status: 'ok', version: APP_VERSION });
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    assert.equal((await rpc('/stores/Not_A_Slug/mcp')).status, 404);
  });

  it('only accepts POST with a JSON body', async () => {
    const get = await fetch(`${base}/mcp`);
    assert.equal(get.status, 405);
    assert.equal(get.headers.get('allow'), 'POST');
    assert.equal((await fetch(`${base}/mcp`, { method: 'DELETE' })).status, 405);
    assert.equal((await rpc('/mcp', { headers: { 'content-type': 'text/plain' } })).status, 415);
    assert.equal((await rpc('/mcp', { body: '{not json' })).status, 400);
  });

  it('rejects oversized bodies', async () => {
    const response = await rpc('/mcp', { body: JSON.stringify({ filler: 'x'.repeat(300 * 1024) }) }).catch(() => null);
    // The server may reset the connection while the client is still sending: both outcomes mean "rejected"
    if (response) assert.equal(response.status, 413);
  });

  it('refuses browsers from unknown origins and rebinding hosts, but lets listed origins and plain clients in', async () => {
    assert.equal((await rpc('/mcp', { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await rpc('/mcp', { headers: { origin: 'https://app.example.com' } })).status, 200);
    assert.equal((await rpc('/mcp')).status, 200, 'no Origin header: not a browser');

    // fetch refuses to override Host, so check it with a raw request
    const { request } = await import('node:http');
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(`${base}/mcp`, { method: 'POST', headers: { host: 'evil.example', 'content-type': 'application/json', accept: 'application/json, text/event-stream' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end('{}');
    });
    assert.equal(status, 403);
  });

  it('rate limits per client', async () => {
    let last = 200;
    for (let i = 0; i < 60 && last !== 429; i += 1) last = (await rpc('/mcp')).status;
    assert.equal(last, 429);
  });
});
