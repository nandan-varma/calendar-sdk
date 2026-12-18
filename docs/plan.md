# calendar-sdk → publishable v1 + friday adoption

Status: **IMPLEMENTED in 0.1.0** (2026-12-17). Sections 1–2 are the original investigation; sections 3–5 are the plan; section 7 records what actually shipped and any deltas.

## 1. What calendar-sdk is today

### Repo / packages
pnpm workspace monorepo (`pnpm-workspace.yaml`) with six publishable packages plus private docs/examples/tests:

| Package | Version | Role | Runtime deps |
| --- | --- | --- | --- |
| `@calendar-sdk/core` | 0.0.1 | Canonical models, services (`accounts`, `calendars`, `events`, `availability`, `subscriptions`, `sync`), storage adapters, token manager, retrying transport, errors, hooks, capabilities | none |
| `@calendar-sdk/google` | 0.0.1 | Google Calendar v3 `ProviderAdapter` (auth, calendars, events, freeBusy, sync, watch subscriptions) | `@calendar-sdk/core` |
| `@calendar-sdk/microsoft` | 0.0.1 | Microsoft Graph adapter | `@calendar-sdk/core` |
| `@calendar-sdk/caldav` | 0.0.1 | CalDAV/iCloud adapter | `@calendar-sdk/core` |
| `@calendar-sdk/auth` | 0.0.1 | OAuth URL/code exchange/refresh/revoke helpers + its own token manager + state helpers | `@calendar-sdk/core` (types only) |
| `@calendar-sdk/mock` | 0.0.1 | In-memory `ProviderAdapter` for tests/examples | `@calendar-sdk/core` |

- Registry: all six are already published on npm at `0.0.1`, owner `nandan-varma`, first published 2026-07-21; the old `@nandan-varma/calendar-sdk` is deprecated in favour of `@calendar-sdk/core`. Unscoped `calendar-sdk` is **unclaimed (404)** as of 2026-12-17; `@calendar-sdk/cli` and `@calendar-sdk/ics` are unclaimed too.
- Docs: Astro Starlight site in `docs/` (GitHub Pages workflow), guides + reference; examples `examples/{quickstart,sync-worker,google-oauth}.ts`; `SPEC.md` describes the v1 vision.
- Architecture: adapters implement `ProviderAdapter` (`packages/core/src/adapters/provider.ts:1-120`) and are wired into stateful services by `createCalendarSdk` (`packages/core/src/index.ts:41-127`). All calls go through `ProviderAdapter` method groups taking a `TokenSet`; core services look up accounts/calendars/events/tokens in a `StorageAdapter` (`packages/core/src/storage/index.ts:1-80`), default in-memory. The provider factory requires OAuth client credentials even when the caller already has a token (`packages/providers/google/src/client.ts:27-33`).

### Current quality snapshot
- Tests: 344 tests across 23 suites pass **after a build** (core 248, auth 21, google 25, microsoft 25, caldav 21, mock 4). A clean checkout `pnpm test` **fails** in all three real-provider suites with `Failed to resolve entry for package "@calendar-sdk/core"` because provider tests import the package's `exports` → `dist/` and no alias/build has run; CI only passes because `.github/workflows/ci.yml` runs `pnpm build` first. Docs even note this ordering in CLAUDE.md.
- Build: tsup 9, dual ESM+CJS, `minify: true`, sourcemaps, per-package `.d.ts`; core dist ≈560 KB, google dist ≈168 KB. Each package has only `exports["."]` (no subpaths), no per-package README, and exports unconditionally reference `dist/`. `createPostgresStorage`/`createRedisStorage` are exported but throw “not implemented” (`packages/core/src/storage/index.ts:367-374`).
- Release: `.github/workflows/release.yml` publishes all non-private packages on any `v*` tag via `pnpm -r publish` using a long-lived `NPM_TOKEN`; no Changesets, no provenance/trusted publishing, no `publint`, no `@arethetypeswrong/cli`, no package lint/attw checks. Root `packageManager` is `pnpm@11.15.1`; CI matrix is Node 26 only (comment says 22/24, stale); CLAUDE.md says pnpm 11.13.0 (stale).
- Runtime portability: core/adapters call `node:crypto` `randomUUID` in `core/src/services/{accounts,calendars,events,subscriptions}.ts`, `providers/google/src/mappers/event.ts:16`, `providers/caldav/src/index.ts:10`, `providers/mock/src/index.ts:16`, and `Buffer` in `providers/caldav/src/index.ts:30`. That contradicts “zero Node deps / runs on Workers, browsers, Node, Bun”; `tsconfig.base.json` also has `lib: ["ES2022"]` only (no DOM) so web-standard `fetch`/`AbortController`/`URL` types come from `@types/node` today.
- Docs/code drift found while reading:
  - Google calendar list: `if (query?.showHidden !== false) params.showDeleted = 'false'` (`providers/google/src/client.ts:166`) — `showHidden: false` sends neither `showHidden=false` nor `showDeleted=false` (and the default branch sets the wrong parameter). It never emits `showHidden=false`.
  - Google event mapper calls pass empty account/calendar ids: `mapEventsResponse(data, '', '', calendarId)` in `providers/google/src/client.ts:358,368,415,463,485,509,601,624`, while the signature is `(response, accountId, calendarId, providerCalendarId)` (`mappers/event.ts:18-29`); `providerCalendarId` is unused in `mapEvent`, so direct adapter results have `accountId: ''`, `calendarId: ''`.
  - `mapEvent` reads organizer only from `attendees.find(a => a.organizer)` (`mappers/event.ts:40`) rather than Google's top-level `event.organizer`; the wire `GoogleEvent` type has no `organizer` or `htmlLink` field (`providers/google/src/types/index.ts:29-86`), and canonical `CalendarEvent` has no `htmlLink`/`editable`.
  - `EventsService.list` fetches one page and returns `CalendarEvent[]`, dropping `nextPageToken` (`core/src/services/events.ts:33-64`); `CalendarsService.list` does the same (`core/src/services/calendars.ts:34-62`). No async iterators.
  - Everything is storage-first: `events.get/update/delete` only work on events already persisted by a prior `list`/`create` (`core/src/services/events.ts:67-78, 137-140, 171-177`); `delete` silently returns when the event isn't in storage (`core/src/services/events.ts:225-231`). `events.create/update/delete` need stored calendar/account rows.
  - Auth is coupled to SDK accounts/tokens/storage: `accounts.connect` exchanges/registers tokens and calls `provider.accounts.getAccount` then saves to storage (`core/src/services/accounts.ts:32-95`); TokenManager refreshes with `provider.auth.refreshToken` from stored tokens (`core/src/token-manager.ts:29-77`). `@calendar-sdk/auth` duplicates OAuth URL/token exchange/refresh and has its own `createTokenManager` (`packages/auth/src/index.ts:160-262`). A caller that already owns tokens (e.g. Better Auth) cannot simply supply a token callback.
  - Google provider ignores `EventOptions` (`sendUpdates/sendNotifications/conferenceDataVersion`) on create/update/delete (`providers/google/src/client.ts:371,418,466`), and `events.create/update` bodies omit `conference` and `attachments` despite capabilities claiming them true (`client.ts:371-406, 770-793`). Transport retries every retryable response regardless of HTTP method (`core/src/transport/index.ts:119-128`), so a retried `POST events.insert` can create duplicates.
  - Microsoft `get` subscription is unimplemented (`providers/microsoft/src/index.ts:654`); Google watch renew throws `CAPABILITY_UNSUPPORTED`; `SDK_VERSION` is manually duplicated in transport (`core/src/transport/index.ts:6-8`).
