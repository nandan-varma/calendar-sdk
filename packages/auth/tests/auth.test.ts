import { describe, expect, it } from 'vitest';
import { AuthenticationError, ProviderError, ValidationError } from '@calendar-sdk/core';
import type { FetchLike } from '@calendar-sdk/core';
import {
  createAuthorizationUrl,
  createState,
  exchangeCode,
  isTokenExpired,
  refreshAccessToken,
  revokeToken,
  verifyState,
} from '@calendar-sdk/auth';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

function fakeFetch(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn: FetchLike = async (input, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const call: Call = {
      url: typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers,
      body: typeof init?.body === 'string' ? init.body : String(init?.body ?? ''),
    };
    calls.push(call);
    return handler(call);
  };
  return { fetch: fn, calls };
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const GOOGLE_TOKEN = {
  access_token: 'ya29.new-token',
  refresh_token: '1//refresh-token',
  expires_in: 3600,
  token_type: 'Bearer',
  scope: 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/calendar.events',
};

describe('createAuthorizationUrl', () => {
  it('builds a Google authorization URL with offline access by default', () => {
    const url = new URL(
      createAuthorizationUrl({
        provider: 'google',
        clientId: 'client-1',
        redirectUri: 'https://app.example.com/oauth/callback',
        scopes: ['https://www.googleapis.com/auth/calendar', 'openid'],
        state: 'state-123',
        prompt: 'consent',
        loginHint: 'ada@example.com',
      })
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe('client-1');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example.com/oauth/callback');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/calendar openid');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('state')).toBe('state-123');
    expect(url.searchParams.get('login_hint')).toBe('ada@example.com');

    const online = new URL(
      createAuthorizationUrl({
        provider: 'google',
        clientId: 'client-1',
        redirectUri: 'https://app.example.com/cb',
        scopes: ['openid'],
        accessType: 'online',
      })
    );
    expect(online.searchParams.get('access_type')).toBe('online');
  });

  it('builds a Microsoft authorization URL for the configured tenant', () => {
    const url = new URL(
      createAuthorizationUrl({
        provider: 'microsoft',
        clientId: 'client-2',
        redirectUri: 'https://app.example.com/oauth/callback',
        scopes: ['offline_access', 'Calendars.ReadWrite'],
        state: 'abc',
        tenantId: 'contoso.onmicrosoft.com',
      })
    );
    expect(url.origin + url.pathname).toBe(
      'https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/authorize'
    );
    expect(url.searchParams.get('scope')).toBe('offline_access Calendars.ReadWrite');
    expect(url.searchParams.get('response_mode')).toBe('query');
    expect(url.searchParams.get('state')).toBe('abc');
    expect(url.searchParams.get('access_type')).toBeNull();

    const defaultTenant = new URL(
      createAuthorizationUrl({
        provider: 'microsoft',
        clientId: 'client-2',
        redirectUri: 'https://app.example.com/cb',
        scopes: ['offline_access'],
      })
    );
    expect(defaultTenant.pathname).toBe('/common/oauth2/v2.0/authorize');
  });

  it('validates inputs', () => {
    expect(() =>
      createAuthorizationUrl({
        provider: 'google',
        clientId: '',
        redirectUri: 'https://x',
        scopes: ['a'],
      })
    ).toThrow(ValidationError);
    expect(() =>
      createAuthorizationUrl({ provider: 'google', clientId: 'c', redirectUri: '', scopes: ['a'] })
    ).toThrow(ValidationError);
    expect(() =>
      createAuthorizationUrl({
        provider: 'google',
        clientId: 'c',
        redirectUri: 'https://x',
        scopes: [],
      })
    ).toThrow(ValidationError);
  });
});

