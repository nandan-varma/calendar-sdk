---
title: Authentication
description: How calendar-sdk stays out of your auth layer and accepts a per-request token callback.
---

Providers are **stateless** and take one required function:

```ts
const google = createGoogleProvider({
  getAccessToken: async () => "ya29.valid-access-token",
});
```

- Called **once per HTTP request** (including each page fetched by `iterate()`).
- Its errors propagate unchanged — the SDK never swallows auth failures or falls back to cached tokens.
- Returning an empty string throws `AuthenticationError` (`AUTH_REQUIRED`).
- Token refresh belongs to your auth layer, not the SDK. If Google returns 401, the provider throws `AuthenticationError` with `status: 401` and `raw`.

## Better Auth example

```ts
import { getAuth } from "@/lib/auth";
import { createGoogleProvider } from "@calendar-sdk/google";

async function getGoogleProvider(userId: string, accountId: string) {
  return createGoogleProvider({
    getAccessToken: async () => {
      const { accessToken } = await getAuth().api.getAccessToken({
        body: { accountId, userId },
      });
      return accessToken;
    },
  });
}
```

The same pattern works for NextAuth, Clerk, Auth.js, MSAL or a custom session store. Keep "account connected" checks, selection preferences and token storage in your app.

## Without an auth framework: `@calendar-sdk/auth`

`@calendar-sdk/auth` is an optional helper for pure OAuth steps — authorization URL, code exchange, token refresh, revocation and CSRF state. It has no token manager and no storage.

```ts
import {
  createAuthorizationUrl,
  createState,
  exchangeCode,
  refreshAccessToken,
  verifyState,
} from "@calendar-sdk/auth";

const state = createState();
const url = createAuthorizationUrl({
  provider: "google",
  clientId: process.env.GOOGLE_CLIENT_ID!,
  redirectUri: "https://app.example.com/oauth/callback",
  scopes: ["https://www.googleapis.com/auth/calendar"],
  state,
});

// In the callback route:
if (!verifyState(callbackState, storedState)) throw new Error("invalid state");
let tokens = await exchangeCode(
  {
    provider: "google",
    clientId: process.env.GOOGLE_CLIENT_ID!,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: "https://app.example.com/oauth/callback",
  },
  code,
);

// Refresh on demand from your own token callback:
const fresh = await refreshAccessToken(clientConfig, tokens.refreshToken!);
```

Google only issues a refresh token with `access_type=offline` (the default in `createAuthorizationUrl`); add `prompt: "consent"` if you need one on re-consent. For Microsoft include `offline_access` in `scopes`. See the [auth reference](/reference/auth-package/).