- Test quality: unit tests exist per provider with mocked `fetch` (25 Google tests covering auth, calendars, events CRUD, freeBusy, sync, watch), core unit suites cover storage, errors, retry, token manager, recurrence, types; there are also real-API integration suites gated by env vars. Missing: recorded fixture files, MSW boundary tests, browser/Worker runtime/package-shape tests, and clean-checkout `pnpm test` without prebuild.

## 2. Gap vs friday's needs

Friday's Google integration is `lib/integrations/google/google-calendar.ts` (438 lines, now typed-fetch based):

| Friday need (file:line) | Today's SDK | Gap / needed |
| --- | --- | --- |
| Get access token per request from Better Auth: `google-calendar.ts:59-66,76-91` (`getAuth().api.getAccessToken({body:{accountId,userId}})`); missing account throws “Google account not connected” (`:82-85`) | `accounts.connect` + storage + TokenManager owns refresh; provider requires `clientId`/`clientSecret` (`providers/google/src/client.ts:27-33`, `core/src/services/accounts.ts`, `core/src/token-manager.ts`) | Accept `getAccessToken: () => Promise<string>` callback; never require OAuth credentials or storage; caller (Better Auth) handles refresh |
| List calendars `showHidden=false&showDeleted=false`; fields id/summary/description/primary/accessRole/backgroundColor (`:185-195`) | `calendars.list(token, query)` maps to canonical `Calendar`, but `showHidden` param bug (`client.ts:166`) and `color` coalesces `entry.color || entry.backgroundColor` (`:182`) | Fix query parameters; keep canonical Calendar with `color` = Google backgroundColor semantics (or expose raw + documented fields) |
| List events per calendar: `maxResults=250`, `singleEvents=true`, `orderBy=startTime`, `timeMin`/`timeMax` (`:206-225`) | Provider `events.list` supports query params (`client.ts:341-359`), but core `EventsService.list` requires stored calendar/account and returns one page (`services/events.ts:34-64`) | Stateless `events.list(calendarId, query)` + `events.iterate`; pass through `limit`→`maxResults`; expose `Page.nextPageToken` |
| All selected calendars loop + per-calendar error isolation + accessRole attached (`:249-297`) | No equivalent stateless helper; only per-calendar service method | Provider adapter returns canonical per calendar; app loop preserved in friday (catch/log per calendar) |
| Create event: summary/description/location/start/end (all-day uses exclusive end `addDays(end,1)`; timed uses UTC ISO + timeZone), attendees email list (`:306-359`) | `events.create` requires stored calendar/account; all-day/timezone mapping in provider uses `any` and ignores `EventOptions`; no stateless calendar-id entry point | Stateless `events.create(calendarId, input, opts?)`; explicit all-day exclusive-end contract; map attendees/options correctly |
| Update event: PATCH only supplied fields, start+end together, `allDay`/`timeZone` (`:361-402`) | `events.update(eventId, patch)` looks up event in storage by SDK id; fails if caller did not `events.list` first (`services/events.ts:137-140`) | Stateless `events.update(calendarId, eventId, patch, opts?)` |
| Delete event by calendarId/eventId (`:404-415`) | `events.delete(eventId)` only works if stored; silent no-op if absent (`services/events.ts:225-231`) | Stateless `events.delete(calendarId, eventId, opts?)` (404/410 treated as success, as today) |
| Transform Google wire event → friday `CalendarEvent` (`:118-183`): all-day local-midnight `parseISO` + inclusive end `endOfDay(subDays(exclusiveEnd, 1))`; title `summary || "Untitled Event"`; organizer/editable rule `hasWriteAccess && (organizer.self || !organizer)`; color from calendar; attendees emails; htmlLink; recurringEventId | Canonical SDK `CalendarEvent` uses `DateTimeValue` (`date`/`dateTime`+`timezone`), always returns `title: summary || "(No title)"` (`mappers/event.ts:48`), organizer derived from attendees (`:40,56-62`), lacks `htmlLink`/`editable`, and mapper call passes empty ids (`client.ts:358`) | Keep exact friday mapping in a pure friday adapter/mapper (test it); SDK must expose correct organizer/self, htmlLink, raw payload, canonical fields; avoid SDK-invented display fallback conflicting with friday's “Untitled Event” |
| Connected state + calendar selection | `isGoogleCalendarConnected` checks stored account scope (`:68-74`); `getSelectedCalendarIds/updateSelectedCalendars` use friday's `calendar_preference` table (`:229-247,417-438`) | **Stays in friday** (app DB/auth state), not SDK |
| Tests | Route tests mock the whole `google-calendar` module (`app/(app)/api/events/route.test.ts:44`, `calendars/route.test.ts:35`, `integrations/google/route.test.ts:29`); no direct tests of friday's Google adapter | Keep route-contract mocks passing; add direct adapter tests with fake `fetch` + `getAccessToken` |