describe('exchangeCode', () => {
  it('exchanges a code for tokens and computes expiry and scopes', async () => {
    const before = Date.now();
    const { fetch, calls } = fakeFetch(() => json(GOOGLE_TOKEN));
    const tokens = await exchangeCode(
      {
        provider: 'google',
        clientId: 'client-1',
        clientSecret: 'secret-1',
        redirectUri: 'https://app.example.com/callback',
        fetch,
      },
      'auth-code-123'
    );
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/token');
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.headers['content-type']).toContain('application/x-www-form-urlencoded');
    const body = new URLSearchParams(calls[0]!.body);
    expect(body.get('code')).toBe('auth-code-123');
    expect(body.get('client_id')).toBe('client-1');
    expect(body.get('client_secret')).toBe('secret-1');
    expect(body.get('redirect_uri')).toBe('https://app.example.com/callback');
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(tokens).toMatchObject({
      accessToken: 'ya29.new-token',
      refreshToken: '1//refresh-token',
      tokenType: 'Bearer',
      scopes: [
        'https://www.googleapis.com/auth/calendar',
        'https://www.googleapis.com/auth/calendar.events',
      ],
      raw: GOOGLE_TOKEN,
    });
    expect(tokens.expiresAt).toBeInstanceOf(Date);
    expect(tokens.expiresAt!.getTime()).toBeGreaterThanOrEqual(before + 3600 * 1000);
    expect(tokens.expiresAt!.getTime()).toBeLessThan(Date.now() + 3601 * 1000);
  });

  it('uses the Microsoft tenant token endpoint and omits empty client_secret', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({
        access_token: 'ms-token',
        expires_in: 1800,
        token_type: 'Bearer',
        scope: 'Calendars.ReadWrite',
      })
    );
    const tokens = await exchangeCode(
      {
        provider: 'microsoft',
        clientId: 'client-2',
        redirectUri: 'https://app.example.com/callback',
        tenantId: 'contoso',
        fetch,
      },
      'code-2'
    );
    expect(calls[0]!.url).toBe('https://login.microsoftonline.com/contoso/oauth2/v2.0/token');
    expect(new URLSearchParams(calls[0]!.body).has('client_secret')).toBe(false);
    expect(tokens.accessToken).toBe('ms-token');
    expect(tokens.refreshToken).toBeUndefined();
    expect(tokens.scopes).toEqual(['Calendars.ReadWrite']);
  });

  it('validates input and maps OAuth errors to typed errors', async () => {
    await expect(
      exchangeCode({ provider: 'google', clientId: 'c', redirectUri: 'https://x' }, '')
    ).rejects.toBeInstanceOf(ValidationError);
    const { fetch } = fakeFetch(() =>
      json(
        { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' },
        400,
        { 'content-type': 'application/json' }
      )
    );
    const error = await exchangeCode(
      { provider: 'google', clientId: 'c', redirectUri: 'https://x', fetch },
      'expired-code'
    ).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(AuthenticationError);
    expect(error).toMatchObject({
      code: 'AUTH_EXPIRED',
      provider: 'google',
      status: 400,
      providerErrorCode: 'invalid_grant',
      message: 'Token has been expired or revoked.',
    });
  });

  it('wraps network failures and malformed responses', async () => {
    const { fetch: netFetch } = fakeFetch(() => {
      throw new TypeError('socket hang up');
    });
    const netError = await exchangeCode(
      { provider: 'google', clientId: 'c', redirectUri: 'https://x', fetch: netFetch },
      'code'
    ).catch((err: unknown) => err);
    expect(netError).toBeInstanceOf(ProviderError);
    expect((netError as ProviderError).retryable).toBe(true);

    const { fetch: badJson } = fakeFetch(
      () =>
        new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } })
    );
    await expect(
      exchangeCode(
        { provider: 'google', clientId: 'c', redirectUri: 'https://x', fetch: badJson },
        'code'
      )
    ).rejects.toMatchObject({ name: 'ProviderError', retryable: false });

    const { fetch: noToken } = fakeFetch(() => json({ token_type: 'Bearer' }));
    await expect(
      exchangeCode(
        { provider: 'google', clientId: 'c', redirectUri: 'https://x', fetch: noToken },
        'code'
      )
    ).rejects.toMatchObject({ name: 'ProviderError', retryable: false });

    const { fetch: plainError } = fakeFetch(
      () => new Response('Bad gateway', { status: 502, headers: { 'content-type': 'text/plain' } })
    );
    const gateway = await exchangeCode(
      { provider: 'google', clientId: 'c', redirectUri: 'https://x', fetch: plainError },
      'code'
    ).catch((err: unknown) => err);
    expect(gateway).toBeInstanceOf(ProviderError);
    expect((gateway as ProviderError).status).toBe(502);
    expect((gateway as ProviderError).retryable).toBe(true);
  });
});

