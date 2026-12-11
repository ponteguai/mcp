import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { InvalidInputError, StorefrontApi, StorefrontApiError } from './api-client.js';
import { FakeStorefrontApi, PRODUCT_A } from './testing/fake-api.js';

describe('StorefrontApi', () => {
  const fake = new FakeStorefrontApi();
  let api: StorefrontApi;
  before(async () => {
    await fake.start();
    api = new StorefrontApi(fake.baseUrl, 1_000);
  });
  after(() => fake.stop());
  beforeEach(() => {
    fake.requests = [];
  });

  it('builds the documented requests', async () => {
    assert.equal((await api.resolveStore('minha-loja')).name, 'Minha Loja');
    assert.deepEqual(await api.listProducts('minha-loja', { query: 'cabo & usb', limit: 10, offset: 20 }), [PRODUCT_A]);
    await api.getProduct('minha-loja', PRODUCT_A.id);
    const quote = await api.quote('minha-loja', [{ productId: PRODUCT_A.id, quantity: 3 }]);
    assert.equal(quote.totalCents, 7_650);

    assert.deepEqual(
      fake.requests.map((request) => `${request.method} ${request.url}`),
      [
        'GET /v1/public/stores/minha-loja',
        'GET /v1/public/stores/minha-loja/products?limit=10&offset=20&q=cabo+%26+usb',
        `GET /v1/public/stores/minha-loja/products/${PRODUCT_A.id}`,
        'POST /v1/public/stores/minha-loja/quote',
      ],
    );
    assert.deepEqual(fake.requests[3]!.body, { items: [{ productId: PRODUCT_A.id, quantity: 3 }] });
  });

  it('reads the total of a product list from X-Total-Count, and degrades to null when it is missing or garbage', async () => {
    assert.deepEqual(await api.listProductsPage('minha-loja', { limit: 1 }), { items: [PRODUCT_A], total: 137 });
    for (const header of [null, 'lots', '-3', '1.5', '']) {
      fake.totalCount = header;
      assert.deepEqual(await api.listProductsPage('minha-loja'), { items: [PRODUCT_A], total: null }, String(header));
    }
    fake.totalCount = '0';
    assert.equal((await api.listProductsPage('minha-loja')).total, 0);
    fake.totalCount = '137';
  });

  it('filters products by brand and tags (repeated tag params) and reads the facets', async () => {
    assert.deepEqual(await api.listProducts('minha-loja', { query: 'acme', brand: 'ACME', tags: ['cabos', 'USB-C'] }), [PRODUCT_A]);
    assert.deepEqual(await api.listProductsPage('minha-loja', { brand: 'Outra' }), { items: [], total: 0 });
    assert.deepEqual(await api.facets('minha-loja'), { brands: [{ name: 'Acme', productCount: 1 }], tags: [{ name: 'cabos', productCount: 1 }, { name: 'usb-c', productCount: 1 }] });
    assert.deepEqual(
      fake.requests.map((request) => request.url),
      ['/v1/public/stores/minha-loja/products?q=acme&brand=ACME&tag=cabos&tag=USB-C', '/v1/public/stores/minha-loja/products?brand=Outra', '/v1/public/stores/minha-loja/facets'],
    );
    await assert.rejects(api.facets('../x'), InvalidInputError);
    await assert.rejects(api.facets('outra-loja'), (error: unknown) => error instanceof StorefrontApiError && error.status === 404);
  });

  it('refuses input that could change where a request goes, without sending anything', async () => {
    for (const slug of ['../admin', 'a/b', 'Loja', 'a', 'x?y=1', 'loja%2f..', '', 'a'.repeat(50)]) {
      await assert.rejects(api.listProducts(slug), InvalidInputError, slug);
    }
    await assert.rejects(api.getProduct('minha-loja', '../../internal'), InvalidInputError);
    await assert.rejects(api.getProduct('minha-loja', 'not-a-uuid'), InvalidInputError);
    assert.equal(fake.requests.length, 0);
  });

  it('maps API errors to messages the model can use', async () => {
    await assert.rejects(api.getProduct('minha-loja', '22222222-2222-4222-8222-222222222222'), (error: unknown) => {
      assert.ok(error instanceof StorefrontApiError);
      assert.deepEqual([error.status, error.code, error.message], [404, 'not_found', 'Product not found']);
      return true;
    });
    await assert.rejects(api.quote('minha-loja', [{ productId: '22222222-2222-4222-8222-222222222222', quantity: 1 }]), (error: unknown) => error instanceof StorefrontApiError && error.status === 400);
  });

  it('survives a non-JSON error body, an empty success body and an unreachable API', async () => {
    fake.next = (_request, response) => {
      response.writeHead(502, { 'content-type': 'text/html' });
      response.end('<html>Bad gateway</html>');
    };
    await assert.rejects(api.resolveStore('minha-loja'), (error: unknown) => error instanceof StorefrontApiError && error.status === 502 && error.code === 'http_error');

    fake.next = (_request, response) => {
      response.writeHead(200);
      response.end();
    };
    await assert.rejects(api.resolveStore('minha-loja'), (error: unknown) => error instanceof StorefrontApiError && error.code === 'invalid_response');

    await assert.rejects(new StorefrontApi('http://127.0.0.1:1', 500).resolveStore('minha-loja'), (error: unknown) => error instanceof StorefrontApiError && error.status === 0 && error.code === 'unreachable');
  });

  it('does not follow redirects, gives up on slow servers and caps huge responses', async () => {
    fake.next = (_request, response) => {
      response.writeHead(302, { location: 'http://127.0.0.1:1/steal' });
      response.end();
    };
    await assert.rejects(api.resolveStore('minha-loja'), (error: unknown) => error instanceof StorefrontApiError && error.code === 'unreachable');

    fake.next = () => undefined; // never answers
    await assert.rejects(new StorefrontApi(fake.baseUrl, 150).resolveStore('minha-loja'), (error: unknown) => error instanceof StorefrontApiError && error.code === 'unreachable');

    fake.next = (_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ filler: 'x'.repeat(3 * 1024 * 1024) }));
    };
    await assert.rejects(api.resolveStore('minha-loja'), (error: unknown) => error instanceof StorefrontApiError && error.code === 'response_too_large');
  });
});