Net: the SDK's Google adapter already talks the right API and has useful domain models, but its stateful account/storage/token-refresh architecture, dropped pagination, and mapping gaps make it unfit for friday's stateless serverless route handlers without a redesign of the public surface.

## 3. Proposed public API (v1)

### Principles
- **Stateless provider clients first.** A provider client is bound to an auth callback and optional `fetch`; no required StorageAdapter, accounts, or token cache. Provider ids (calendar/event ids) are passed explicitly on every call. Optional higher-level stateful features can live in a separate package later; do not force them into core.
- **Provider-agnostic core + small adapters.** `@calendar-sdk/core` exports canonical models, typed errors, pagination/transport helpers and the `CalendarProvider` interface. `@calendar-sdk/google` (etc.) exports a factory returning that interface plus provider-specific extras via `raw`.
- **Auth = token-provider function.** OAuth flows/refresh stay with the caller (Better Auth, NextAuth, custom). `@calendar-sdk/auth` remains an optional helper for URL/code/refresh/state only (no token manager, no storage).
- **Web standards only.** `fetch`, `URL`, `URLSearchParams`, `AbortSignal`, `crypto.getRandomValues`/`randomUUID`, `TextEncoder`; **zero runtime dependencies**, no `node:*`, no `Buffer`, works on Cloudflare Workers, browsers, Node ≥20/22, Bun, Deno. Use DOM lib in tsconfig.
- **ESM only, tree-shakeable, typed.** No CJS build; `sideEffects: false`; no minification; multi-entry/subpath exports; `d.ts` with TSDoc. No zod/valibot dependency — inputs are typed at compile time and provider JSON is narrowed with small runtime guards; users who need runtime validation can wrap inputs with their own schema library.

### Models (illustrative)
```ts
// @calendar-sdk/core
export type FetchLike = typeof fetch;
export type TokenProvider = () => Promise<string> | string;

export interface Page<T> {
  items: T[];
  nextPageToken?: string; // provider pagination cursor/nextLink normalised
}

export type EventDateTime =
  | { date: string; timeZone?: never; dateTime?: never }          // YYYY-MM-DD, local calendar date
  | { dateTime: string; timeZone?: string; date?: never };       // RFC 3339

export interface Calendar {
  id: string;                 // provider calendar id
  name: string;
  description?: string;
  timeZone?: string;
  color?: string;             // Google backgroundColor / canonical display colour
  primary: boolean;
  accessRole: 'owner' | 'writer' | 'reader' | 'freeBusyReader' | 'none';
  hidden: boolean;
  readOnly: boolean;
  raw: unknown;               // provider payload escape hatch
}

export interface Event {
  id: string;                 // provider event id
  calendarId: string;
  title: string;              // provider summary, no invented display fallback (or documented default)
  description?: string;
  location?: string;
  start: EventDateTime;
  end: EventDateTime;         // for all-day events, exclusive per RFC 5545 / Google Calendar
  allDay: boolean;
  status: 'confirmed' | 'tentative' | 'cancelled';
  transparency: 'opaque' | 'transparent';
  visibility: 'default' | 'public' | 'private';
  attendees: Attendee[];
  organizer?: { email?: string; displayName?: string; self?: boolean };
  htmlLink?: string;
  recurringEventId?: string;
  recurrenceMaster: boolean;
  recurrence?: string[];
  conference?: ConferenceData;
  attachments?: Attachment[];
  etag?: string;
  createdAt?: Date;
  updatedAt?: Date;
  raw: unknown;
}
```
Keep canonical model provider-neutral; expose `raw` for anything not modelled. Keep the existing `DateTimeValue` helpers idea (`isAllDay`, `toDate`) but make all-day/exclusive-end semantics explicit; `toDate` must not depend on Node `Buffer`/tz libs.

### Provider interface
```ts
export interface CalendarProvider {
  readonly id: 'google' | 'microsoft' | 'caldav' | (string & {});
  calendars: {
    list(query?: ListCalendarsQuery): Promise<Page<Calendar>>;
    iterate(query?: ListCalendarsQuery & IterateOptions): AsyncGenerator<Calendar>;
  };
  events: {
    list(calendarId: string, query?: ListEventsQuery): Promise<Page<Event>>;
    iterate(calendarId: string, query?: ListEventsQuery & IterateOptions): AsyncGenerator<Event>;
    get(calendarId: string, eventId: string, opts?: RequestOptions): Promise<Event>;
    create(calendarId: string, input: CreateEventInput, opts?: EventOptions): Promise<Event>;
    update(calendarId: string, eventId: string, patch: UpdateEventInput, opts?: EventOptions): Promise<Event>;
    delete(calendarId: string, eventId: string, opts?: EventOptions): Promise<void>;
  };
  freeBusy?(query: FreeBusyQuery): Promise<FreeBusyResult>;
}
```
- `list()` returns one page (`Page<T>` with `nextPageToken`) so callers can control limits; `iterate()` auto-follows Google `nextPageToken`, Microsoft `@odata.nextLink` and CalDAV sync tokens, honours `AbortSignal`, `maxItems`/`maxPages` and yields items. Both take provider-neutral query names (`limit`, `pageToken`, `timeMin`, `timeMax`, `singleEvents`, `orderBy`, `q`, `showHidden`, `showDeleted`).
- `events.update/delete` take both `calendarId` and `eventId` so they work statelessly with no prior list; delete treats Google 404/410 as success (existing friday/SDK behavior) and is documented.
- Optional low-level adapter interface `RawProvider` / `defineProvider()` allows third-party providers (same pattern as existing `ProviderAdapter` but smaller; no mandatory auth/accounts/subscriptions methods). Capabilities live on the provider/client instance rather than per-account snapshots.
- Optional `createCalendarSdk({ providers: { google, microsoft } })` isn't required for v1; provider-agnostic code can accept `CalendarProvider`. If multi-provider registry desired later, add a thin helper without storage.

