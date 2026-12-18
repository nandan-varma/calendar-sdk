import {
  AbortError,
  CalendarSdkError,
  NetworkError,
  ProviderError,
  mapHttpError,
} from './errors.js';
import type { ProviderId } from './provider.js';

/** Fetch-compatible function accepted by providers, the transport and @calendar-sdk/auth. */
export type FetchLike = typeof fetch;

/** HTTP methods used by calendar providers. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | (string & {});

/** Retry policy for the shared transport. */
export interface RetryOptions {
  /** Maximum retries after the first attempt. Defaults to 2. */
  maxRetries: number;
  /** Base delay before the first retry, in milliseconds. Defaults to 500. */
  initialDelayMs: number;
  /** Maximum exponential backoff delay, in milliseconds. Defaults to 5000. */
  maxDelayMs: number;
  /** Multiplier applied per retry. Defaults to 2. */
  backoffMultiplier: number;
  /** HTTP statuses retried for idempotent requests. */
  retryStatuses: number[];
  /** Upper bound for delays taken from `Retry-After`, in milliseconds. Defaults to 60000. */
  maxRetryAfterMs: number;
}

/** Default retry policy used unless a provider or transport overrides it. */
export const defaultRetryOptions: RetryOptions = {
  maxRetries: 2,
  initialDelayMs: 500,
  maxDelayMs: 5000,
  backoffMultiplier: 2,
  retryStatuses: [408, 429, 500, 502, 503, 504],
  maxRetryAfterMs: 60000,
};

/** Query parameters accepted by the transport. `undefined` entries are omitted. */
export type QueryParams = Record<string, string | number | boolean | undefined>;

/** Configuration for {@link createTransport}. */
export interface TransportConfig {
  /** Provider id attached to errors and requests. */
  provider: ProviderId;
  /** Base URL prepended to relative paths. */
  baseUrl?: string;
  /** Injectable fetch implementation. Defaults to `globalThis.fetch`. */
  fetch?: FetchLike;
  /** Extra headers sent with every request. */
  headers?: Record<string, string>;
  /** Default request timeout in milliseconds. Defaults to 30 000. */
  timeoutMs?: number;
  /** Retry overrides. */
  retry?: Partial<RetryOptions>;
}

/** A single HTTP request handled by {@link Transport}. */
export interface TransportRequest {
  /** HTTP method. Defaults to `GET`. */
  method?: HttpMethod;
  /** Absolute URL or path relative to the transport's `baseUrl`. */
  path: string;
  /** Query string parameters appended to the URL. */
  query?: QueryParams;
  /** Extra request headers. */
  headers?: Record<string, string>;
  /** Request body; objects are JSON-encoded, strings sent as-is. */
  body?: unknown;
  /** Response parsing mode. Defaults to `json`. */
  responseType?: 'json' | 'text' | 'empty';
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number;
  /** Abort the request when this signal fires. */
  signal?: AbortSignal;
  /**
   * Whether the request can safely be retried after an ambiguous failure.
   * Defaults to true for GET/HEAD/PUT/PATCH/DELETE and false for POST.
   */
  idempotent?: boolean;
}

/** A parsed HTTP response returned by {@link Transport}. */
export interface TransportResponse<T> {
  data: T;
  status: number;
  /** Lower-cased response headers. */
  headers: Record<string, string>;
  requestId?: string;
}