describe('refreshAccessToken', () => {
  it('exchanges a refresh token and preserves the previous refresh token when not rotated', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({
        access_token: 'fresh-token',
        expires_in: 3600,
        token_type: 'Bearer',
        scope: 'calendar',
      })
    );
    const tokens = await refreshAccessToken(
      {
        provider: 'google',
        clientId: 'client-1',
        clientSecret: 'secret-1',
        redirectUri: 'https://app.example.com/callback',
        fetch,
      },
      '1//refresh-token'
    );
    const body = new URLSearchParams(calls[0]!.body);
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/token');
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('1//refresh-token');
    expect(body.get('client_id')).toBe('client-1');
    expect(body.get('client_secret')).toBe('secret-1');
    expect(tokens).toMatchObject({
      accessToken: 'fresh-token',
      refreshToken: '1//refresh-token',
      scopes: ['calendar'],
    });
  });

  it('uses a rotated refresh token and the Microsoft tenant endpoint', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({
        access_token: 'fresh',
        refresh_token: 'rotated',
        expires_in: 60,
        token_type: 'Bearer',
      })
    );
    const tokens = await refreshAccessToken(
      {
        provider: 'microsoft',
        clientId: 'client-2',
        redirectUri: 'https://x',
        tenantId: 'contoso',
        fetch,
      },
      'old-refresh'
    );
    expect(calls[0]!.url).toBe('https://login.microsoftonline.com/contoso/oauth2/v2.0/token');
    expect(tokens.refreshToken).toBe('rotated');
    expect(tokens.scopes).toBeUndefined();
    expect(tokens.expiresAt).toBeInstanceOf(Date);

    await expect(
      refreshAccessToken({ provider: 'google', clientId: 'c', redirectUri: 'https://x' }, '')
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('revokeToken', () => {
  it('revokes Google tokens via the revocation endpoint', async () => {
    const { fetch, calls } = fakeFetch(() => new Response(null, { status: 200 }));
    await revokeToken({ provider: 'google', fetch }, 'token to revoke');
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/revoke');
    expect(calls[0]!.method).toBe('POST');
    expect(new URLSearchParams(calls[0]!.body).get('token')).toBe('token to revoke');
  });

  it('maps revoke failures and is a documented no-op for Microsoft', async () => {
    const { fetch } = fakeFetch(() => json({ error: { message: 'Bad token' } }, 400));
    await expect(revokeToken({ provider: 'google', fetch }, 'tok')).rejects.toMatchObject({
      name: 'ValidationError',
      status: 400,
      provider: 'google',
    });

    const { fetch: msFetch, calls } = fakeFetch(() => json({}));
    await expect(
      revokeToken({ provider: 'microsoft', fetch: msFetch }, 'tok')
    ).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
    await expect(revokeToken({ provider: 'google', fetch: msFetch }, '')).rejects.toBeInstanceOf(
      ValidationError
    );
  });
});

describe('state and expiry helpers', () => {
  it('creates random hex state values and verifies them in constant time', () => {
    const first = createState();
    const second = createState();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(second);
    expect(createState(16)).toMatch(/^[0-9a-f]{32}$/);
    expect(() => createState(8)).toThrow(ValidationError);

    expect(verifyState(first, first)).toBe(true);
    expect(verifyState(first, second)).toBe(false);
    expect(verifyState(first, first.slice(1))).toBe(false);
    expect(verifyState('', '')).toBe(false);
  });

  it('checks token expiry with a leeway', () => {
    const now = Date.UTC(2026, 7, 1, 10, 0, 0);
    expect(isTokenExpired({}, 0, now)).toBe(false);
    expect(isTokenExpired({ expiresAt: new Date(now - 1) }, 0, now)).toBe(true);
    expect(isTokenExpired({ expiresAt: new Date(now + 30_000) }, 0, now)).toBe(false);
    expect(isTokenExpired({ expiresAt: new Date(now + 30_000) }, 60_000, now)).toBe(true);
    expect(isTokenExpired({ expiresAt: new Date(now) }, 0, now)).toBe(true);
  });
});
