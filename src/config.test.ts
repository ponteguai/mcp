import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig, loadSentrySettings } from './config.js';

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

  it('reads the Sentry variables: disabled without a DSN, defaults when empty', () => {
    const base = { STOREFRONT_API_URL: 'http://localhost:3001' };
    const config = loadConfig({ ...base, SENTRY_DSN: '', SENTRY_ENVIRONMENT: '', SENTRY_SAMPLE_RATE: '', SENTRY_TRACES_SAMPLE_RATE: '' });
    assert.deepEqual([config.SENTRY_DSN, config.SENTRY_ENVIRONMENT, config.SENTRY_SAMPLE_RATE, config.SENTRY_TRACES_SAMPLE_RATE], [undefined, undefined, 1, 0]);
    assert.equal(loadSentrySettings({}), null);
    assert.equal(loadSentrySettings({ SENTRY_DSN: '', SENTRY_ENVIRONMENT: 'production' }), null);
  });

  it('builds the Sentry settings, with the environment falling back to NODE_ENV', () => {
    const dsn = 'https://key@o1.ingest.sentry.io/2';
    assert.deepEqual(loadSentrySettings({ SENTRY_DSN: dsn, SENTRY_SAMPLE_RATE: '0.25', SENTRY_TRACES_SAMPLE_RATE: '0.1', NODE_ENV: 'staging' }), {
      dsn,
      environment: 'staging',
      sampleRate: 0.25,
      tracesSampleRate: 0.1,
    });
    assert.equal(loadSentrySettings({ SENTRY_DSN: dsn })?.environment, 'production');
    assert.equal(loadSentrySettings({ SENTRY_DSN: dsn, SENTRY_ENVIRONMENT: 'prod-eu', NODE_ENV: 'production' })?.environment, 'prod-eu');
  });

  it('rejects an invalid DSN or sample rate', () => {
    const base = { STOREFRONT_API_URL: 'http://localhost:3001' };
    assert.throws(() => loadConfig({ ...base, SENTRY_DSN: 'not a url' }), /SENTRY_DSN/);
    assert.throws(() => loadConfig({ ...base, SENTRY_SAMPLE_RATE: '1.5' }), /SENTRY_SAMPLE_RATE/);
    assert.throws(() => loadConfig({ ...base, SENTRY_TRACES_SAMPLE_RATE: '-1' }), /SENTRY_TRACES_SAMPLE_RATE/);
    assert.throws(() => loadSentrySettings({ SENTRY_SAMPLE_RATE: 'abc' }), /SENTRY_SAMPLE_RATE/);
  });
});
