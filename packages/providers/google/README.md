# @calendar-sdk/google

Stateless Google Calendar API v3 provider for calendar-sdk. Zero runtime dependencies.

```bash
npm install @calendar-sdk/core @calendar-sdk/google
```

## Quickstart (10 lines)

```ts
import { createGoogleProvider } from "@calendar-sdk/google";

const google = createGoogleProvider({ getAccessToken: () => getTokenFromYourAuthSession() });

const calendars = await google.calendars.list({ showHidden: false });
const calendarId = calendars.items.find((c) => c.primary)?.id ?? calendars.items[0]!.id;

for await (const event of google.events.iterate(calendarId, {
  timeMin: new Date(), timeMax: new Date(Date.now() + 7 * 86400_000),
  singleEvents: true, orderBy: "startTime", limit: 250,
})) {
  console.log(event.title, event.start, event.htmlLink);
}
```

## Authentication

`createGoogleProvider` takes only a token callback — no OAuth client id/secret, no token cache. `getAccessToken` is called once per HTTP request (including each page of an iterator); refresh tokens in your auth layer.

```ts
// Better Auth example: one provider per request, closed over the user's account.
const google = createGoogleProvider({
  getAccessToken: async () => {
    const { accessToken } = await getAuth().api.getAccessToken({
      body: { accountId: googleAccount.id, userId },
    });
    return accessToken;
  },
});
```

Errors thrown by `getAccessToken` propagate unchanged. An empty token throws `AuthenticationError`. If you don't have an auth framework, `@calendar-sdk/auth` has optional OAuth helpers. Request the narrowest scope: `calendar`, `calendar.events`, `calendar.readonly`, or `calendar.freebusy`.

```ts
const provider = createGoogleProvider({
  getAccessToken,
  fetch: (input, init) => fetch(input, init), // optional: proxy/instrument/test
  retry: { maxRetries: 3 },                  // optional
  headers: { "X-App": "my-app" },            // optional
});
```

## API

### Calendars

```ts
google.calendars.list({ showHidden?: boolean, showDeleted?: boolean, limit?: number, pageToken?: string, signal? })
google.calendars.iterate({ ...query, maxItems?, maxPages? })  // for await
```

Maps `id`, `name` (empty string when absent), `description`, `timeZone`, `color` (Google `backgroundColor`), `primary`, `accessRole`, `hidden`, `readOnly` and `raw`. Only listing is exposed in 0.1.0; calendar creation/ACL management is not part of the stateless surface.

### Events

```ts
google.events.list(calendarId, { limit, pageToken, timeMin, timeMax, singleEvents, orderBy, q, showDeleted, timeZone, signal })
google.events.iterate(calendarId, { ...query, maxItems, maxPages })  // for await
google.events.get(calendarId, eventId)
google.events.create(calendarId, input, { sendUpdates?, conferenceDataVersion?, signal? })
google.events.update(calendarId, eventId, patch, { sendUpdates?, ... })
google.events.delete(calendarId, eventId, { sendUpdates? })
google.freeBusy({ timeMin, timeMax, calendars, timeZone? })
```

- `limit` maps to `maxResults`. `get/update/delete` work without a prior list call.
- All-day events use `{ date: "2026-08-08" }` and **exclusive** `end`. Timed events use `{ dateTime, timeZone? }`.
- `title` is Google's `summary` or `""` — the SDK never invents a fallback like `"(No title)"`.
- `organizer` comes from Google's top-level `organizer` (with `self`); `htmlLink`, `iCalUid`, `recurringEventId`, `recurrence`, `conference`, `attachments`, `etag`, timestamps and `raw` are preserved.
- `create`/`update` send `conference` (Google Meet `createRequest`, automatically with `conferenceDataVersion=1`) and `attachments` (with `supportsAttachments=true`). `recurrence: null` on update clears recurrence.
- `sendUpdates: "all" | "externalOnly" | "none"` is sent on create/update/delete.
- `delete` treats 404/410 as success (idempotent).

## Pagination

`list()` returns one page `{ items, nextPageToken }`. `iterate()` follows `nextPageToken` automatically:

```ts
for await (const event of google.events.iterate(calendarId, { maxItems: 100 })) {
  // ...
}
```

Pass `signal: controller.signal` to cancel between pages. Requesting more pages: call `list({ pageToken })` manually.

## Errors and retries

`401` → `AuthenticationError` (`AUTH_REQUIRED`), `403` → `PermissionDeniedError` (or `RateLimitError` for Google rate-limit reasons), `404/410` → `NotFoundError`, `409` → `ConflictError`, `429` → `RateLimitError` with `retryAfterMs` from `Retry-After`, `5xx` → `ProviderError`. All carry `status`, `retryable`, `raw`, `provider: "google"`.

Retries are built in: idempotent GET/PATCH/DELETE requests retry on 408/429/5xx/network errors; POST create is **not** retried on ambiguous 5xx/network failures (so it can't create duplicates), only on pre-send 429/503 with explicit delay.

## Not included (0.1.0)

Incremental sync tokens, watch channels/webhooks, calendar creation/ACL management, move/duplicate and server-side reminder expansion. Use `singleEvents: true` to expand recurring instances, and `raw` (typed as `GoogleEvent` etc.) for any provider field not on `Event`.