### Errors (typed classes + status/retryability)
```ts
export type ErrorCode =
  | 'AUTH_REQUIRED' | 'AUTH_EXPIRED' | 'PERMISSION_DENIED' | 'NOT_FOUND'
  | 'CONFLICT' | 'RATE_LIMITED' | 'VALIDATION_FAILED'
  | 'CAPABILITY_UNSUPPORTED' | 'NETWORK_ERROR' | 'ABORTED'
  | 'PROVIDER_ERROR' | 'INTERNAL_ERROR';

export class CalendarSdkError extends Error {
  readonly code: ErrorCode;
  readonly provider: string;
  readonly status?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly requestId?: string;
  readonly raw?: unknown; // provider error body
}

export class AuthenticationError extends CalendarSdkError {}
export class PermissionDeniedError extends CalendarSdkError {}
export class NotFoundError extends CalendarSdkError {}
export class ConflictError extends CalendarSdkError {}
export class RateLimitError extends CalendarSdkError {}       // retryAfterMs populated from Retry-After
export class ValidationError extends CalendarSdkError {}
export class ProviderError extends CalendarSdkError {}
export class NetworkError extends CalendarSdkError {
  override readonly cause: unknown; // fetch/Timeout/Abort cause, retryable true except aborts
}
export function isRetryableError(error: unknown): boolean;
```
- Map HTTP status/provider error codes centrally; include `status`, `retryable`, `retryAfterMs`; preserve existing codes where possible. Never swallow auth loss into a plain `Error`. Retry policy is operation-aware: idempotent GET/DELETE retried on 408/429/5xx/network with exponential backoff+jitter; `POST create` is **not** retried on ambiguous 5xx to avoid duplicate events (only pre-send 429/503 with `Retry-After` or explicit opt-in).

### Auth / fetch example (and how friday would use it)
```ts
// calendar-sdk usage — no OAuth flow, no storage, no Node APIs
import { createGoogleProvider } from "@calendar-sdk/google";

const google = createGoogleProvider({
  getAccessToken: async () => getTokenFromYourAuthSession(), // refresh is your auth layer's job
  fetch: (input, init) => fetch(input, { ...init, /* proxy/instrument */ }),
});

const calendars = await google.calendars.list({ showHidden: false });
for await (const event of google.events.iterate(calendars.items[0].id, {
  timeMin: new Date(),
  timeMax: new Date(Date.now() + 7 * 86400_000),
  singleEvents: true,
  orderBy: "startTime",
  limit: 250,
})) {
  console.log(event.title, event.start);
}

const created = await google.events.create(calendars.items[0].id, {
  title: "Coffee",
  start: { dateTime: "2026-08-01T10:00:00Z", timeZone: "UTC" },
  end: { dateTime: "2026-08-01T10:30:00Z", timeZone: "UTC" },
  attendees: [{ email: "ada@example.com" }],
});
await google.events.update(calendars.items[0].id, created.id, { title: "Tea" });
await google.events.delete(calendars.items[0].id, created.id);
```
In friday (one provider per request; token callback closes over userId/account):
```ts
// lib/integrations/google/google-calendar.ts (post-migration sketch)
import { createGoogleProvider } from "@calendar-sdk/google";
import { getAuth } from "@/lib/auth";
import { getDb } from "@/db";

async function getProviderForUser(userId: string) {
  const googleAccount = await getGoogleAccount(userId); // Better Auth account row
  if (!googleAccount) throw new GoogleAccountNotConnectedError();
  return createGoogleProvider({
    getAccessToken: async () => {
      const { accessToken } = await getAuth().api.getAccessToken({
        body: { accountId: googleAccount.id, userId },
      });
      return accessToken;
    },
  });
}
// calendar list -> friday Calendar[]; event list/create/update/delete -> friday CalendarEvent[]
```
`@calendar-sdk/auth` stays optional for apps without an auth framework: exported pure OAuth URL/code/refresh helpers + state helpers only, no token manager; document that Better Auth/NextAuth users ignore it. `CalendarProvider` takes no OAuth client id/secret.

## 4. Packaging / DX plan

