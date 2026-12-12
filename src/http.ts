import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SLUG_PATTERN, type Config } from './config.js';
import { RateLimiter } from './rate-limit.js';
import { reportError } from './sentry.js';
import { APP_VERSION } from './version.js';

const MAX_BODY_BYTES = 256 * 1024;
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const PIPED_ROUTE = /^\/(?:stores\/([^/]+)\/)?mcp\/?$/;

type Settings = Pick<Config, 'HOST' | 'MCP_ALLOWED_ORIGINS' | 'MCP_ALLOWED_HOSTS' | 'MCP_RATE_LIMIT_PER_MINUTE' | 'TRUST_PROXY_HOPS'>;

class BodyTooLarge extends Error {}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...headers });
  response.end(payload);
}

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

function clientIp(request: IncomingMessage, trustedHops: number): string {
  if (trustedHops > 0) {
    const forwarded = String(request.headers['x-forwarded-for'] ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    // The proxies we trust append their peer: the client is the entry `trustedHops` from the end
    const entry = forwarded[forwarded.length - trustedHops];
    if (entry) return entry;
  }
  return request.socket.remoteAddress ?? 'unknown';
}

/**
 * Streamable HTTP endpoint, stateless: every request gets its own server instance, so any replica can answer it.
 * `/mcp` needs the store in each tool call; `/stores/<slug>/mcp` is tied to one store.
 */
export function createHttpServer(settings: Settings, makeServer: (defaultStore?: string) => McpServer): Server {
  const limiter = new RateLimiter(settings.MCP_RATE_LIMIT_PER_MINUTE, 60_000);
  const loopbackBound = LOOPBACK_HOSTS.includes(settings.HOST) || settings.HOST === '::1';
  const allowedHosts = settings.MCP_ALLOWED_HOSTS.length > 0 ? settings.MCP_ALLOWED_HOSTS : loopbackBound ? LOOPBACK_HOSTS : null;

  return createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      reportError(error, { method: request.method, route: request.url?.startsWith('/stores/') ? '/stores/:slug/mcp' : '/mcp' });
      if (!response.headersSent) sendJson(response, 500, rpcError(-32603, 'Internal server error'));
      else response.end();
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;

    if (path === '/health') {
      sendJson(response, 200, { status: 'ok', version: APP_VERSION });
      return;
    }
    const route = PIPED_ROUTE.exec(path);
    if (!route) {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }
    const pinned = route[1];
    if (pinned !== undefined && !SLUG_PATTERN.test(pinned)) {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }

    // DNS rebinding: a browser tab on another site must not be able to talk to a locally bound server
    const host = (request.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
    if (allowedHosts && !allowedHosts.includes(host)) {
      sendJson(response, 403, rpcError(-32000, 'Host not allowed'));
      return;
    }
    const origin = request.headers.origin;
    if (origin !== undefined && !settings.MCP_ALLOWED_ORIGINS.includes(origin)) {
      sendJson(response, 403, rpcError(-32000, 'Origin not allowed'));
      return;
    }

    const limit = limiter.consume(clientIp(request, settings.TRUST_PROXY_HOPS));
    if (!limit.allowed) {
      sendJson(response, 429, rpcError(-32000, 'Too many requests'), { 'retry-after': String(limit.retryAfterSeconds) });
      return;
    }

    if (request.method !== 'POST') {
      sendJson(response, 405, rpcError(-32000, 'Method not allowed: use POST'), { allow: 'POST' });
      return;
    }
    if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) {
      sendJson(response, 415, rpcError(-32000, 'Content-Type must be application/json'));
      return;
    }

    let body: unknown;
    try {
      body = JSON.parse(await readBody(request));
    } catch (error) {
      if (error instanceof BodyTooLarge) {
        sendJson(response, 413, rpcError(-32000, 'Request body too large'));
        request.destroy();
      } else {
        sendJson(response, 400, rpcError(-32700, 'Parse error'));
      }
      return;
    }

    const server = makeServer(pinned);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    response.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(request, response, body);
  }
}
