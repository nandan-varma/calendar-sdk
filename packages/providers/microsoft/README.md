# @calendar-sdk/microsoft

Stateless Microsoft Graph (Outlook) calendar provider for calendar-sdk. Zero runtime dependencies. Supports the same core `CalendarProvider` surface as the Google provider with the documented limitations below.

```bash
npm install @calendar-sdk/core @calendar-sdk/microsoft
```

## Quickstart

```ts
import { createMicrosoftProvider } from "@calendar-sdk/microsoft";

const outlook = createMicrosoftProvider({ getAccessToken: () => getGraphToken() });
const calendars = await outlook.calendars.list();
const calendarId = calendars.items[0]!.id;

for await (const event of outlook.events.iterate(calendarId, {
  timeMin: new Date(),
  timeMax: new Date(Date.now() + 7 * 86400_000),
})) {
  console.log(event.title, event.start, event.organizer?.email);
}
```

## Authentication

`getAccessToken` is called once per HTTP request. Acquire and refresh Microsoft Graph tokens in your own auth layer (Better Auth, MSAL, NextAuth, …). Request `Calendars.ReadWrite` (and `offline_access` if you handle refresh). Requests send `Authorization: Bearer …` and `Prefer: outlook.timezone="UTC"`.

Optional config: `fetch`, `baseUrl` (default `https://graph.microsoft.com/v1.0`), `headers`, `retry`.

## API

- `calendars.list/iterate` — GET `/me/calendars`; `pageToken` is the Graph `@odata.nextLink` URL and is followed automatically by `iterate()`. Maps `id`, `name`, `color` (`hexColor`, else `color`), `primary` (`isDefaultCalendar`), `accessRole` (`reader` when `canEdit === false`), `readOnly`, `raw`.
- `events.list/iterate(calendarId, query)` — GET `/me/calendars/{id}/calendarView` with `startDateTime`, `endDateTime`, `$top`. If no range is passed it defaults to now → now + 30 days. `orderBy`/`singleEvents` are accepted for interface compatibility (Graph calendarView already expands instances and orders by start). `q`, `showDeleted` throw `UnsupportedError`.
- `events.get(calendarId, eventId)` — GET `/me/calendars/{id}/events/{eventId}`.
- `events.create(calendarId, input, opts)` — POST to the calendar's `/events`. Maps `title` → `subject`, `description` → text body, `location`, `attendees` (optional/required), `transparency`/`status` → `showAs`, `visibility: "private"` → `sensitivity: "private"`, all-day events to midnight with `isAllDay: true`, and one `RRULE:` line to Graph `recurrence`.
- `events.update(calendarId, eventId, patch, opts)` — PATCH with only supplied fields. When updating recurrence without `patch.start`, the provider fetches the event once to resolve the series start date. `recurrence: null` clears recurrence.
- `events.delete(calendarId, eventId)` — DELETE; 404/410 resolves as success.
- `freeBusy({ timeMin, timeMax, calendars, timeZone? })` — POST `/me/calendar/getSchedule`; maps statuses to `free`, `busy`, `tentative`, `unknown` and returns `raw`.

## Limitations

- `conference` and `attachments` are not implemented and throw `UnsupportedError`; capabilities report them `false`.
- Recurrence conversion supports the common RRULE subset (FREQ daily/weekly/monthly/yearly, INTERVAL, COUNT/UNTIL, BYDAY incl. ordinals, BYMONTHDAY, BYMONTH). `EXDATE`/`RDATE` are not supported.
- Graph has no writable "cancelled" state: creating a cancelled event throws `UnsupportedError`; cancelled events read back with `status: "cancelled"` from `isCancelled`.
- `visibility: "public"` is not representable and maps to `default`; `confidential`/`personal` read back as `private`.
- `organizer.self` is not provided by Graph and is left `undefined`.
- Timed values are normalised to RFC 3339 UTC instants with the original `timeZone` preserved; `toDate()` always returns the right instant.
- Event/all-day mapping uses `Prefer: outlook.timezone="UTC"`; time zones are converted with `Intl`.

## Errors, pagination and retries

All core error types are used: 401 `AuthenticationError`, 403 `PermissionDeniedError`, 404 `NotFoundError`, 429 `RateLimitError` (with `retryAfterMs` from `Retry-After`), 5xx `ProviderError`. Retry policy is the shared transport policy: idempotent calls retry; POST creates only retry on pre-send 429/503.

```ts
const page = await outlook.events.list(calendarId, { limit: 50 });
// page.nextPageToken is the nextLink URL
const next = await outlook.events.list(calendarId, { pageToken: page.nextPageToken });
```

Every calendar and event carries the unmodified Graph resource in `raw` (typed as `GraphEvent` etc., exported from the package).
