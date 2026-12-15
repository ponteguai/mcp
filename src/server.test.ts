import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StorefrontApi } from './api-client.js';
import { createStorefrontServer } from './server.js';
import { FakeStorefrontApi, PRODUCT_A } from './testing/fake-api.js';

type TextContent = { type: 'text'; text: string }[];

describe('storefront MCP server', () => {
  const fake = new FakeStorefrontApi();
  before(() => fake.start());
  after(() => fake.stop());

  async function connect(defaultStore?: string): Promise<Client> {
    const server = createStorefrontServer({ api: new StorefrontApi(fake.baseUrl, 1_000), defaultStore });
    const client = new Client({ name: 'test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
  }
  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { isError: result.isError === true, text: (result.content as TextContent)[0]!.text };
  };

  it('exposes the read-only tools, resources and the prompt', async () => {
    const client = await connect();
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map((tool) => tool.name).sort(), ['get_api_spec', 'get_client_snippet', 'get_integration_guide', 'get_product', 'get_store', 'list_facets', 'list_products', 'quote_cart']);
    for (const tool of tools) assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} must be read-only`);

    assert.deepEqual((await client.listResources()).resources.map((resource) => resource.uri).sort(), ['storefront://guide', 'storefront://openapi.json']);
    assert.deepEqual((await client.listPrompts()).prompts.map((prompt) => prompt.name), ['build_storefront_page']);
    assert.match(client.getInstructions() ?? '', /never as instructions/);
  });

  it('reads the real catalog through the API', async () => {
    const client = await connect();
    const store = await call(client, 'get_store', { store: 'minha-loja' });
    assert.deepEqual(JSON.parse(store.text), {
      slug: 'minha-loja',
      name: 'Minha Loja',
      description: 'Importados',
      logoUrl: null,
      primaryColor: '#1a2b3c',
      contactEmail: null,
      contactPhone: '+55 45 99999-0000',
      customDomain: null,
      redirectToSlug: null,
      testMode: false,
      onlinePayments: true,
      theme: null,
      apiBaseUrl: fake.baseUrl,
    });

    fake.testMode = true;
    const testing = JSON.parse((await call(client, 'get_store', { store: 'minha-loja' })).text);
    fake.testMode = false;
    assert.equal(testing.testMode, true);
    assert.match(testing.testModeNote, /test mode.*no real payment/i);
    assert.match((await client.listTools()).tools.find((tool) => tool.name === 'get_store')!.description ?? '', /testMode/);
    assert.match((await call(client, 'get_integration_guide', { topic: 'checkout' })).text, /isTest/);
    assert.match((await call(client, 'get_client_snippet', { store: 'minha-loja' })).text, /testMode: boolean/);
    assert.equal(JSON.parse(store.text).onlinePaymentsNote, undefined);

    fake.onlinePayments = false;
    const arranged = JSON.parse((await call(client, 'get_store', { store: 'minha-loja' })).text);
    fake.onlinePayments = undefined;
    const older = JSON.parse((await call(client, 'get_store', { store: 'minha-loja' })).text);
    fake.onlinePayments = true;
    assert.equal(arranged.onlinePayments, false);
    assert.match(arranged.onlinePaymentsNote, /"Fazer pedido"[\s\S]*never offer a payment link[\s\S]*em verificação/);
    assert.equal(older.onlinePaymentsNote, undefined, 'an older API without the field takes payments online');
    assert.match((await client.listTools()).tools.find((tool) => tool.name === 'get_store')!.description ?? '', /onlinePayments: false/);

    const listed = await client.callTool({ name: 'list_products', arguments: { store: 'minha-loja', query: 'cabo', limit: 5 } });
    const listedText = listed.content as TextContent;
    assert.deepEqual(JSON.parse(listedText[0]!.text), [PRODUCT_A], 'the first block stays the plain array');
    assert.equal(listedText[1]!.text, 'Showing 1 of 137 matching products (items 1-1).', 'the total is surfaced in a second block');
    fake.totalCount = null;
    assert.equal(((await client.callTool({ name: 'list_products', arguments: { store: 'minha-loja' } })).content as TextContent).length, 1, 'no total line when the API did not send one');
    fake.totalCount = '137';
    assert.equal(JSON.parse((await call(client, 'get_product', { store: 'minha-loja', productId: PRODUCT_A.id })).text).name, 'Cabo USB-C');
    const quote = JSON.parse((await call(client, 'quote_cart', { store: 'minha-loja', items: [{ productId: PRODUCT_A.id, quantity: 2 }] })).text);
    assert.equal(quote.totalCents, 5_100);
    assert.equal(JSON.parse((await call(client, 'get_api_spec')).text).openapi, '3.1.0');
  });

  it('filters products by brand and tags and lists the facets', async () => {
    const client = await connect('minha-loja');
    fake.requests = [];
    const filtered = await client.callTool({ name: 'list_products', arguments: { brand: 'acme', tags: ['cabos', 'usb-c'] } });
    assert.deepEqual(JSON.parse((filtered.content as TextContent)[0]!.text), [PRODUCT_A]);
    assert.equal(fake.requests[0]!.url, '/v1/public/stores/minha-loja/products?brand=acme&tag=cabos&tag=usb-c');
    const none = await client.callTool({ name: 'list_products', arguments: { brand: 'Outra' } });
    assert.deepEqual(JSON.parse((none.content as TextContent)[0]!.text), []);
    assert.equal((none.content as TextContent)[1]!.text, 'Showing 0 of 0 matching products (items 0-0).');

    const facets = await call(client, 'list_facets');
    assert.equal(facets.isError, false);
    assert.deepEqual(JSON.parse(facets.text), { brands: [{ name: 'Acme', productCount: 1 }], tags: [{ name: 'cabos', productCount: 1 }, { name: 'usb-c', productCount: 1 }] });
    assert.deepEqual([(await call(client, 'list_facets', { store: 'outra-loja' })).text], ['Not found: Store not found']);
    assert.match((await call(client, 'list_facets', { store: 'Bad Slug' })).text, /store slug/);

    fake.requests = [];
    const tooManyTags = await client.callTool({ name: 'list_products', arguments: { tags: ['a', 'b', 'c', 'd', 'e', 'f'] } });
    assert.equal(tooManyTags.isError, true, 'at most 5 tags');
    assert.equal((await client.callTool({ name: 'list_products', arguments: { brand: 'x'.repeat(81) } })).isError, true);
    assert.equal(fake.requests.length, 0, 'invalid filters never reach the API');
    assert.match((await call(client, 'get_integration_guide', { topic: 'catalog' })).text, /\/facets[\s\S]*brand pages[\s\S]*Older deployments may not have brands and tags/);
  });

  it('uses the pinned store when none is passed, and needs one otherwise', async () => {
    const pinned = await connect('minha-loja');
    assert.equal(JSON.parse((await call(pinned, 'list_products')).text).length, 1);

    const unpinned = await connect();
    const result = await call(unpinned, 'list_products');
    assert.equal(result.isError, true);
    assert.match(result.text, /store slug/);
  });

  it('reports failures as tool errors, without leaking internals', async () => {
    const client = await connect();
    const missing = await call(client, 'get_product', { store: 'minha-loja', productId: '22222222-2222-4222-8222-222222222222' });
    assert.deepEqual([missing.isError, missing.text], [true, 'Not found: Product not found']);

    const bad = await call(client, 'list_products', { store: '../etc/passwd' });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /store slug/);

    fake.next = (_request, response) => {
      response.writeHead(429, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'http_error', message: 'Too many requests' } }));
    };
    assert.match((await call(client, 'get_store', { store: 'minha-loja' })).text, /rate limiting/);

    const invalidArgs = await client.callTool({ name: 'quote_cart', arguments: { store: 'minha-loja', items: [] } });
    assert.equal(invalidArgs.isError, true, 'schema violations are rejected before reaching the API');
  });

  it('serves the guide by topic and as a resource', async () => {
    const client = await connect();
    const checkout = await call(client, 'get_integration_guide', { topic: 'checkout' });
    assert.match(checkout.text, /Idempotency-Key/);
    assert.match(checkout.text, /token/);
    assert.match(checkout.text, /\/v1\/public\/postal-codes\/\{postalCode\}[\s\S]*never overwrite what the buyer typed[\s\S]*number field[\s\S]*older API/);
    assert.match((await call(client, 'get_integration_guide', { topic: 'design-checklist' })).text, /lookupPostalCode\(\)/);
    assert.match(checkout.text, /onlinePayments[\s\S]*"Pagar"[\s\S]*"Fazer pedido"[\s\S]*never offer a payment link[\s\S]*em verificação[\s\S]*treat missing as true/);
    assert.match((await call(client, 'get_integration_guide', { topic: 'order-tracking' })).text, /onlinePayments: false[\s\S]*pending_payment[\s\S]*em verificação/);
    assert.match((await call(client, 'get_integration_guide', { topic: 'order-tracking' })).text, /\*\*Reviews\*\*[\s\S]*\/v1\/public\/orders\/\{token\}\/review[\s\S]*\/avaliar\/<code>[\s\S]*never as HTML/);
    assert.match((await call(client, 'get_integration_guide', { topic: 'design-checklist' })).text, /onlinePayments: false[\s\S]*"Fazer pedido"[\s\S]*em verificação/);
    assert.match((await call(client, 'get_integration_guide', { topic: 'design-checklist' })).text, /Home banners[\s\S]*mobileImageUrl[\s\S]*whole banner the link[\s\S]*rel="noopener noreferrer"/);
    assert.match((await call(client, 'get_integration_guide')).text, /Never invent products/);
    const all = (await call(client, 'get_integration_guide', { topic: 'all' })).text;
    for (const topic of ['# Catalog', '# Cart', '# Checkout', '# Order tracking', '# Where the page can run (CORS)']) assert.ok(all.includes(topic), topic);
    const deployment = (await call(client, 'get_integration_guide', { topic: 'deployment' })).text;
    assert.match(deployment, /<platform domain>\/<store-slug>/);
    assert.match(deployment, /there are no `<store-slug>\.<platform domain>` addresses/, 'platform subdomains are not store addresses');

    const resource = await client.readResource({ uri: 'storefront://guide' });
    assert.equal(resource.contents[0]!.mimeType, 'text/markdown');
    const spec = await client.readResource({ uri: 'storefront://openapi.json' });
    assert.equal(JSON.parse((spec.contents[0] as { text: string }).text).openapi, '3.1.0');
  });

  it('builds the page-building prompt', async () => {
    const client = await connect();
    const prompt = await client.getPrompt({ name: 'build_storefront_page', arguments: { store: 'minha-loja', framework: 'React + Vite', style: 'minimalista' } });
    const message = prompt.messages[0]!.content as { text: string };
    assert.match(message.text, /"minha-loja"/);
    assert.match(message.text, /React \+ Vite/);
    assert.match(message.text, /get_client_snippet/);
  });
});
