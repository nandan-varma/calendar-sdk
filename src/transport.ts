import { normalizeHttpError, sdkError } from './errors.js';

export interface TransportOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
  baseHeaders?: HeadersInit;
}

export interface JsonRequestOptions extends RequestInit {
  query?: Record<string, string | number | boolean | undefined>;
  provider: string;
  timeoutMs?: number;
  retries?: number;
}

export const createTransport = (options: TransportOptions = {}) => {
  const fetchImpl = options.fetch ?? fetch;
  const defaultTimeout = options.timeoutMs ?? 30_000;
  const defaultRetries = options.retries ?? 2;

  const request = async <T>(url: string, init: JsonRequestOptions): Promise<T> => {
    const finalUrl = withQuery(url, init.query);
    const retries = init.retries ?? defaultRetries;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), init.timeoutMs ?? defaultTimeout);
      try {
        const response = await fetchImpl(finalUrl, {
          ...init,
          headers: { ...options.baseHeaders, ...init.headers },
          signal: controller.signal
        });
        clearTimeout(timeout);
        if (response.ok) return parseResponse<T>(response);
        const error = await normalizeHttpError(response, init.provider);
        if (!error.retryable || attempt === retries) throw error;
        await sleep(retryDelay(response, attempt));
      } catch (error) {
        clearTimeout(timeout);
        if (error instanceof Error && error.name === 'AbortError') {
          if (attempt === retries) throw sdkError({ code: 'NETWORK_ERROR', message: 'Request timed out.', provider: init.provider, retryable: true, cause: error });
          await sleep(jitter(250 * (attempt + 1)));
          continue;
        }
        if (attempt === retries || !isTransient(error)) throw error;
        await sleep(jitter(250 * (attempt + 1)));
      }
    }
    throw sdkError({ code: 'NETWORK_ERROR', message: 'Request failed after retries.', provider: init.provider, retryable: true });
  };

  return { request };
};

export const authHeaders = (accessToken?: string): HeadersInit => {
  if (!accessToken) throw sdkError({ code: 'AUTH_REQUIRED', message: 'Missing access token.' });
  return { authorization: `Bearer ${accessToken}` };
};

export const jsonHeaders: HeadersInit = { accept: 'application/json', 'content-type': 'application/json' };

const withQuery = (url: string, query?: Record<string, string | number | boolean | undefined>): string => {
  if (!query) return url;
  const u = new URL(url);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) u.searchParams.set(key, String(value));
  }
  return u.toString();
};

const parseResponse = async <T>(response: Response): Promise<T> => {
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  const contentType = response.headers.get('content-type') ?? '';
  return (contentType.includes('json') ? JSON.parse(text) : text) as T;
};

const retryDelay = (response: Response, attempt: number): number => {
  const retryAfter = response.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (!Number.isNaN(seconds)) return seconds * 1000;
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  }
  return jitter(300 * 2 ** attempt);
};

const jitter = (ms: number): number => ms + Math.floor(Math.random() * 100);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const isTransient = (error: unknown): boolean => error instanceof TypeError;
