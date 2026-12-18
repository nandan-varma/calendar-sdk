---
title: "@calendar-sdk/auth reference"
description: Pure OAuth helper functions for Google and Microsoft.
---

`@calendar-sdk/auth` contains only pure OAuth functions. There is no token manager and no storage. It depends on `@calendar-sdk/core` for typed errors.

## Functions

- `createAuthorizationUrl(options)` — returns the authorization URL.
  - Common: `provider`, `clientId`, `redirectUri`, `scopes`, `state?`, `loginHint?`.
  - Google: `accessType?` (`"offline"` default), `prompt?` (e.g. `"consent"`).
  - Microsoft: `tenantId?` (default `"common"`); include `offline_access` in `scopes` for refresh tokens.
- `exchangeCode(config, code)` — exchanges the authorization code at Google's or Microsoft's token endpoint and returns a `TokenSet`:
  `{ accessToken, refreshToken?, expiresAt?, tokenType?, scopes?, raw? }`.
- `refreshAccessToken(config, refreshToken)` — refreshes the access token; keeps the previous refresh token when the response doesn't include a new one.
- `revokeToken({ provider, fetch? }, token)` — Google POSTs to `oauth2.googleapis.com/revoke`; Microsoft is a documented no-op because the identity platform has no revocation endpoint.
- `createState(byteLength = 32)` — hex string from `crypto.getRandomValues` (minimum 16 bytes).
- `verifyState(state, expected)` — constant-time comparison; false for empty values or length mismatch.
- `isTokenExpired(token, leewayMs = 0)` — compares `expiresAt` against now minus leeway; tokens without `expiresAt` return false.

## Config

`OAuthClientConfig`: `provider`, `clientId`, `clientSecret?`, `redirectUri`, `tenantId?`, `fetch?`. Requests use form-encoded POST bodies and `application/json` responses.

## Errors

- OAuth errors with `invalid_grant`, `invalid_token` or `unauthorized_client` throw `AuthenticationError` with code `AUTH_EXPIRED`, `status`, `providerErrorCode` and `raw`.
- Other non-2xx responses map through `mapHttpError` (e.g. 400 → `ValidationError`, 429 → `RateLimitError` with `retryAfterMs`, 5xx → `ProviderError`).
- Network failures become retryable `ProviderError`; malformed JSON or a missing `access_token` becomes non-retryable `ProviderError`.