/** Shared retrying HTTP transport used by providers and available to custom providers. */
export interface Transport {
  request<T>(request: TransportRequest): Promise<TransportResponse<T>>;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Creates a web-standards HTTP transport with typed errors, timeouts, abort support and
 * operation-aware retries. POST requests are not retried after ambiguous failures unless
 * they are marked `idempotent` or the provider explicitly rejected them with 429/503.
 */
export function createTransport(config: TransportConfig): Transport {
  const provider = config.provider;
  const retry: RetryOptions = { ...defaultRetryOptions, ...config.retry };
  const fetchImpl: FetchLike = config.fetch ?? ((input, init) => globalThis.fetch(input, init));

  return {
    async request<T>(request: TransportRequest): Promise<TransportResponse<T>> {
      const method = (request.method ?? 'GET').toUpperCase();
      const idempotent = request.idempotent ?? isIdempotentMethod(method);
      const url = buildUrl(config.baseUrl, request.path, request.query);
      const headers = mergeHeaders(config.headers, request.headers);
      const { body, contentType } = prepareBody(request.body);
      if (contentType && !hasHeader(headers, 'content-type')) {
        headers['Content-Type'] = contentType;
      }

      const responseType = request.responseType ?? 'json';
      const timeoutMs = request.timeoutMs ?? config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

      for (let attempt = 0; ; attempt++) {
        if (request.signal?.aborted) {
          throw abortError(request.signal, provider);
        }

        try {
          return await attemptOnce<T>({
            fetchImpl,
            provider,
            method,
            url,
            headers,
            body,
            responseType,
            timeoutMs,
            signal: request.signal,
          });
        } catch (error) {
          const sdkError =
            error instanceof CalendarSdkError ? error : toNetworkError(error, provider);
          if (
            sdkError instanceof AbortError ||
            attempt >= retry.maxRetries ||
            !canRetry(sdkError, idempotent, retry)
          ) {
            throw sdkError;
          }

          const delayMs =
            sdkError.retryAfterMs !== undefined
              ? Math.min(Math.max(0, sdkError.retryAfterMs), retry.maxRetryAfterMs)
              : backoffDelay(attempt, retry);
          await sleep(delayMs, request.signal, provider);
        }
      }
    },
  };
}

interface AttemptContext {
  fetchImpl: FetchLike;
  provider: ProviderId;
  method: string;
  url: string;
  headers: Record<string, string>;
  body: BodyInit | undefined;
  responseType: 'json' | 'text' | 'empty';
  timeoutMs: number;
  signal?: AbortSignal;
}

async function attemptOnce<T>(context: AttemptContext): Promise<TransportResponse<T>> {
  const { fetchImpl, provider, method, url, headers, body, responseType, timeoutMs, signal } =
    context;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const detach = forwardAbort(signal, controller);

  try {
    let response: Response;
    try {
      response = await fetchImpl(url, { method, headers, body, signal: controller.signal });
    } catch (error) {
      if (signal?.aborted) throw abortError(signal, provider);
      if (timedOut) {
        throw new NetworkError(`Request timed out after ${timeoutMs}ms`, {
          provider,
          cause: error,
        });
      }
      if (isAbortLike(error)) {
        throw new AbortError('Request was aborted', { provider, cause: error });
      }
      throw new NetworkError(errorMessage(error, 'Network request failed'), {
        provider,
        cause: error,
      });
    }

    const responseHeaders = headersToRecord(response.headers);
    const requestId =
      responseHeaders['x-request-id'] ??
      responseHeaders['request-id'] ??
      responseHeaders['x-goog-request-id'];

    if (!response.ok) {
      let rawBody: unknown;
      try {
        rawBody = await readErrorBody(response);
      } catch {
        rawBody = undefined;
      }
      throw mapHttpError(response.status, provider, rawBody, {
        headers: responseHeaders,
        requestId,
      });
    }

    let data: T;
    try {
      data = await readSuccessBody<T>(response, responseType, provider);
    } catch (error) {
      if (error instanceof CalendarSdkError) throw error;
      if (signal?.aborted) throw abortError(signal, provider);
      if (timedOut) {
        throw new NetworkError(`Request timed out after ${timeoutMs}ms`, {
          provider,
          cause: error,
        });
      }
      throw new NetworkError(errorMessage(error, 'Failed to read the response body'), {
        provider,
        cause: error,
      });
    }

    return { data, status: response.status, headers: responseHeaders, requestId };
  } finally {
    clearTimeout(timer);
    detach();
  }
}

async function readSuccessBody<T>(
  response: Response,
  responseType: 'json' | 'text' | 'empty',
  provider: ProviderId
): Promise<T> {
  if (responseType === 'empty' || response.status === 204) return undefined as T;
  if (responseType === 'text') return (await response.text()) as unknown as T;

  const text = await response.text();
  if (text.length === 0) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new ProviderError('Provider returned invalid JSON', {
      provider,
      status: response.status,
      raw: text.slice(0, 500),
      retryable: false,
      cause: error,
    });
  }
}