### Build tool: **tsup** (chosen) vs tsdown
- Choose **tsup 9** (already in every package): ESM-only config is small, esbuild is fast, native `.d.ts` via `dts`, multiple entries + `splitting` produce tree-shakeable shared chunks, sourcemaps, `clean`, `target: es2022`, **no minify** for libraries. Works with Node 26/CI unchanged.
- tsdown (0.23, rolldown) is compelling for ESM-first libs (unbundle mode, integrated publint/attw plugins, Node ≥22.18) but is 0.x, adds a native bundler migration and config churn with no DX difference for these small packages; revisit only if build times/rolldown features matter. Avoid maintaining two bundlers.
- Config shape per package (example core):
```ts
export default defineConfig({
  entry: { index: "src/index.ts", errors: "src/errors.ts", pagination: "src/pagination.ts" },
  format: ["esm"], dts: true, splitting: true, treeshake: true,
  sourcemap: true, clean: true, target: "es2022", minify: false,
});
```
Providers: entry `{ index: "src/index.ts" }`, `external: ["@calendar-sdk/core"]`, dependency `"@calendar-sdk/core": "workspace:^"` (rewritten on publish).
- Delete CJS condition/exports; set tsconfig `lib: ["ES2022","DOM"]`, remove `node:crypto`/`Buffer` usage; add a lint/CI check that built files contain no `node:` imports and that `esbuild --bundle --platform=browser` succeeds for every package (proves browser/Worker-safe, no Node polyfills).
- Package metadata: `type: "module"`, `sideEffects: false`, `engines: { "node": ">=20" }` (build tooling CI uses Node 26; runtime uses only web standards), `files: ["dist", "README.md"]`, `repository.directory`, `license`, `publishConfig.access = "public"`. Keep each provider as its own package so consumers only pay for the provider they import.
- `exports` example (order matters: `types` first):
```json
"exports": {
  ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" },
  "./errors": { "types": "./dist/errors.d.ts", "import": "./dist/errors.js" },
  "./pagination": { "types": "./dist/pagination.d.ts", "import": "./dist/pagination.js" }
}
```
No `main`/`require`/CJS; top-level `"types": "./dist/index.d.ts"` for older resolvers. Subpaths for core (`./errors`, `./pagination`), providers single entry plus optional `./raw-types` if useful. `sideEffects: false` + no minify/splitting gives bundlers tree-shaking.
- Package checks: add `publint` (0.3) and `@arethetypeswrong/cli` (0.18) dev deps; CI/script after build: `pnpm -r --filter './packages/**' exec publint --strict` and `pnpm --filter @calendar-sdk/core exec attw --pack .` (repeat per package or loop). These catch missing exports conditions, wrong types paths, CJS/ESM mismatches; add to root `check:packages` and CI. Add per-package READMEs (currently missing; npm pages fall back to repo) and verify `npm pack --dry-run` lists only dist + README/LICENSE, no sourcemaps if size matters (keep sourcemaps for debugging or include; decide include).

### Versioning / publishing
- Add **Changesets** (`@changesets/cli` 3.x + `@changesets/changelog-github`): `.changeset/config.json` with `baseBranch: "main"`, `access: "public"`, `updateInternalDependencies: "patch"`, `commit: false`, `ignore` private docs/examples/tests packages (or mark private), changelog generator GitHub. Recommend lockstep versioning for the public SDK packages initially via `fixed: [["@calendar-sdk/core","@calendar-sdk/google","@calendar-sdk/auth", ...]]` (or independent with internal dep bumps; fixed gives coherent “v0.1.0 everything” story and simpler docs). Start at **0.1.0** for the redesigned API; 0.0.1 was a prototype (already published 2026-07-21). Pre-1.0 semver policy: `0.x` minor may include breaking changes, patches are fixes only; publish 1.0.0 after friday migrates and the API has been dogfooded, then strict semver (breaking = major). Document deprecations one minor ahead where practical; keep `@nandan-varma/calendar-sdk` deprecated.
- **Trusted publishing/provenance**: replace tag-triggered `NPM_TOKEN` workflow with Changesets action on push to `main`:
  - `permissions: contents: write, pull-requests: write, id-token: write`
  - `changesets/action@v1` with version command `pnpm changeset version` and publish `pnpm changeset publish` (after `pnpm install --frozen-lockfile && pnpm build && pnpm check:packages`); use Node 26/npm 11.x, no `NODE_AUTH_TOKEN`; configure npm Trusted Publisher for each existing package (owner/repo `nandan-varma/calendar-sdk`, workflow filename `release.yml`, optional `npm` environment). npm OIDC trusted publishing generates provenance attestations automatically; verify first release with `npm view @calendar-sdk/core dist.attestations`. For any new package name, first publish once manually with 2FA (trusted publisher is configured per existing package) then enable it. Remove tag trigger/secret docs.
  - Keep PR validation workflow (build, typecheck, lint, format, package checks, tests) on Node 26 (add Node 22? root pnpm 11 needs Node ≥22.13; test Node 22 + 26 for runtime compatibility if desired; document engines).

### Docs plan
- Per-package **README.md** as the primary npm-facing quickstart/reference (install, 10-line usage, token-provider auth, pagination, errors, provider limitations); root README updated to new stateless API (drop storage/sync from hero if deferred).
- Keep Starlight `docs/` site for guides + reference; generate API reference from TSDoc using **TypeDoc** (`typedoc-plugin-markdown` or `starlight-typedoc`) for `core` + providers into `docs/src/content/docs/reference/api`, keeping hand-written guides (`getting-started/quickstart.mdx`, `guides/events.md`, `guides/errors.md`, provider pages) and updating `CapabilityMatrix.astro`/`ErrorCodeTable.astro` from exported metadata or trimming them to match real capabilities. Add docs link checks/build to CI.
- Examples: update `examples/quickstart.ts`, `examples/google-oauth.ts`, `examples/sync-worker.ts` (sync examples only if retained), add `examples/google-token-provider.ts` (friday-style Workers/serverless callback), and run `examples` typecheck + quickstart against mock in CI.
- README: document migration from 0.0.1, auth-vs-SDK split, runtime support matrix, semver policy.

### Test strategy
- Keep **Vitest**; fix test/build coupling by aliasing `@calendar-sdk/core` to `packages/core/src/index.ts` (and provider sources) in provider vitest configs so fresh `pnpm test` passes without prebuild; CI still builds separately for package checks.
- Add **recorded JSON fixtures** under `packages/providers/<p>/tests/fixtures/` (real-shaped Google calendarList/events list/insert/patch/error/watch payloads including timed, all-day, recurring instance, cancelled/deleted, attendees + organizer.self, htmlLink, nextPageToken, 401/403/404/409/410/429 with Retry-After, 5xx) and assert request URL/query/body + canonical mapping + pagination across pages. Use **MSW v2** (`msw/node`) for transport-level tests (retry/backoff/abort/429 `Retry-After`/idempotency: POST not retried) while using injectable `fetch` stubs for fast unit tests; never hit live APIs in CI (gate existing integration suites behind explicit `pnpm test:integration` + env, and skip cleanly otherwise).
- Add contract tests for errors (subclass/status/retryable/retryAfterMs), async iterator pagination/maxItems/signal abort, token callback invoked per request and its errors propagate (no silent fallback), and all-day exclusive-end helpers. Add type tests (`expectTypeOf`) and packaging/runtime smoke: `publint`, `attw`, browser-platform esbuild bundle, and a small Node + Cloudflare Workers/Bun smoke (at minimum Node 22/26 CI + esbuild browser bundle; optional `@cloudflare/vitest-pool-workers` test importing providers and mocking fetch). Target meaningful coverage (e.g. ≥85% lines for core/adapters) without chasing 100%.
- Examples/quickstart execution as test; `docs` build check.

