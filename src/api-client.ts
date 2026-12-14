import { SLUG_PATTERN } from './config.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
/** API version prefix: the contract this server was written against. */
const V1 = '/v1';

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  /** Null when not set; older deployments may omit it (treat missing as null) */
  brand?: string | null;
  /** Lowercase; older deployments may omit it (treat missing as []) */
  tags?: string[];
  imageUrls: string[];
  priceCents: number;
  currency: 'BRL';
}

export interface FacetCount {
  name: string;
  productCount: number;
}

/** Brands and tags of the published products, most used first. */
export interface Facets {
  brands: FacetCount[];
  tags: FacetCount[];
}

export interface ProductListOptions {
  /** Matches the product name or brand */
  query?: string;
  /** Whole brand name, case-insensitive */
  brand?: string;
  /** Every tag is required (at most 5) */
  tags?: string[];
  limit?: number;
  offset?: number;
}

export interface Quote {
  lines: { productId: string; name: string; quantity: number; unitPriceCents: number; lineTotalCents: number }[];
  totalCents: number;
  currency: 'BRL';
}

export interface Storefront {
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  /** `#rrggbb` */
  primaryColor: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  customDomain: string | null;
  redirectToSlug: string | null;
  /** The store's own frontend (its main address). Set: the Ponteguai storefront does not render this store; older APIs omit it. */
  externalFrontendUrl?: string | null;
  /** The store's payment gateway uses a sandbox key: orders are test orders and no real payment happens. Show a visible "test mode" notice. */
  testMode: boolean;
  /** The store takes payments online. False: no payment link; the page labels the button "Fazer pedido" and the store arranges the payment. Older APIs omit it (treat as true). */
  onlinePayments?: boolean;
  /** Design tokens chosen by the owner (see the API docs: StoreTheme), or null for the default look */
  theme: unknown;
  /** Home banners that are showing now, in order (the owner edits them in the dashboard). Older APIs omit it. */
  banners?: StoreBanner[];
}

/** A home banner: draw `imageUrl` (wide screens) or `mobileImageUrl` (phones) as a cover image, with the text and button over it. */
export interface StoreBanner {
  id: string;
  imageUrl: string;
  mobileImageUrl: string | null;
  alt: string;
  title: string | null;
  text: string | null;
  ctaLabel: string | null;
  /** An https address, or a page of the store such as `/perfumes`; null: not clickable. */
  link: string | null;
  tone: 'dark' | 'light';
  position: 'left' | 'right';
}

/** The API answered with an error, or could not be reached (status 0). The message is safe to show to the AI. */
export class StorefrontApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'StorefrontApiError';
  }
}

export class InvalidInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidInputError';
  }
}

export function assertSlug(value: unknown): string {
  if (typeof value !== 'string' || !SLUG_PATTERN.test(value)) throw new InvalidInputError('the store slug must be 3-40 characters: lowercase letters, digits and hyphens');
  return value;
}

export function assertUuid(value: unknown, name: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) throw new InvalidInputError(`${name} must be a UUID`);
  return value;
}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new StorefrontApiError(502, 'response_too_large', 'The storefront API response is too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Thin client of the storefront public API. It only ever talks to the configured base URL, and everything that ends up
 * in a path is validated first, so tool input cannot redirect a request anywhere else.
 */
export class StorefrontApi {
  constructor(
    readonly baseUrl: string,
    private readonly timeoutMs = 10_000,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async resolveStore(slug: string): Promise<Storefront> {
    return this.request<Storefront>(`${V1}/public/stores/${assertSlug(slug)}`);
  }

  async listProducts(slug: string, options: ProductListOptions = {}): Promise<Product[]> {
    return (await this.listProductsPage(slug, options)).items;
  }

  /** One page plus the total of matching products (`X-Total-Count`; null when the API did not send it). */
  async listProductsPage(slug: string, options: ProductListOptions = {}): Promise<{ items: Product[]; total: number | null }> {
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.set('limit', String(options.limit));
    if (options.offset !== undefined) params.set('offset', String(options.offset));
    if (options.query) params.set('q', options.query);
    if (options.brand) params.set('brand', options.brand);
    for (const tag of options.tags ?? []) params.append('tag', tag);
    const query = params.toString();
    const { body, headers } = await this.requestWithHeaders<Product[]>(`${V1}/public/stores/${assertSlug(slug)}/products${query ? `?${query}` : ''}`);
    const raw = headers.get('x-total-count');
    return { items: body, total: raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : null };
  }

  async getProduct(slug: string, productId: string): Promise<Product> {
    return this.request<Product>(`${V1}/public/stores/${assertSlug(slug)}/products/${assertUuid(productId, 'productId')}`);
  }

  async facets(slug: string): Promise<Facets> {
    return this.request<Facets>(`${V1}/public/stores/${assertSlug(slug)}/facets`);
  }

  async quote(slug: string, items: { productId: string; quantity: number }[]): Promise<Quote> {
    return this.request<Quote>(`${V1}/public/stores/${assertSlug(slug)}/quote`, { method: 'POST', body: JSON.stringify({ items }) });
  }

  async openApi(): Promise<unknown> {
    return this.request<unknown>(`${V1}/public/openapi.json`);
  }

  private async request<T>(path: string, init: { method?: string; body?: string } = {}): Promise<T> {
    return (await this.requestWithHeaders<T>(path, init)).body;
  }

  private async requestWithHeaders<T>(path: string, init: { method?: string; body?: string } = {}): Promise<{ body: T; headers: Headers }> {
    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: init.method ?? 'GET',
        headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
        body: init.body,
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      text = await readCapped(response, MAX_RESPONSE_BYTES);
    } catch (error) {
      if (error instanceof StorefrontApiError) throw error;
      throw new StorefrontApiError(0, 'unreachable', 'Could not reach the storefront API');
    }

    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // handled below
    }

    if (!response.ok) {
      const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
      const code = typeof error?.code === 'string' ? error.code : 'http_error';
      const message = typeof error?.message === 'string' ? error.message : `The storefront API answered ${response.status}`;
      throw new StorefrontApiError(response.status, code, message);
    }
    if (body === null) throw new StorefrontApiError(502, 'invalid_response', 'The storefront API returned an unexpected response');
    return { body: body as T, headers: response.headers };
  }
}
