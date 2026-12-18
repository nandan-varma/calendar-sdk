---
title: Architecture
description: Stateless providers, canonical models, and why 0.1.0 has no storage or sync layer.
---

calendar-sdk 0.1.0 is deliberately small:

- **`@calendar-sdk/core`** owns canonical models, the `CalendarProvider` interface, `defineProvider()`, typed errors, pagination and the shared transport. It knows nothing about any vendor API.
- **Provider packages** (`google`, `microsoft`, `caldav`, `mock`) translate a vendor API to `CalendarProvider`. Each package is independent; installing Google doesn't pull in Microsoft.
- **`@calendar-sdk/auth`** is an optional helper for pure OAuth steps.

## Stateless by design

0.0.1 shipped a stateful layer (`createCalendarSdk` with storage adapters, accounts, a token manager, sync engine and webhook subscriptions). 0.1.0 removes it:

- No storage adapter, database schema or account rows. Callers pass provider ids (`calendarId`, `eventId`) explicitly.
- No token cache or refresh loop. Providers call `getAccessToken` once per HTTP request; your auth layer decides how to obtain and refresh tokens.
- No sync engine or webhooks in this release; they may return later as an optional package without changing the core contract.

This matches serverless and Workers deployments (one provider per request closing over the user's account) and apps that already own auth and persistence. The removed code remains in git history (0.0.1 and earlier).

## Web standards and packaging

Sources and builds use only `fetch`, `URL`, `URLSearchParams`, `AbortController`, `TextEncoder`, `btoa` and `crypto.getRandomValues/randomUUID`. There are no Node built-ins and no Buffer usage; CI bundles every package with esbuild for `platform: "browser"` and scans `dist` for Node APIs.

Every package ships ESM only with bundled `.d.ts`, `sideEffects: false`, no minification and `types`-first exports. Core also exports `./errors`, `./pagination` and `./transport` subpaths.
