# calendar-sdk

[![npm version](https://img.shields.io/npm/v/%40calendar-sdk%2Fcore.svg)](https://www.npmjs.com/package/@calendar-sdk/core)
[![CI](https://github.com/nandan-varma/calendar-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/nandan-varma/calendar-sdk/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/%40calendar-sdk%2Fcore.svg)](LICENSE)

**Simple, with extensibility, is the DX.** A stateless, typed, zero-runtime-dependency TypeScript SDK for **Google Calendar**, **Microsoft Graph (Outlook)** and **CalDAV** — you bring the auth/token callback, the SDK just talks to the provider.

- **Stateless provider clients.** Pass calendar and event ids explicitly; no database, storage adapter, token cache or accounts service is imposed on your app.
- **Web standards only.** `fetch`, `URL`, `AbortSignal` and `crypto` only — runs on Node ≥ 22, Cloudflare Workers, browsers, Bun and Deno.
- **Typed errors, pagination and retries built in.** `status`, `retryable`, `retryAfterMs`, async iteration with `AbortSignal`, and operation-aware retries that never duplicate a POST event.
- **Extensible by design.** One small `CalendarProvider` interface plus `defineProvider()` — writing a provider does not touch the core.
- **Every model keeps `raw`.** Provider payloads are never discarded.

## Packages

| Package | Status | What it is |
|---|---|---|
| [`@calendar-sdk/core`](packages/core) | Stable | Canonical models, `CalendarProvider` interface, typed errors, pagination and transport |
| [`@calendar-sdk/google`](packages/providers/google) | Stable | Google Calendar v3 provider |
| [`@calendar-sdk/microsoft`](packages/providers/microsoft) | Stable (documented limitations) | Microsoft Graph calendar provider |
| [`@calendar-sdk/mock`](packages/providers/mock) | Stable | Zero-network in-memory provider for tests and examples |
| [`@calendar-sdk/auth`](packages/auth) | Stable, optional | Pure OAuth helpers: authorization URL, code exchange, refresh, revoke, state |
| [`@calendar-sdk/caldav`](packages/providers/caldav) | Experimental | CalDAV / iCloud provider (fixture-tested, server quirks vary) |

## Quickstart

```bash
npm install @calendar-sdk/core @calendar-sdk/google
```

```ts
import { createGoogleProvider } from "@calendar-sdk/google";

// getAccessToken is called once per HTTP request; refresh tokens in your own auth layer.
const google = createGoogleProvider({ getAccessToken: () => getTokenFromYourAuthSession() });

const calendars = await google.calendars.list({ showHidden: false });
const calendarId = calendars.items.find((c) => c.primary)?.id ?? calendars.items[0]!.id;

for await (const event of google.events.iterate(calendarId, {
  timeMin: new Date(),
  timeMax: new Date(Date.now() + 7 * 86400_000),
  singleEvents: true,
  orderBy: "startTime",
  limit: 250,
})) {
  console.log(event.title, event.start, event.organizer?.self);
}
```

Using Better Auth? Keep the SDK out of auth entirely: call `getAuth().api.getAccessToken({ body: { accountId, userId } })` inside `getAccessToken`. See [`examples/google-token-provider.ts`](examples/google-token-provider.ts).

No Google credentials handy? The same API runs in memory with [`@calendar-sdk/mock`](packages/providers/mock):

```ts
import { createMockProvider } from "@calendar-sdk/mock";

const provider = createMockProvider();
const [calendar] = (await provider.calendars.list()).items;
await provider.events.create(calendar!.id, {
  title: "Coffee",
  start: { dateTime: "2026-08-01T10:00:00Z", timeZone: "UTC" },
  end: { dateTime: "2026-08-01T10:30:00Z", timeZone: "UTC" },
});
```

## What you can do

- **Calendars** — `calendars.list(query)` and `calendars.iterate(query)`.
- **Events** — `list`, `iterate`, `get`, `create`, `update`, `delete`; all stateless (`calendarId` + `eventId`) and all-day ends are explicitly exclusive.
- **Free/busy** — `provider.freeBusy({ timeMin, timeMax, calendars })`.
- **Google extras** — conference links and attachments on create/update when requested; `sendUpdates` on writes.
- **Errors** — `CalendarSdkError` subclasses (`AuthenticationError`, `RateLimitError`, `NotFoundError`, …) with `status`, `retryable`, `retryAfterMs`, `requestId` and `raw`.
- **Pagination** — `Page<T>` with `nextPageToken`, plus `for await` iteration with `maxItems`, `maxPages` and `AbortSignal`.

Deferred for a later release: incremental sync, webhook subscriptions and server-side storage. Git history keeps the 0.0.1 stateful implementation.

## Optional OAuth helper

`@calendar-sdk/auth` is for apps without an auth framework (Better Auth/NextAuth users can ignore it):

```ts
import { createAuthorizationUrl, createState, exchangeCode, refreshAccessToken } from "@calendar-sdk/auth";

const state = createState();
const url = createAuthorizationUrl({
  provider: "google",
  clientId: process.env.GOOGLE_CLIENT_ID!,
  redirectUri: "https://app.example.com/oauth/callback",
  scopes: ["https://www.googleapis.com/auth/calendar"],
  state,
});
const tokens = await exchangeCode(
  { provider: "google", clientId: process.env.GOOGLE_CLIENT_ID!, clientSecret: process.env.GOOGLE_CLIENT_SECRET, redirectUri: "https://app.example.com/oauth/callback" },
  codeFromCallback,
);
```

## Write your own provider

Implement `list()` (and the other event methods) and let `defineProvider()` derive `iterate()`:

```ts
import { defineProvider } from "@calendar-sdk/core";

export const myProvider = defineProvider({
  id: "my-calendar",
  capabilities: {
    events: { create: false, update: false, delete: false, conference: false, attachments: false },
    freeBusy: false,
  },
  calendars: {
    list: async (query) => fetchCalendarPage(query),
  },
  events: {
    list: async (calendarId, query) => fetchEventPage(calendarId, query),
    get: async (calendarId, eventId) => fetchEvent(calendarId, eventId),
    create: async () => { throw new Error("read-only"); },
    update: async () => { throw new Error("read-only"); },
    delete: async () => { throw new Error("read-only"); },
  },
});
```

See the [core README](packages/core#writing-a-provider) and [provider-adapter reference](docs/src/content/docs/reference/provider-adapter.md).

## Documentation

Full guides and reference live at **<https://nandan-varma.github.io/calendar-sdk/>** and in [`docs/`](docs):

```bash
pnpm docs:build    # static site in docs/dist
```

Design record for the 0.1.0 rewrite: [`docs/plan.md`](docs/plan.md).

## Development

Requires Node ≥ 22 and pnpm 11 (`corepack enable`).

```bash
pnpm install
pnpm test              # runs against workspace sources; no build needed
pnpm build             # ESM + .d.ts for every package
pnpm typecheck
pnpm lint
pnpm format:check
pnpm check:packages    # publint --strict, attw, browser bundle, dist scan
pnpm example:quickstart
pnpm docs:build
```

Release cadence: all `@calendar-sdk/*` packages are versioned in lockstep with Changesets. While at `0.x`, minor versions may include breaking changes and patch versions are fixes only.

Releases are published by [`.github/workflows/release.yml`](.github/workflows/release.yml) using **npm Trusted Publishing (GitHub OIDC)** — no `NPM_TOKEN` secret is stored in the repository. The workflow follows the [Changesets Trusted Publishing guide](https://changesets.dev/guide/automating#how-do-i-run-the-version-and-publish-commands): `changesets/action/select-mode` decides whether to version or publish, `version` opens/updates the Version Packages PR, `pack` builds and packs tarballs, and `publish` (the only job with `id-token: write`) publishes them through `pnpm publish` with automatic provenance. Pushing a `v*` tag or running the workflow manually (`gh workflow run release.yml --ref main`) publishes unpublished versions. Node 26 ships npm 11.21.3 (`>= 11.5.1`, required by npm for Trusted Publishing); the workflow prints `node`, `npm` and `pnpm` versions and asserts the npm floor before packing/publishing.

## License

[MIT](LICENSE)
