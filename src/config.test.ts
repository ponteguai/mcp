import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('needs the API URL and applies defaults', () => {
    assert.throws(() => loadConfig({}), /STOREFRONT_API_URL/);
    const config = loadConfig({ STOREFRONT_API_URL: 'https://api.example.com/' });
    assert.equal(config.STOREFRONT_API_URL, 'https://api.example.com');
    assert.deepEqual([config.PORT, config.HOST, config.STORE_SLUG, config.MCP_RATE_LIMIT_PER_MINUTE], [3100, '127.0.0.1', undefined, 120]);
    assert.deepEqual(config.MCP_ALLOWED_ORIGINS, []);
  });

  it('validates values, and treats empty ones as unset', () => {
    const base = { STOREFRONT_API_URL: 'http://localhost:3001' };
    assert.throws(() => loadConfig({ STOREFRONT_API_URL: 'ftp://x.com' }), /STOREFRONT_API_URL/);
    assert.throws(() => loadConfig({ ...base, STORE_SLUG: 'Not Valid' }), /STORE_SLUG/);
    assert.throws(() => loadConfig({ ...base, PORT: '70000' }), /PORT/);
    const config = loadConfig({ ...base, STORE_SLUG: '', PORT: '', MCP_ALLOWED_ORIGINS: ' https://a.com , https://b.com ,', MCP_ALLOWED_HOSTS: 'MCP.Example.com' });
    assert.equal(config.STORE_SLUG, undefined);
    assert.equal(config.PORT, 3100);
    assert.deepEqual(config.MCP_ALLOWED_ORIGINS, ['https://a.com', 'https://b.com']);
    assert.deepEqual(config.MCP_ALLOWED_HOSTS, ['mcp.example.com']);
  });
});
