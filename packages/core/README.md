# @calendar-sdk/core

Provider-agnostic models, the `CalendarProvider` interface, typed errors, pagination and the shared retrying transport. Zero runtime dependencies, ESM only, web standards only.

```bash
npm install @calendar-sdk/core
```

Most apps install a provider package (for example [`@calendar-sdk/google`](../providers/google)) which depends on core; install core directly when you write a provider or want the types/errors alone.

## Quickstart

```ts
import { isRetryableError, toDate } from "@calendar-sdk/core";
import { createGoogleProvider } from "@calendar-sdk/google";

const provider = createGoogleProvider({ getAccessToken: () => token });
for await (const event of provider.events.iterate("primary", { maxItems: 50 })) {
  console.log(event.title, toDate(event.start));
}
```

## Exports

Main entry: `@calendar-sdk/core`. Focused subpaths: `@calendar-sdk/core/errors`, `@calendar-sdk/core/pagination`, `@calendar-sdk/core/transport`.

### Models

- `Calendar` — `id`, `name`, `description?`, `timeZone?`, `color?`, `primary`, `accessRole`, `hidden`, `readOnly`, `raw`.
- `Event` — `id`, `calendarId`, `title` (provider value or `''`, never an invented fallback), `description?`, `location?`, `start`, `end`, `allDay`, `status`, `transparency`, `visibility`, `attendees`, `organizer?` (`email`, `displayName?`, `self?`), `htmlLink?`, `recurringEventId?`, `recurrenceMaster`, `recurrence?`, `conference?`, `attachments`, `etag?`, `createdAt?`, `updatedAt?`, `raw`.
- `EventDateTime` — `{ date: 'YYYY-MM-DD' }` for all-day values (end is **exclusive**) or `{ dateTime: RFC3339, timeZone? }` for timed values. Helpers: `isAllDay()`, `toDate()` (all-day dates resolve to UTC midnight).
- Inputs: `CreateEventInput`, `UpdateEventInput`, `AttendeeInput`, `EventConferenceInput`, `EventAttachmentInput`.
- Queries: `ListCalendarsQuery`, `ListEventsQuery`, `IterateOptions`, `EventOptions`, `RequestOptions`, `FreeBusyQuery`.

### Provider interface

```ts
interface CalendarProvider {
  readonly id: ProviderId;
  readonly capabilities: ProviderCapabilities;
  calendars: { list(query?): Promise<Page<Calendar>>; iterate(query?): AsyncGenerator<Calendar> };
  events: {
    list(calendarId, query?): Promise<Page<Event>>;
    iterate(calendarId, query?): AsyncGenerator<Event>;
    get(calendarId, eventId, options?): Promise<Event>;
    create(calendarId, input, options?): Promise<Event>;
    update(calendarId, eventId, patch, options?): Promise<Event>;
    delete(calendarId, eventId, options?): Promise<void>;
  };
  freeBusy?(query: FreeBusyQuery): Promise<FreeBusyResult>;
}
```

`delete()` is idempotent: a provider 404/410 means the event is already gone and resolves.

### Writing a provider

Implement a `CalendarProviderDefinition` (just `list` for each collection plus the event methods you support) and pass it to `defineProvider()`. It creates the standard `iterate()` methods using `paginate()`, and honours `maxItems`, `maxPages` and `AbortSignal`.

```ts
import { createTransport, defineProvider, type Calendar, type Event, type Page } from "@calendar-sdk/core";

export function createAcmeProvider(config: { getToken: () => Promise<string>; fetch?: typeof fetch }) {
  const transport = createTransport({ provider: "acme", baseUrl: "https://api.acme.test", fetch: config.fetch });
  return defineProvider({
    id: "acme",
    capabilities: {
      events: { create: true, update: true, delete: true, conference: false, attachments: false },
      freeBusy: false,
    },
    calendars: {
      list: async (query): Promise<Page<Calendar>> => {
        const headers = { Authorization: `Bearer ${await config.getToken()}` };
        const { data } = await transport.request<{ items: any[]; next?: string }>({
          path: "/calendars",
          query: { cursor: query?.pageToken, limit: query?.limit },
          headers,
          signal: query?.signal,
        });
        return {
          items: data.items.map((raw) => ({
            id: raw.id, name: raw.name ?? "", primary: false, accessRole: "owner",
            hidden: false, readOnly: false, raw,
          })),
          nextPageToken: data.next,
        };
      },
    },
    events: {
      list: async (calendarId, query): Promise<Page<Event>> => {
        /* ...map provider JSON to Event, preserve raw, return nextPageToken... */
        throw new Error("not implemented in this snippet");
      },
      get: async () => { throw new Error("not implemented"); },
      create: async () => { throw new Error("not implemented"); },
      update: async () => { throw new Error("not implemented"); },
      delete: async () => { throw new Error("not implemented"); },
    },
  });
}
```

Guidelines: use the shared transport (or `mapHttpError`) so errors are typed; check response shapes and throw `ProviderError`; preserve the unmodified payload in `raw`; never fabricate display fallbacks such as `"(No title)"`.

### Errors

Every failure is a `CalendarSdkError` (or subclass) with `code`, `provider`, `status?`, `retryable`, `retryAfterMs?`, `requestId?`, `raw?` and `cause?`:

| Class | Code | Retryable by default |
|---|---|---|
| `AuthenticationError` | `AUTH_REQUIRED`, `AUTH_EXPIRED` | no |
| `PermissionDeniedError` | `PERMISSION_DENIED` | no |
| `NotFoundError` | `NOT_FOUND` (404/410) | no |
| `ConflictError` | `CONFLICT` | no |
| `ValidationError` | `VALIDATION_FAILED` | no |
| `RateLimitError` | `RATE_LIMITED` (429, 403 rate limit) | yes |
| `UnsupportedError` | `CAPABILITY_UNSUPPORTED` | no |
| `ProviderError` | `PROVIDER_ERROR` (5xx) | yes |
| `NetworkError` | `NETWORK_ERROR` (network, timeout) | yes |
| `AbortError` | `ABORTED` | no |

Helpers: `isCalendarSdkError()`, `isRetryableError()`, `mapHttpError()`, `parseRetryAfter()`.

```ts
try {
  await provider.events.get(calendarId, eventId);
} catch (error) {
  if (isCalendarSdkError(error) && error.code === "RATE_LIMITED") {
    console.log(error.retryAfterMs, error.raw);
  }
}
```

### Pagination

`list()` returns `{ items, nextPageToken? }` for manual control. `iterate()` follows `nextPageToken` and supports `maxItems`, `maxPages` and `signal`. The standalone `paginate(fetchPage, options)` helper is exported for reuse.

### Transport

`createTransport({ provider, baseUrl?, fetch?, headers?, timeoutMs?, retry? })` returns a `Transport` with `request<T>()`. Retries GET/HEAD/PUT/PATCH/DELETE on 408/429/5xx/network errors; POST is only retried on pre-send 429/503 (or when marked `idempotent: true`), so a timed-out create never duplicates an event. `Retry-After` is honoured (seconds or HTTP-date, capped by `maxRetryAfterMs`). Defaults: 2 retries, 500 ms initial backoff, 5 s max backoff, 30 s timeout.
