# @calendar-sdk/auth

Optional, pure OAuth 2.0 helpers for Google and Microsoft: authorization URL, code exchange, token refresh, revocation and CSRF state. No token manager, no storage, no login flow framework.

Only needed if you don't already have an auth layer. **Better Auth / NextAuth users can ignore this package** and pass `getAccessToken` to the provider directly.

```bash
npm install @calendar-sdk/auth
```

## Quickstart

```ts
import {
  createAuthorizationUrl,
  createState,
  exchangeCode,
  isTokenExpired,
  refreshAccessToken,
  revokeToken,
  verifyState,
} from "@calendar-sdk/auth";

// 1. Start the flow (store state in a cookie or session)
const state = createState();
const url = createAuthorizationUrl({
  provider: "google",
  clientId: process.env.GOOGLE_CLIENT_ID!,
  redirectUri: "https://app.example.com/oauth/callback",
  scopes: ["https://www.googleapis.com/auth/calendar"],
  state,
});

// 2. Handle the callback
if (!verifyState(callbackState, storedState)) throw new Error("invalid state");
const tokens = await exchangeCode(
  {
    provider: "google",
    clientId: process.env.GOOGLE_CLIENT_ID!,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: "https://app.example.com/oauth/callback",
  },
  code,
);

// 3. Later, hand a fresh access token to the provider via your own token callback
if (isTokenExpired(tokens, 60_000) && tokens.refreshToken) {
  tokens = await refreshAccessToken(clientConfig, tokens.refreshToken);
}

// 4. Optional revocation
await revokeToken({ provider: "google" }, tokens.accessToken);
```

## API

- `createAuthorizationUrl(options)` — builds the Google (`accounts.google.com/o/oauth2/v2/auth`) or Microsoft (`login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize`) URL. Google defaults to `access_type=offline`; pass `prompt: "consent"` to force a refresh token on re-consent. For Microsoft include `offline_access` in `scopes` and pass `tenantId` if not `common`.
- `exchangeCode(config, code)` — form-POSTs the authorization code; returns `TokenSet` with `accessToken`, optional `refreshToken`, `expiresAt`, `tokenType`, `scopes`, `raw`.
- `refreshAccessToken(config, refreshToken)` — refreshes; preserves the supplied refresh token when the provider doesn't rotate it.
- `revokeToken({ provider, fetch? }, token)` — Google calls the revocation endpoint; Microsoft's identity platform has no revocation endpoint, so this is a documented no-op for `microsoft`.
- `createState(byteLength = 32)` / `verifyState(state, expected)` — random hex state and constant-time comparison.
- `isTokenExpired(token, leewayMs = 0)` — checks `expiresAt` (missing expiry is treated as not expired).

All functions accept an injectable `fetch` and use Web APIs only. OAuth/HTTP failures are thrown as typed core errors: `invalid_grant`, `invalid_token` and `unauthorized_client` map to `AuthenticationError` with code `AUTH_EXPIRED`; other HTTP errors map through `mapHttpError`; network failures and malformed responses become retryable/non-retryable `ProviderError`s.

`@calendar-sdk/auth` depends on `@calendar-sdk/core` for error types. Use the provider's `getAccessToken` callback (plus this package if useful) — tokens remain in your auth layer, not in the SDK.
