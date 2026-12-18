import type { FetchLike } from '@calendar-sdk/core';
import { ProviderError, ValidationError, mapHttpError } from '@calendar-sdk/core';

/** OAuth providers supported by @calendar-sdk/auth. */
export type OAuthProvider = 'google' | 'microsoft';

/** Tokens returned by an OAuth token endpoint. */
export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  /** Absolute expiry time computed from the response's `expires_in`. */
  expiresAt?: Date;
  tokenType?: string;
  scopes?: string[];
  /** Unmodified token endpoint response. */
  raw?: unknown;
}

/** OAuth client settings shared by code exchange and token refresh. */
export interface OAuthClientConfig {
  provider: OAuthProvider;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  /** Microsoft tenant id or 'common'. Ignored for Google. */
  tenantId?: string;
  /** Injectable fetch for proxying, instrumentation or tests. Defaults to global fetch. */
  fetch?: FetchLike;
}

/** Settings for building an OAuth 2.0 authorization URL. */
export interface AuthorizationUrlOptions {
  provider: OAuthProvider;
  clientId: string;
  redirectUri: string;
  /** OAuth scopes to request. */
  scopes: string[];
  /** Opaque CSRF state value echoed back to the redirect URI. */
  state?: string;
  /** Google only: 'offline' (default) requests a refresh token. */
  accessType?: 'online' | 'offline';
  /** Google only: e.g. 'consent' to force a refresh token on re-consent. */
  prompt?: string;
  /** Microsoft only: tenant id or 'common' (default). */
  tenantId?: string;
  /** Optional email hint shown on the consent screen. */
  loginHint?: string;
}

interface OAuthTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
}

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