## 5. Migration plan for friday

Assumes calendar-sdk 0.1.0 published (or consumed via `pnpm pack`/workspace during development).

1. **Add dependency** in friday: `pnpm add @calendar-sdk/google @calendar-sdk/core` (versions pinned per Changesets; @calendar-sdk/google depends on core). Confirm Worker build bundle contains no Node builtins (esbuild/vite build succeeds without nodejs_compat; Workers compatibility date already has nodejs_compat by default but code must not need it).
2. **Adapter boundary**: rewrite `lib/integrations/google/google-calendar.ts` (and optionally split mapper into `lib/integrations/google/map-event.ts`):
   - Keep app-level DB/auth functions unchanged: `isGoogleCalendarConnected` (:68-74), `getSelectedCalendarIds` (:229-247), `updateSelectedCalendars` (:417-438), `getGoogleAccount` (:59-66).
   - Replace hand-written `fetch`/`googleCalendarRequest` (:45-115) with a per-user/per-request `createGoogleProvider` whose `getAccessToken` closure calls `getAuth().api.getAccessToken({ body: { accountId, userId } })`; preserve the “Google account not connected” failure and log scopes as today.
   - Rewrite exported operations on the stateless client: `fetchGoogleCalendars` → `google.calendars.iterate({ showHidden:false, showDeleted:false })` (or `list` + loop) mapped to the fields routes need; `getGoogleCalendar` → check the listed calendars; `fetchGoogleEvents` → `google.events.list(calendarId, { limit:250, singleEvents:true, orderBy:"startTime", timeMin, timeMax })` (or `iterate` if intentional pagination improvement); `fetchAllSelectedCalendarEvents` keeps the selected-id loop + per-calendar try/catch/log; `createGoogleEvent`/`updateGoogleEvent`/`deleteGoogleEvent` → `google.events.create/update/delete(calendarId, eventId, ...)` statelessly (no pre-list required).
   - Map friday inputs/outputs in one place: friday's Date/inclusive-all-day model ↔ SDK `EventDateTime` (all-day end: friday inclusive → SDK/Google exclusive `addDays(end,1)`; list direction: SDK exclusive `{date}` → friday `parseISO` local midnight + `endOfDay(subDays(exclusiveEnd,1))` with fallback/clamp exactly as old `transformGoogleEventToCalendarEvent` :127-158); title fallback `"Untitled Event"` (ensure SDK doesn't substitute `"(No title)"`); `editable = hasWriteAccess && (organizer.self === true || !organizer)` (:160-163); attendees → emails; htmlLink; recurringEventId; calendar color mapping; preserve old behavior for missing ids/dates.
   - Preserve HTTP JSON contracts exactly (`CalendarEventResponse` / `GoogleCalendarResponse` shapes in `lib/schemas/calendar.ts`), or update route mapping only if JSON stays identical; UI/hooks unchanged.
