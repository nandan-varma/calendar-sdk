import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AbortError,
  CalendarSdkError,
  NetworkError,
  ProviderError,
  RateLimitError,
  createTransport,
} from '@calendar-sdk/core';
import type { FetchLike, RetryOptions } from '@calendar-sdk/core';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function fakeFetch(
  handler: (call: Call, init: RequestInit | undefined) => Response | Promise<Response>
): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const call: Call = {
      url: typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers,
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    return handler(call, init);
  };
  return { fetch: impl as unknown as FetchLike, calls };
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const fastRetry: Partial<RetryOptions> = { initialDelayMs: 0, maxDelayMs: 0 };

afterEach(() => {
  vi.useRealTimers();
});

describe('createTransport', () => {
  it('builds URLs, query strings, auth headers and parses JSON', async () => {
    const { fetch, calls } = fakeFetch(() => json({ ok: true }, 200, { 'x-request-id': 'rid-1' }));
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example/v1/',
      fetch,
      headers: { 'X-App': 'test' },
    });
    const response = await transport.request<{ ok: boolean }>({
      path: '/items',
      query: { q: 'a b', maxResults: 5, showHidden: false, skip: undefined },
      headers: { Authorization: 'Bearer tok' },
    });
    expect(response.data).toEqual({ ok: true });
    expect(response.status).toBe(200);
    expect(response.requestId).toBe('rid-1');
    const url = new URL(calls[0]!.url);
    expect(url.origin + url.pathname).toBe('https://api.example/v1/items');
    expect(url.searchParams.get('q')).toBe('a b');
    expect(url.searchParams.get('maxResults')).toBe('5');
    expect(url.searchParams.get('showHidden')).toBe('false');
    expect(url.searchParams.has('skip')).toBe(false);
    expect(calls[0]!.headers['x-app']).toBe('test');
    expect(calls[0]!.headers.authorization).toBe('Bearer tok');
    expect(calls[0]!.headers['user-agent']).toBeUndefined();
  });

  it('supports absolute paths and preserves existing query parameters', async () => {
    const { fetch, calls } = fakeFetch(() => json({ value: [] }));
    const transport = createTransport({ provider: 'microsoft', fetch });
    await transport.request({
      path: 'https://graph.microsoft.com/v1.0/me/events?$skiptoken=abc',
      query: { extra: '1' },
    });
    expect(calls[0]!.url).toBe('https://graph.microsoft.com/v1.0/me/events?$skiptoken=abc&extra=1');
  });

  it('serialises JSON objects, form bodies, strings and text responses', async () => {
    const { fetch, calls } = fakeFetch((call) => {
      if (call.headers['content-type']?.includes('application/json'))
        return json({ received: true });
      return new Response('<xml>ok</xml>', {
        status: 200,
        headers: { 'content-type': 'text/xml' },
      });
    });
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
    });
    await transport.request({ method: 'POST', path: '/json', body: { title: 'Coffee' } });
    expect(calls[0]!.body).toBe(JSON.stringify({ title: 'Coffee' }));
    expect(calls[0]!.headers['content-type']).toBe('application/json');

    const form = new URLSearchParams({ a: '1', b: '2' });
    const text = await transport.request<string>({
      method: 'POST',
      path: '/form',
      body: form,
      responseType: 'text',
    });
    expect(calls[1]!.body).toBe('a=1&b=2');
    expect(calls[1]!.headers['content-type']).toContain('application/x-www-form-urlencoded');
    expect(text.data).toBe('<xml>ok</xml>');

    await transport.request({
      method: 'PUT',
      path: '/string',
      body: 'raw-body',
      responseType: 'text',
    });
    expect(calls[2]!.body).toBe('raw-body');
    expect(calls[2]!.headers['content-type']).toBeUndefined();
  });

  it('returns undefined for 204 responses and empty JSON bodies', async () => {
    const { fetch } = fakeFetch((call) => {
      if (call.url.endsWith('/empty')) return new Response(null, { status: 204 });
      return new Response('', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
    });
    await expect(transport.request({ path: '/empty' })).resolves.toMatchObject({
      data: undefined,
      status: 204,
    });
    await expect(transport.request({ path: '/blank' })).resolves.toMatchObject({
      data: undefined,
      status: 200,
    });
    await expect(
      transport.request({ path: '/empty', responseType: 'empty' })
    ).resolves.toMatchObject({ data: undefined });
  });

  it('throws a typed ProviderError on invalid JSON', async () => {
    const { fetch } = fakeFetch(
      () =>
        new Response('<html>oops</html>', { status: 200, headers: { 'content-type': 'text/html' } })
    );
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
    });
    await expect(transport.request({ path: '/bad' })).rejects.toMatchObject({
      name: 'ProviderError',
      code: 'PROVIDER_ERROR',
      retryable: false,
      status: 200,
    });
  });

  it('maps HTTP errors with Retry-After metadata and never retries non-retryable errors', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({ error: { message: 'Too many requests' } }, 429, { 'retry-after': '2' })
    );
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
      retry: { maxRetries: 0 },
    });
    const error = await transport.request({ path: '/items' }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).status).toBe(429);
    expect((error as RateLimitError).retryable).toBe(true);
    expect((error as RateLimitError).retryAfterMs).toBe(2000);
    expect(calls).toHaveLength(1);

    const { fetch: fetch404 } = fakeFetch(() => json({ error: { message: 'Not Found' } }, 404));
    const t404 = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch: fetch404,
    });
    await expect(t404.request({ path: '/missing' })).rejects.toMatchObject({
      name: 'NotFoundError',
      status: 404,
      retryable: false,
    });
  });

  it('retries idempotent GET on 5xx/429/network errors with backoff', async () => {
    let attempt = 0;
    const { fetch, calls } = fakeFetch(() => {
      attempt += 1;
      if (attempt === 1) return json({ error: { message: 'Backend Error' } }, 500);
      if (attempt === 2)
        return json({ error: { message: 'Too Many Requests' } }, 429, { 'retry-after': '0' });
      if (attempt === 3) throw new TypeError('fetch failed');
      return json({ items: ['ok'] });
    });
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
      retry: { ...fastRetry, maxRetries: 3 },
    });
    const response = await transport.request<{ items: string[] }>({ path: '/items' });
    expect(response.data).toEqual({ items: ['ok'] });
    expect(calls).toHaveLength(4);
  });

  it('honours Retry-After delays', async () => {
    vi.useFakeTimers();
    let attempt = 0;
    const { fetch, calls } = fakeFetch(() => {
      attempt += 1;
      if (attempt === 1)
        return json({ error: { message: 'Rate limited' } }, 429, { 'retry-after': '1' });
      return json({ ok: true });
    });
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
      retry: { maxRetries: 1, initialDelayMs: 10, maxDelayMs: 20 },
    });
    const pending = transport.request({ path: '/items' });
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toMatchObject({ data: { ok: true } });
    expect(calls).toHaveLength(2);
  });

  it('does not retry POST after ambiguous 5xx or network failures', async () => {
    const { fetch, calls } = fakeFetch(() => json({ error: { message: 'Backend Error' } }, 500));
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
      retry: { ...fastRetry, maxRetries: 3 },
    });
    await expect(
      transport.request({ method: 'POST', path: '/events', body: {} })
    ).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(1);

    const { fetch: netFetch, calls: netCalls } = fakeFetch(() => {
      throw new TypeError('network down');
    });
    const netTransport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch: netFetch,
      retry: { ...fastRetry, maxRetries: 3 },
    });
    await expect(
      netTransport.request({ method: 'POST', path: '/events', body: {} })
    ).rejects.toBeInstanceOf(NetworkError);
    expect(netCalls).toHaveLength(1);
  });

  it('retries POST on pre-send 429/503 and when marked idempotent', async () => {
    for (const status of [429, 503]) {
      let attempt = 0;
      const { fetch, calls } = fakeFetch(() => {
        attempt += 1;
        if (attempt === 1)
          return json({ error: { message: 'Slow down' } }, status, { 'retry-after': '0' });
        return json({ id: 'created' }, 200);
      });
      const transport = createTransport({
        provider: 'google',
        baseUrl: 'https://api.example',
        fetch,
        retry: { ...fastRetry, maxRetries: 1 },
      });
      await expect(
        transport.request({ method: 'POST', path: '/events', body: {} })
      ).resolves.toMatchObject({
        data: { id: 'created' },
      });
      expect(calls).toHaveLength(2);
    }

    let retries = 0;
    const { fetch, calls } = fakeFetch(() => {
      retries += 1;
      if (retries === 1) return json({ error: { message: 'Backend Error' } }, 500);
      return json({ ok: true });
    });
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
      retry: { ...fastRetry, maxRetries: 1 },
    });
    await expect(
      transport.request({ method: 'POST', path: '/freeBusy', body: {}, idempotent: true })
    ).resolves.toMatchObject({ data: { ok: true } });
    expect(calls).toHaveLength(2);
  });

  it('retries idempotent writes such as PUT and PATCH', async () => {
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      let attempt = 0;
      const { fetch, calls } = fakeFetch(() => {
        attempt += 1;
        if (attempt === 1) return json({ error: { message: 'Backend Error' } }, 500);
        return json({ ok: true });
      });
      const transport = createTransport({
        provider: 'google',
        baseUrl: 'https://api.example',
        fetch,
        retry: { ...fastRetry, maxRetries: 1 },
      });
      await transport.request({
        method,
        path: '/item/1',
        body: method === 'DELETE' ? undefined : {},
      });
      expect(calls).toHaveLength(2);
    }
  });

  it('stops retrying after maxRetries and exposes the last typed error', async () => {
    const { fetch, calls } = fakeFetch(() => json({ error: { message: 'Backend Error' } }, 500));
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
      retry: { ...fastRetry, maxRetries: 2 },
    });
    await expect(transport.request({ path: '/items' })).rejects.toMatchObject({
      name: 'ProviderError',
      status: 500,
    });
    expect(calls).toHaveLength(3);
  });

  it('does not retry when the status is not in retryStatuses', async () => {
    const { fetch, calls } = fakeFetch(() => json({ error: { message: 'Backend Error' } }, 500));
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
      retry: { ...fastRetry, maxRetries: 2, retryStatuses: [503] },
    });
    await expect(transport.request({ path: '/items' })).rejects.toBeInstanceOf(CalendarSdkError);
    expect(calls).toHaveLength(1);
  });

  it('wraps fetch failures in NetworkError and supports timeouts', async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError('DNS lookup failed');
    });
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
      retry: { ...fastRetry, maxRetries: 0 },
    });
    const error = await transport.request({ path: '/items' }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).retryable).toBe(true);
    expect((error as NetworkError).cause).toBeInstanceOf(TypeError);
    expect((error as NetworkError).message).toBe('DNS lookup failed');

    vi.useFakeTimers();
    const hanging = fakeFetch((_call, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError'))
        );
      });
    });
    const timeoutTransport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch: hanging.fetch,
      retry: { maxRetries: 0 },
      timeoutMs: 50,
    });
    const timeoutPromise = timeoutTransport.request({ path: '/slow' }).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(60);
    const timeoutError = await timeoutPromise;
    expect(timeoutError).toBeInstanceOf(NetworkError);
    expect((timeoutError as NetworkError).message).toMatch(/timed out after 50ms/);
  });

  it('supports AbortSignal before and during a request without retrying', async () => {
    const { fetch, calls } = fakeFetch(() => json({ ok: true }));
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
    });
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      transport.request({ path: '/items', signal: preAborted.signal })
    ).rejects.toMatchObject({
      name: 'AbortError',
      code: 'ABORTED',
      retryable: false,
    });
    expect(calls).toHaveLength(0);

    const controller = new AbortController();
    const inFlight = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch: fakeFetch((_call, init) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError'))
          );
          queueMicrotask(() => controller.abort());
        });
      }).fetch,
      retry: { ...fastRetry, maxRetries: 2 },
    });
    await expect(
      inFlight.request({ path: '/items', signal: controller.signal })
    ).rejects.toBeInstanceOf(AbortError);
  });

  it('does not sleep through a retry when aborted while waiting', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const { fetch, calls } = fakeFetch(() =>
      json({ error: { message: 'Rate limited' } }, 429, { 'retry-after': '5' })
    );
    const transport = createTransport({
      provider: 'google',
      baseUrl: 'https://api.example',
      fetch,
      retry: { maxRetries: 2, initialDelayMs: 1000, maxDelayMs: 2000 },
    });
    const pending = transport
      .request({ path: '/items', signal: controller.signal })
      .catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    const error = await pending;
    expect(error).toBeInstanceOf(AbortError);
    expect(calls).toHaveLength(1);
  });
});
