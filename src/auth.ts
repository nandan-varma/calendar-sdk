import { createTransport, jsonHeaders } from './transport.js';
import type { AccountSession } from './types.js';

export interface OAuthUrlOptions {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state?: string;
  extra?: Record<string, string>;
}

export interface OAuthTokenExchangeOptions {
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string;
  redirectUri?: string;
  code?: string;
  refreshToken?: string;
  fetch?: typeof fetch;
}

export const createOAuthAuthorizationUrl = (options: OAuthUrlOptions): string => {
  const url = new URL(options.authorizationEndpoint);
  url.searchParams.set('client_id', options.clientId);
  url.searchParams.set('redirect_uri', options.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', options.scopes.join(' '));
  if (options.state) url.searchParams.set('state', options.state);
  for (const [key, value] of Object.entries(options.extra ?? {})) url.searchParams.set(key, value);
  return url.toString();
};

export const exchangeOAuthToken = async (options: OAuthTokenExchangeOptions): Promise<AccountSession> => {
  const body = new URLSearchParams();
  body.set('client_id', options.clientId);
  if (options.clientSecret) body.set('client_secret', options.clientSecret);
  if (options.code) {
    body.set('grant_type', 'authorization_code');
    body.set('code', options.code);
    if (options.redirectUri) body.set('redirect_uri', options.redirectUri);
  } else if (options.refreshToken) {
    body.set('grant_type', 'refresh_token');
    body.set('refresh_token', options.refreshToken);
  }

  const response = await createTransport({ fetch: options.fetch, retries: 0 }).request<TokenResponse>(options.tokenEndpoint, {
    provider: 'oauth',
    method: 'POST',
    headers: { ...jsonHeaders, 'content-type': 'application/x-www-form-urlencoded' },
    body
  });

  return cleanSession({
    accessToken: response.access_token,
    refreshToken: response.refresh_token ?? options.refreshToken,
    expiry: response.expires_in ? new Date(Date.now() + response.expires_in * 1000).toISOString() : undefined,
    scopes: response.scope?.split(' '),
    providerContext: { tokenType: response.token_type }
  });
};

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
}

const cleanSession = (session: AccountSession): AccountSession => Object.fromEntries(Object.entries(session).filter(([, value]) => value !== undefined)) as AccountSession;