3. **Update call sites** (expected): `app/(app)/api/events/route.ts` (toCalendars/transform/fields; :91-128, create/update/delete), `app/(app)/api/calendars/route.ts` (toCalendarResponse fields), `app/(app)/api/integrations/google/route.ts` (scope/DB functions only, likely unchanged), `tools/calendar-tools.ts` (event accessors: title/start/end/attendees/htmlLink/location), and any `calendar_preference` code; remove obsolete wire `GoogleCalendar`/`GoogleEvent` interfaces from `google-calendar.ts` and use SDK canonical types internally.
4. **Tests**:
   - Update the 3 route-test module mocks/types (`events/route.test.ts:4-6,44`, `calendars/route.test.ts:3,35`, `integrations/google/route.test.ts:29`) where fixtures/types reference removed wire interfaces; route assertions should stay behavior-identical.
   - Add `lib/integrations/google/google-calendar.test.ts` (and/or mapper tests) using real `@calendar-sdk/google` with injected fake `fetch` and a fake `getAccessToken`: assert token callback result is used as Bearer; calendarList query has `showHidden=false&showDeleted=false`; events list query maps limit→maxResults/singleEvents/orderBy/timeMin/timeMax; create/update/delete verbs/bodies (including all-day exclusive end, timed timeZone, attendees, partial patch/empty description); mapping all-day/timezone/organizer/editable/htmlLink/color/recurrence; per-calendar error isolation; typed errors for 401/403/404/429/5xx; no storage/DB access from SDK layer. Add a test proving delete/update work without a prior list (the gap in today's SDK).
   - Keep existing unit tests (`lib/schemas/calendar.test.ts`, `lib/api.test.ts`, route tests) passing; run `pnpm test` (node:test, 89+ tests), `pnpm exec tsc --noEmit`, `pnpm run lint`/`biome check`, `NEXT_PUBLIC_APP_URL=... pnpm run build`, smoke script; Playwright e2e unchanged (Google connect flow is Better Auth; run if credentials available).
5. **Rollout**: publish SDK 0.1.0 first; land friday PR on branch, verify local Workers preview + real dev Neon sign-up/session; verify GET/POST/PATCH/DELETE /api/events against fake fetch/unit tests and (if available) a manual Google test account; deploy via existing Cloudflare process; rollback = revert friday commit (SDK is additive dependency; old adapter remains in git history). Follow-up once stable: migrate calendar tools or other consumers; keep `@calendar-sdk/auth` unused in friday (Better Auth remains auth source).

## 6. Open questions for the owner

1. **Name/scope**: keep `@calendar-sdk/*` (already owned/published at 0.0.1) and leave unscoped `calendar-sdk` unclaimed, or also claim `calendar-sdk` as a meta package/redirect? (Checked 2026-12-17: `@calendar-sdk/{core,google,auth,microsoft,caldav,mock}` exist at 0.0.1; old `@nandan-varma/calendar-sdk` deprecated; `calendar-sdk`, `@calendar-sdk/cli`, `@calendar-sdk/ics` are 404/unclaimed.) Recommend keeping `@calendar-sdk/*`.
2. **Version/publish**: publish redesigned API as `0.1.0` (or 1.0.0 if happy to freeze immediately)? Confirm npm Trusted Publisher setup for each package + Changesets lockstep group; okay to deprecate/leave 0.0.1?
3. **Scope for v1**: stateless provider clients only, or keep stateful `createCalendarSdk`/storage/sync/webhook suites as an optional separate package? Which providers ship as first-class in v1: Google first (friday), Microsoft/CalDAV kept experimental (they need porting to new stateless interface and fixes, e.g. Microsoft subscription get unimplemented, CalDAV Buffer)? Recommend v1 = core + Google + mock + optional auth; port Microsoft/CalDAV next.
4. **Models/naming**: okay to break `DateTimeValue` naming/`timezone`→`timeZone`, use stateless `Event` with provider ids and add `htmlLink`/`organizer` (friday needs them)? Or preserve existing canonical model field names for 0.0.1 compatibility? Also confirm `title` default policy (no SDK-invented "(No title)" so friday can keep "Untitled Event").
5. **Auth package**: keep `@calendar-sdk/auth` as optional OAuth-only helper (recommended, remove its duplicate token manager) vs remove it and document bring-your-own-auth only?
6. **Features deferred**: freeBusy/conference/attachments/recurrence expansion/sync/webhooks/subscriptions — keep in v1 or explicitly defer/fix later? Any deadline/consumers besides friday? Should we add `calendar-sdk` new packages (e.g. `@calendar-sdk/ics`) later?
7. **Compatibility floor**: target Node ≥20 vs ≥22 (pnpm 11 dev requires ≥22.13; CI currently Node 26), and do you want browser/Workers smoke tests in CI (esbuild browser bundle, optional Workers pool)?


## 7. What shipped (0.1.0)

Owner decisions applied:
- Keep the `@calendar-sdk/*` names; release **0.1.0** for all six packages in lockstep via Changesets (fixed group). Publishing now uses **npm Trusted Publishing (GitHub OIDC)**: the `NPM_TOKEN` secret was removed. `.github/workflows/release.yml` uses the Changesets v3 sub-actions (`changesets/action/select-mode`, `version`, `pack`, `publish` @v2, per changesets.dev/guide/automating#how-do-i-run-the-version-and-publish-commands): `select-mode` picks version vs publish (and emits a publish plan artifact), `version` opens/updates the Version Packages PR, `pack` builds and packs publishable tarballs with `pnpm` (rewriting `workspace:^` → `^0.1.0`), and `publish` (the only job with `id-token: write`) publishes them. `@changesets/cli` 3.2 resolves the publish tool to `pnpm publish`; pnpm 11.15.1 supports OIDC trusted publishing (pnpm release notes v11.0.7 made OIDC take precedence in `pnpm publish`; v11.1.3 fixed the setup-node `.npmrc` placeholder case; the workflow no longer sets `registry-url`). Provenance is automatic under trusted publishing. Node 26's npm 11.21.3 is printed/asserted `>= 11.5.1` in pack/publish jobs. The workflow triggers on package-affecting pushes to `main`, `v*` tags and `workflow_dispatch`, and only the publish job gets `id-token: write`.
- **Stateless provider clients only.** Removed `createCalendarSdk`, storage adapters (including Postgres/Redis stubs), accounts/calendars/events/availability/subscriptions services, token manager, sync engine, webhooks, hooks, logger and the private `packages/tests` placeholder. Git history keeps them.
- Shipped first-class: `core`, `google`, `microsoft`, `mock`, `auth` (Microsoft ported with fixture tests and documented limitations). `caldav` is ported to the same interface with fixture tests and marked **experimental** (update rewrites VEVENT, no pagination/q/orderBy, fixture-only verification).
- Node ≥ 22, ESM only, web standards only, zero runtime dependencies, `sideEffects: false`, no minify, `types`-first exports. `core` also exposes `./errors`, `./pagination`, `./transport`.
- `@calendar-sdk/auth` exports pure OAuth helpers only (`createAuthorizationUrl`, `exchangeCode`, `refreshAccessToken`, `revokeToken`, `createState`, `verifyState`, `isTokenExpired`); no token manager or auth flow wrapper. It depends on `core` for typed errors.
- Models: `Event` (not `CalendarEvent`), `EventDateTime` (not `DateTimeValue`), `timeZone` (not `timezone`), `Page<T>`, top-level Google `organizer` with `self`, `htmlLink`, no invented title fallback (`title` is provider value or `''`), `raw` on every model.
- Bugs fixed from section 1: Google `showHidden`/`showDeleted` params; empty-id mapper calls removed (`calendarId` populated from the argument); organizer from Google's top-level `organizer`; pagination preserved everywhere (`Page.nextPageToken` + `iterate`); POST event creation is not retried on ambiguous 5xx/network failures (only pre-send 429/503, unless `idempotent: true`); no `node:crypto`/`Buffer` usage (Web Crypto/TextEncoder/btoa only); no duplicated `SDK_VERSION` (the synthetic User-Agent header was removed because browser fetch forbids it anyway).
- v1 features: calendars list/iterate; events list/iterate/get/create/update/delete statelessly by `calendarId` + `eventId`; `freeBusy`; Google conference + attachments on create/update when requested and `EventOptions.sendUpdates` actually sent; `EventOptions.conferenceDataVersion`; injectable `fetch`; `AbortSignal` and `maxItems`/`maxPages` on iteration. Deferred: sync, webhooks/subscriptions, server-side storage.

### Final API surface

`@calendar-sdk/core` root plus subpaths `./errors`, `./pagination`, `./transport`:
- Types: `TokenProvider`, `EventDate`, `EventDateTimeValue`, `EventDateTime`, `CalendarAccessRole`, `Calendar`, `AttendeeStatus`, `Attendee`, `Organizer`, `EventStatus`, `EventTransparency`, `EventVisibility`, `ConferenceEntryPoint`, `ConferenceData`, `EventConferenceInput`, `Attachment`, `EventAttachmentInput`, `Event`, `AttendeeInput`, `CreateEventInput`, `UpdateEventInput`, `RequestOptions`, `ListCalendarsQuery`, `ListEventsQuery`, `IterateOptions`, `EventOptions`, `Page<T>`, `FetchLike`, `HttpMethod`, `RetryOptions`, `QueryParams`, `TransportConfig`, `TransportRequest`, `TransportResponse<T>`, `Transport`, `ProviderId`, `ProviderCapabilities`, `CalendarMethods`, `EventMethods`, `FreeBusyQuery`, `FreeBusyStatus`, `FreeBusyBlock`, `FreeBusyError`, `FreeBusyResult`, `CalendarProvider`, `CalendarProviderDefinition`, `ErrorCode`, `ErrorDetails`, `AuthenticationErrorDetails`, `HttpErrorOptions`.
- Functions/classes: `isAllDay`, `toDate`, `defineProvider`, `paginate`, `CalendarSdkError`, `AuthenticationError`, `PermissionDeniedError`, `NotFoundError`, `ConflictError`, `ValidationError`, `RateLimitError`, `ProviderError`, `NetworkError`, `AbortError`, `UnsupportedError`, `isCalendarSdkError`, `isRetryableError`, `parseRetryAfter`, `mapHttpError`, `createTransport`, `defaultRetryOptions`.

`@calendar-sdk/google`: `createGoogleProvider` + `GoogleProvider`, `GoogleProviderConfig` + wire types (`GoogleEvent`, `GoogleCalendarListEntry`, `GoogleEventsResponse`, `GoogleFreeBusyResponse`, …).

`@calendar-sdk/microsoft`: `createMicrosoftProvider` + `MicrosoftProvider`, `MicrosoftProviderConfig` + wire types (`GraphEvent`, `GraphCalendar`, `GraphRecurrence`, …).

`@calendar-sdk/caldav`: `createCalDavProvider` + `CalDavProvider`, `CalDavProviderConfig`.

`@calendar-sdk/mock`: `createMockProvider` + `MockProvider`, `MockProviderConfig`, `MockCalendarSeed`, `MockEventSeed`.

`@calendar-sdk/auth`: `createAuthorizationUrl`, `exchangeCode`, `refreshAccessToken`, `revokeToken`, `createState`, `verifyState`, `isTokenExpired` + `OAuthProvider`, `TokenSet`, `OAuthClientConfig`, `AuthorizationUrlOptions`.

### Packaging, CI and tests

- tsup ESM-only builds (no minify, splitting for core, sourcemaps), `publint --strict`, `attw --pack`, an esbuild `platform: "browser"` bundle of every export, a dist scan for Node-only APIs and a Node ESM import smoke run in `pnpm check:packages` (also in CI).
- Root Vitest config aliases every workspace package to its source, so `pnpm test` passes on a clean checkout without a build. CI runs `test` before `build`, on Node 22 and 26, then build, typecheck, lint, format check, package checks, the mock quickstart and the docs build.
- Tests use recorded JSON/XML fixtures and injected fake fetch (no live API calls): 119 tests across core, auth and all four providers covering mapping, pagination, abort, retries, typed errors, Retry-After, free/busy and CRUD without prior list.
- `@calendar-sdk/*` packages have per-package READMEs; root README, examples (mock quickstart, Better-Auth-style token provider, Google OAuth flow) and the Starlight docs site are rewritten for the stateless API. `SPEC.md` and obsolete docs pages were removed.

### Differences from the plan above

- No MSW dependency; tests use injectable fake `fetch` helpers with fixtures (the plan allowed either).
- No TypeDoc pipeline; reference pages are written by hand (keeps the docs build light for 0.1.0).
- CalDAV stays experimental and requires a `calendarHomeUrl` (the calendar-home collection URL) rather than `serverUrl`.
- Provenance is automatic via npm Trusted Publishing (GitHub OIDC) with `id-token: write` in the publish job; `NPM_TOKEN`/`NODE_AUTH_TOKEN`/`NPM_CONFIG_PROVENANCE` are gone. Trust is configured per package on npm with `npm trust github <pkg> --file release.yml --repo nandan-varma/calendar-sdk`.

### Follow-up (2026-12-18): npm Trusted Publishing

The leader configured npm Trusted Publishing (GitHub OIDC) for all six packages. The release workflow was rewritten for the current Changesets v3 Trusted Publishing setup (select-mode → version OR pack → publish), dropping the `NPM_TOKEN` secret, `NODE_AUTH_TOKEN` and `NPM_CONFIG_PROVENANCE` env vars, and keeping `id-token: write` only on the publish job. `changeset publish` really publishes through `pnpm publish <tarball>` (changesets `getPublishTool` selects pnpm from `packageManager`; tarballs come from the pack action, which preserves the `workspace:^` → `^0.1.0` rewrite); pnpm 11.15.1 supports OIDC trusted publishing per pnpm v11.0.7/v11.1.3 release notes, so no custom npm-publish script was needed. `changeset publish-plan` and `changeset pack` were verified locally tokenlessly (all six 0.1.0 tarballs produced; `@calendar-sdk/google` depends on `@calendar-sdk/core ^0.1.0`).
