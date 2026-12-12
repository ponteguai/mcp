import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import * as Sentry from '@sentry/node';
import { StorefrontApi } from './api-client.js';
import { flushSentry, initSentry, reportError, sentryEnabled } from './sentry.js';
import { createStorefrontServer } from './server.js';
import { FakeStorefrontApi } from './testing/fake-api.js';
import { APP_VERSION } from './version.js';

type Event = { release?: string; environment?: string; tags?: Record<string, string>; exception?: { values?: { value?: string }[] } };

const sent: Event[] = [];
const transport = () => ({
  send: (envelope: unknown) => {
    const items = (envelope as [unknown, [{ type?: string }, Event][]])[1];
    for (const [header, payload] of items) if (header.type === 'event') sent.push(payload);
    return Promise.resolve({});
  },
  flush: () => Promise.resolve(true),
});

// Sentry is process-global: this file (its own process under `node --test`) is the only one that initialises it
describe('Sentry wiring', () => {
  const fake = new FakeStorefrontApi();
  before(() => fake.start());
  after(async () => {
    await fake.stop();
    await Sentry.close();
  });

  async function callTool(name: string, args: Record<string, unknown>): Promise<boolean> {
    const server = createStorefrontServer({ api: new StorefrontApi(fake.baseUrl, 1_000) });
    const client = new Client({ name: 'test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const result = await client.callTool({ name, arguments: args });
    await flushSentry();
    return result.isError === true;
  }
  const failWith = (status: number, message: string) => {
    fake.next = (_request, response) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'x', message } }));
    };
  };

  it('does nothing before initialisation', () => {
    assert.equal(sentryEnabled(), false);
    assert.doesNotThrow(() => reportError(new Error('boom')));
  });

  it('reports upstream failures with release and tool name, and nothing the caller sent', async () => {
    initSentry({ dsn: 'https://key@o1.ingest.sentry.io/2', environment: 'test', sampleRate: 1, tracesSampleRate: 0 }, { transport });
    assert.equal(sentryEnabled(), true);

    // Expected failures: nothing is sent
    failWith(404, 'Store not found');
    await callTool('get_store', { store: 'minha-loja' });
    failWith(429, 'Too many requests');
    await callTool('list_products', { store: 'minha-loja' });
    assert.equal(await callTool('get_store', { store: 'Not Valid' }), true);
    assert.equal(sent.length, 0);

    // An outage: one event, scrubbed, without the arguments
    failWith(503, 'maintenance, Bearer abcdefgh12345678');
    assert.equal(await callTool('list_products', { store: 'minha-loja', query: 'maria@example.com' }), true);
    assert.equal(sent.length, 1);
    const event = sent[0]!;
    assert.equal(event.release, APP_VERSION);
    assert.equal(event.environment, 'test');
    assert.equal(event.tags?.['mcp.tool'], 'list_products');
    assert.doesNotMatch(JSON.stringify(event), /maria|abcdefgh12345678/);
  });
});
