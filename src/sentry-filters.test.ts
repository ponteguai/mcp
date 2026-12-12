import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InvalidInputError, StorefrontApiError } from './api-client.js';
import { pathOnly, REDACTED, scrubSentryEvent, scrubString, shouldReport } from './sentry-filters.js';

describe('shouldReport', () => {
  it('ignores user errors, upstream 4xx and client disconnects', () => {
    assert.equal(shouldReport(new InvalidInputError('the store slug must be 3-40 characters')), false);
    for (const status of [400, 401, 403, 404, 429]) assert.equal(shouldReport(new StorefrontApiError(status, 'http_error', 'x')), false, String(status));
    assert.equal(shouldReport(Object.assign(new Error('aborted'), { code: 'ECONNRESET' })), false);
    assert.equal(shouldReport(Object.assign(new Error('timeout'), { name: 'AbortError' })), false);
  });

  it('reports bugs and upstream outages', () => {
    assert.equal(shouldReport(new TypeError('x is not a function')), true);
    assert.equal(shouldReport('thrown string'), true);
    for (const status of [0, 500, 502, 503]) assert.equal(shouldReport(new StorefrontApiError(status, 'x', 'y')), true, String(status));
  });
});

describe('scrubString', () => {
  it('masks bearer tokens, JWTs, provider keys, secret query parameters and opaque tokens', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123_-';
    const text = scrubString(`Authorization: Bearer abc.def-ghi123456 ${jwt} sk_live_abcdef123456 https://x.com/o?token=s3cr3t&page=2 ${'a'.repeat(40)}`);
    assert.doesNotMatch(text, /abc\.def-ghi123456|eyJ|sk_live|s3cr3t|a{32}/);
    assert.match(text, /page=2/);
  });

  it('keeps UUIDs and plain text', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    assert.equal(scrubString(`product ${id} not found`), `product ${id} not found`);
  });
});

describe('pathOnly', () => {
  it('drops the query string and fragment', () => {
    assert.equal(pathOnly('https://api.example.com/v1/public/stores/loja/products?q=maria%40x.com&tag=a#frag'), '/v1/public/stores/loja/products');
    assert.equal(pathOnly('/mcp?x=1'), '/mcp');
  });
});

describe('scrubSentryEvent', () => {
  const event = {
    message: 'failed with Bearer abcdefgh12345678',
    user: { id: '1', email: 'maria@example.com', ip_address: '10.0.0.1' },
    request: {
      method: 'POST',
      url: 'http://mcp.example.com/stores/loja/mcp?token=abc&email=maria@example.com',
      query_string: 'token=abc',
      cookies: { session: 'x' },
      data: { items: [{ productId: 'p', note: 'cliente maria' }] },
      headers: { authorization: 'Bearer abcdefgh12345678', cookie: 'a=b', 'user-agent': 'claude', 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
    },
    exception: { values: [{ type: 'Error', value: 'upstream said Bearer abcdefgh12345678', stacktrace: { frames: [{ function: 'f', vars: { args: ['maria@example.com'] } }] } }] },
    extra: { password: 'hunter2', note: 'ok' },
    tags: { 'mcp.tool': 'get_store' },
    breadcrumbs: [
      { category: 'console', message: 'maria@example.com' },
      { category: 'http', data: { url: 'https://api.example.com/v1/public/stores/loja/products?q=maria', method: 'GET', status_code: 500, 'http.query': 'q=maria' } },
    ],
  };

  it('drops bodies, cookies, query strings, the user and unlisted headers, and masks tokens', () => {
    const clean = scrubSentryEvent(event) as typeof event & { request: Record<string, unknown> };
    const json = JSON.stringify(clean);
    assert.doesNotMatch(json, /abcdefgh12345678|maria|hunter2|10\.0\.0\.1|token=|cookie|"data":\{"items"/i);
    assert.equal(clean.request.url, '/stores/loja/mcp');
    assert.deepEqual(clean.request.headers, { 'user-agent': 'claude', 'content-type': 'application/json' });
    assert.equal('user' in clean, false);
    assert.equal(clean.extra.password, REDACTED);
    assert.equal(clean.extra.note, 'ok');
    assert.deepEqual(clean.tags, { 'mcp.tool': 'get_store' });
    assert.deepEqual(clean.breadcrumbs, [
      { category: 'http', message: undefined, data: { method: 'GET', status_code: 500, url: '/v1/public/stores/loja/products' } },
    ]);
  });

  it('does not mutate the original event', () => {
    scrubSentryEvent(event);
    assert.equal(event.request.headers.authorization, 'Bearer abcdefgh12345678');
  });

  it('strips query strings from transaction spans', () => {
    const clean = scrubSentryEvent({ transaction: 'POST /mcp?x=1', spans: [{ description: 'GET https://api.example.com/v1/x?q=maria', data: { 'url.query': 'q=maria' } }] });
    assert.equal(clean.transaction, 'POST /mcp');
    assert.doesNotMatch(JSON.stringify(clean), /maria/);
  });
});
