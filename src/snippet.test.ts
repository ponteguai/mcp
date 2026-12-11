import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, describe, it } from 'node:test';
import ts from 'typescript';
import { clientSnippet } from './snippet.js';

describe('generated API client', () => {
  let dir: string;
  const source = clientSnippet('https://api.example.com', 'minha-loja');
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'storefront-snippet-'));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it('fills in the API URL and slug as safe string literals', () => {
    assert.match(source, /export const API_BASE_URL = "https:\/\/api\.example\.com";/);
    assert.match(source, /export const STORE_SLUG = "minha-loja";/);
    const hostile = clientSnippet('https://a.com/"; process.exit(1); "', 'x$&y');
    assert.ok(hostile.includes('"https://a.com/\\"; process.exit(1); \\""'));
    assert.ok(hostile.includes('"x$&y"'));
    assert.ok(!source.includes('__API_BASE_URL__') && !source.includes('__STORE_SLUG__'));
  });

  it('type-checks in strict mode for the browser', () => {
    const file = join(dir, 'storefront.ts');
    writeFileSync(file, source);
    const tsc = join(import.meta.dirname, '..', 'node_modules', 'typescript', 'bin', 'tsc');
    const result = spawnSync(process.execPath, [tsc, '--noEmit', '--strict', '--target', 'es2022', '--lib', 'es2022,dom', '--skipLibCheck', file], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });

  it('works: requests, idempotency header, error mapping and the cart helpers', async () => {
    const file = join(dir, 'storefront.mjs');
    writeFileSync(file, ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText);

    const calls: { url: string; init: RequestInit }[] = [];
    const store = new Map<string, string>();
    const g = globalThis as Record<string, unknown>;
    const originalFetch = g.fetch;
    g.localStorage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) };
    let reply: { status: number; body: unknown; headers?: Record<string, string> } | 'offline' = { status: 200, body: [] };
    g.fetch = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (reply === 'offline') throw new TypeError('failed to fetch');
      return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json', ...reply.headers } });
    };

    try {
      const api = await import(pathToFileURL(file).href);
      await api.listProducts({ q: 'cabo usb', limit: 5, offset: 10 });
      assert.equal(calls[0]!.url, 'https://api.example.com/v1/public/stores/minha-loja/products?q=cabo+usb&limit=5&offset=10');

      reply = { status: 200, body: [{ id: 'p' }], headers: { 'X-Total-Count': '42' } };
      assert.deepEqual(await api.listProductsPage({ limit: 1 }), { items: [{ id: 'p' }], total: 42 });
      reply = { status: 200, body: [{ id: 'p' }], headers: { 'X-Total-Count': 'nope' } };
      assert.equal((await api.listProductsPage()).total, null);
      reply = { status: 200, body: [] };
      assert.equal((await api.listProductsPage()).total, null, 'no header (older API, or a browser that cannot read it)');
      await api.listProducts({ q: 'dior', brand: 'Dior', tags: ['masculino', 'amadeirado'] });
      assert.equal(calls.at(-1)!.url, 'https://api.example.com/v1/public/stores/minha-loja/products?q=dior&brand=Dior&tag=masculino&tag=amadeirado');
      await api.listProductsPage({ tags: [], brand: '' });
      assert.equal(calls.at(-1)!.url, 'https://api.example.com/v1/public/stores/minha-loja/products', 'empty filters are not sent');
      reply = { status: 200, body: { brands: [{ name: 'Dior', productCount: 3 }], tags: [] } };
      assert.deepEqual(await api.getFacets(), { brands: [{ name: 'Dior', productCount: 3 }], tags: [] });
      assert.equal(calls.at(-1)!.url, 'https://api.example.com/v1/public/stores/minha-loja/facets');
      calls.length = 1;

      reply = { status: 201, body: { token: 't', checkoutUrl: null } };
      await api.checkout({ items: [{ productId: 'p', quantity: 1 }], customer: { name: 'Maria', phone: '+5545999990000' } }, 'key-12345678');
      const init = calls[1]!.init;
      assert.equal(init.method, 'POST');
      assert.equal((init.headers as Record<string, string>)['Idempotency-Key'], 'key-12345678');
      assert.equal(JSON.parse(init.body as string).customer.name, 'Maria');

      reply = { status: 404, body: { error: { code: 'not_found', message: 'Product not found' } } };
      await assert.rejects(api.getProduct('x'), (error: { status: number; code: string; message: string }) => error.status === 404 && error.code === 'not_found' && error.message === 'Product not found');
      reply = 'offline';
      await assert.rejects(api.quoteCart([]), (error: { status: number }) => error.status === 0);

      const address = { postalCode: '85851-000', street: null, neighborhood: null, city: 'Foz do Iguaçu', state: 'PR' };
      reply = { status: 200, body: address };
      assert.deepEqual(await api.lookupPostalCode('85851-000'), address);
      assert.equal(calls.at(-1)!.url, 'https://api.example.com/v1/public/postal-codes/85851-000', 'not tied to the store');
      reply = { status: 404, body: { error: { code: 'not_found', message: 'CEP not found' } } };
      assert.equal(await api.lookupPostalCode('00000000'), null, 'unknown CEP or older API');
      reply = { status: 503, body: { error: { code: 'unavailable', message: 'Try again later' } } };
      await assert.rejects(api.lookupPostalCode('85851000'), (error: { status: number; name: string }) => error.status === 503 && error.name === 'StorefrontError');
      reply = { status: 400, body: { error: { code: 'validation_error', message: 'Invalid CEP' } } };
      await assert.rejects(api.lookupPostalCode('123'), (error: { status: number }) => error.status === 400);

      assert.equal(api.formatBRL(129_90).replace(/\s/g, ' '), 'R$ 129,90');
      let cart = api.addToCart([], 'a');
      cart = api.addToCart(cart, 'a', 2);
      cart = api.addToCart(cart, 'b');
      assert.deepEqual(cart, [{ productId: 'a', quantity: 3 }, { productId: 'b', quantity: 1 }]);
      assert.deepEqual(api.setQuantity(cart, 'a', 0), [{ productId: 'b', quantity: 1 }]);
      api.saveCart(cart);
      assert.deepEqual(api.loadCart(), cart);
      store.set('cart:minha-loja', JSON.stringify([{ productId: 'a', quantity: -1 }, { productId: 5, quantity: 1 }, { productId: 'ok', quantity: 2 }]));
      assert.deepEqual(api.loadCart(), [{ productId: 'ok', quantity: 2 }], 'corrupted storage is filtered');
      store.set('cart:minha-loja', 'not json');
      assert.deepEqual(api.loadCart(), []);
      api.rememberOrderToken('secret');
      assert.equal(api.recallOrderToken(), 'secret');
      assert.equal(typeof api.newIdempotencyKey(), 'string');
      assert.equal(api.takesOnlinePayments({ onlinePayments: false }), false);
      assert.equal(api.takesOnlinePayments({ onlinePayments: true }), true);
      assert.equal(api.takesOnlinePayments({}), true, 'older APIs omit the field');
    } finally {
      g.fetch = originalFetch;
      delete g.localStorage;
    }
  });
});