function microsoftBase(tenantId: string | undefined): string {
  const tenant = tenantId && tenantId.length > 0 ? tenantId : 'common';
  return `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;
}

/**
 * Builds the provider's OAuth 2.0 authorization URL. Redirect the user there to start the flow.
 * Persist a {@link createState} value in a cookie or session and pass it as `state`.
 */
export function createAuthorizationUrl(options: AuthorizationUrlOptions): string {
  if (!options.clientId) throw new ValidationError('createAuthorizationUrl requires clientId');
  if (!options.redirectUri) {
    throw new ValidationError('createAuthorizationUrl requires redirectUri');
  }
  if (!Array.isArray(options.scopes) || options.scopes.length === 0) {
    throw new ValidationError('createAuthorizationUrl requires at least one scope');
  }

  const params = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    response_type: 'code',
    scope: options.scopes.join(' '),
  });
  if (options.state) params.set('state', options.state);
  if (options.loginHint) params.set('login_hint', options.loginHint);

  if (options.provider === 'google') {
    params.set('access_type', options.accessType ?? 'offline');
    if (options.prompt) params.set('prompt', options.prompt);
    return `${GOOGLE_AUTH_URL}?${params.toString()}`;
  }

  params.set('response_mode', 'query');
  return `${microsoftBase(options.tenantId)}/authorize?${params.toString()}`;
}

/**
 * Exchanges an authorization code returned to your redirect URI for tokens. Uses PKCE-less
 * confidential or public client flow with your client id and optional secret.
 */
export async function exchangeCode(config: OAuthClientConfig, code: string): Promise<TokenSet> {
  if (!code) throw new ValidationError('exchangeCode requires an authorization code');
  if (!config.clientId) throw new ValidationError('exchangeCode requires clientId');
  if (!config.redirectUri) throw new ValidationError('exchangeCode requires redirectUri');

  const params = new URLSearchParams({
    code,
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    grant_type: 'authorization_code',
  });
  if (config.clientSecret) params.set('client_secret', config.clientSecret);

  return requestTokens(config, params, undefined);
}

/**
 * Refreshes an access token with a refresh token. Keeps the supplied refresh token when the
 * provider does not rotate it.
 */
export async function refreshAccessToken(
  config: OAuthClientConfig,
  refreshToken: string
): Promise<TokenSet> {
  if (!refreshToken) throw new ValidationError('refreshAccessToken requires a refresh token');
  if (!config.clientId) throw new ValidationError('refreshAccessToken requires clientId');

  const params = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: config.clientId,
    grant_type: 'refresh_token',
  });
  if (config.clientSecret) params.set('client_secret', config.clientSecret);

  return requestTokens(config, params, refreshToken);
}

async function requestTokens(
  config: OAuthClientConfig,
  params: URLSearchParams,
  previousRefreshToken: string | undefined
): Promise<TokenSet> {
  const tokenUrl =
    config.provider === 'google' ? GOOGLE_TOKEN_URL : `${microsoftBase(config.tenantId)}/token`;
  const fetchImpl = config.fetch ?? globalThis.fetch;
  let response: Response;
  try {
    response = await fetchImpl(tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Accept: 'application/json',
      },
      body: params.toString(),
    });
  } catch (cause) {
    throw new ProviderError('OAuth token request failed', {
      provider: config.provider,
      cause,
      retryable: true,
    });
  }

  if (!response.ok) {
    throw mapHttpError(response.status, config.provider, await readErrorBody(response), {
      headers: headersToRecord(response.headers),
    });
  }

  let data: OAuthTokenResponse;
  try {
    data = (await response.json()) as OAuthTokenResponse;
  } catch (cause) {
    throw new ProviderError('OAuth token endpoint returned invalid JSON', {
      provider: config.provider,
      retryable: false,
      cause,
    });
  }
  if (!data || typeof data.access_token !== 'string' || data.access_token.length === 0) {
    throw new ProviderError('OAuth token endpoint returned no access_token', {
      provider: config.provider,
      retryable: false,
      raw: data,
    });
  }

  const tokens: TokenSet = {
    accessToken: data.access_token,
    raw: data,
  };
  const refreshToken = data.refresh_token ?? previousRefreshToken;
  if (refreshToken !== undefined) tokens.refreshToken = refreshToken;
  if (typeof data.expires_in === 'number' && Number.isFinite(data.expires_in)) {
    tokens.expiresAt = new Date(Date.now() + data.expires_in * 1000);
  }
  if (typeof data.token_type === 'string') tokens.tokenType = data.token_type;
  if (typeof data.scope === 'string') {
    tokens.scopes = data.scope.split(/\s+/).filter((scope) => scope.length > 0);
  }
  return tokens;
}

/**
 * Revokes a token. Google revokes through its revocation endpoint; Microsoft's identity
 * platform has no revocation endpoint, so this resolves without making a request for Microsoft.
 */
export async function revokeToken(
  config: Pick<OAuthClientConfig, 'provider' | 'fetch'>,
  token: string
): Promise<void> {
  if (!token) throw new ValidationError('revokeToken requires a token');
  if (config.provider === 'microsoft') return;

  const fetchImpl = config.fetch ?? globalThis.fetch;
  let response: Response;
  try {
    response = await fetchImpl(GOOGLE_REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: new URLSearchParams({ token }).toString(),
    });
  } catch (cause) {
    throw new ProviderError('OAuth revoke request failed', {
      provider: config.provider,
      cause,
      retryable: true,
    });
  }
  if (!response.ok) {
    throw mapHttpError(response.status, config.provider, await readErrorBody(response), {
      headers: headersToRecord(response.headers),
    });
  }
}

/**
 * Generates a cryptographically random state value for OAuth CSRF protection (hex encoded).
 * Defaults to 32 random bytes.
 */
export function createState(byteLength = 32): string {
  if (!Number.isInteger(byteLength) || byteLength < 16) {
    throw new ValidationError('createState requires at least 16 bytes of randomness');
  }
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Constant-time comparison of an OAuth state value with the value stored before redirect. */
export function verifyState(state: string, expected: string): boolean {
  if (!state || !expected || state.length !== expected.length) return false;
  let mismatch = 0;
  for (let index = 0; index < state.length; index++) {
    mismatch |= state.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return mismatch === 0;
}

/**
 * True when the token's `expiresAt` is missing or within `leewayMs` of now. Does not inspect
 * the token string; refresh tokens are managed by your auth layer.
 */
export function isTokenExpired(
  token: Pick<TokenSet, 'expiresAt'>,
  leewayMs = 0,
  now = Date.now()
): boolean {
  if (!token.expiresAt) return false;
  return now >= token.expiresAt.getTime() - leewayMs;
}

async function readErrorBody(response: Response): Promise<unknown> {
  const headers = response.headers;
  const contentType = headers.get('content-type') ?? '';
  try {
    if (contentType.includes('json')) return await response.json();
    const text = await response.text();
    if (text.length === 0) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch {
    return null;
  }
}

function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key.toLowerCase()] = value;
  });
  return record;
}