async function readErrorBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('json')) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
  const text = await response.text();
  return text.length > 0 ? text : null;
}

function isIdempotentMethod(method: string): boolean {
  return method !== 'POST';
}

function canRetry(error: CalendarSdkError, idempotent: boolean, retry: RetryOptions): boolean {
  if (!error.retryable) return false;
  const status = error.status;
  let statusAllowsRetry: boolean;
  if (status === undefined) {
    statusAllowsRetry = true;
  } else {
    statusAllowsRetry = retry.retryStatuses.includes(status) || error.code === 'RATE_LIMITED';
  }
  if (!statusAllowsRetry) return false;
  if (idempotent) return true;
  // Non-idempotent writes: only retry when the provider rejected the request outright
  // (rate limit / temporarily unavailable) and did not execute it.
  return status === 429 || status === 503 || error.code === 'RATE_LIMITED';
}

function backoffDelay(attempt: number, retry: RetryOptions): number {
  const base = Math.min(
    retry.initialDelayMs * retry.backoffMultiplier ** attempt,
    retry.maxDelayMs
  );
  if (base <= 0) return 0;
  const jitter = Math.random() * 0.25 * base;
  return Math.floor(base + jitter);
}

function sleep(ms: number, signal: AbortSignal | undefined, provider: ProviderId): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError(signal, provider));
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(
        signal ? abortError(signal, provider) : new AbortError('Request was aborted', { provider })
      );
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function forwardAbort(external: AbortSignal | undefined, controller: AbortController): () => void {
  if (!external) return () => {};
  if (external.aborted) {
    controller.abort();
    return () => {};
  }
  const onAbort = () => controller.abort();
  external.addEventListener('abort', onAbort, { once: true });
  return () => external.removeEventListener('abort', onAbort);
}

function abortError(signal: AbortSignal, provider: ProviderId): AbortError {
  return new AbortError('Request was aborted', { provider, cause: signal.reason });
}

function isAbortLike(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.length > 0) return error;
  return fallback;
}

function toNetworkError(error: unknown, provider: ProviderId): NetworkError {
  return new NetworkError(errorMessage(error, 'Network request failed'), {
    provider,
    cause: error,
  });
}

function mergeHeaders(
  base: Record<string, string> | undefined,
  extra: Record<string, string> | undefined
): Record<string, string> {
  return { ...base, ...extra };
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const target = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key.toLowerCase()] = value;
  });
  return record;
}

function buildUrl(baseUrl: string | undefined, path: string, query?: QueryParams): string {
  let url: string;
  if (/^https?:\/\//i.test(path) || !baseUrl) {
    url = path;
  } else {
    url = `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
  }
  if (!query) return url;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    params.append(key, typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value));
  }
  const queryString = params.toString();
  if (!queryString) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${queryString}`;
}

function prepareBody(body: unknown): { body: BodyInit | undefined; contentType?: string } {
  if (body === undefined || body === null) return { body: undefined };
  if (typeof body === 'string') return { body };
  if (body instanceof URLSearchParams) {
    return {
      body: body.toString(),
      contentType: 'application/x-www-form-urlencoded;charset=UTF-8',
    };
  }
  if (body instanceof Uint8Array) return { body: body as unknown as BodyInit };
  if (body instanceof ArrayBuffer) return { body };
  if (typeof Blob !== 'undefined' && body instanceof Blob) return { body };
  return { body: JSON.stringify(body), contentType: 'application/json' };
}
