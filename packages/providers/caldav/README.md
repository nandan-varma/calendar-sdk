# @calendar-sdk/caldav

> **Experimental.** The CalDAV provider implements the same `CalendarProvider` interface as the other providers and is covered by fixture tests for calendar discovery, events CRUD and free/busy, but it has not been verified against live iCloud/Fastmail/Nextcloud servers. Server-specific extensions (sharing, alarms, attendee scheduling, push) are not supported, and update rewrites the VEVENT (dropping unknown iCalendar properties). Check the limitations below before using it in production.

Stateless CalDAV provider for calendar-sdk, using HTTP Basic auth. Zero runtime dependencies.

```bash
npm install @calendar-sdk/core @calendar-sdk/caldav
```

## Quickstart

```ts
import { createCalDavProvider } from "@calendar-sdk/caldav";

const caldav = createCalDavProvider({
  calendarHomeUrl: "https://caldav.icloud.com/1234567890/calendars/",
  username: "ada@example.com",
  password: process.env.ICLOUD_APP_PASSWORD!,
});

for await (const calendar of caldav.calendars.iterate()) {
  console.log(calendar.id, calendar.name);
  for await (const event of caldav.events.iterate(calendar.id)) {
    console.log(event.title, event.start);
  }
}
```

`calendarHomeUrl` is your CalDAV **calendar-home collection** URL (the collection that contains your calendar collections), and it must be reachable over https. For iCloud use an app-specific password. Requests include `Authorization: Basic …` encoded with the Web `TextEncoder`/`btoa` APIs — no Node `Buffer`.

## What is supported

- `calendars.list/iterate` — `PROPFIND Depth: 1` on `calendarHomeUrl`, returning calendar collections with `id` (absolute collection URL), `name` (`displayname`, else `''`), `description`, `timeZone` (from `calendar-timezone` `TZID`), `color` (Apple calendar-color, `#RRGGBBAA` → `#RRGGBB`), `accessRole: 'owner'`, `raw`.
- `events.list/iterate(calendarId, { timeMin?, timeMax? })` — `REPORT calendar-query` with `calendar-data`, parsing VEVENT properties (UID, SUMMARY, DESCRIPTION, LOCATION, DTSTART/DTEND/DURATION, ORGANIZER, ATTENDEE, RRULE/RDATE/EXDATE, STATUS, TRANSP, CLASS, CREATED/LAST-MODIFIED). Event `id` is the resource filename without `.ics`.
- `events.get(calendarId, eventId)` — GET `{calendarId}/{eventId}.ics`.
- `events.create(calendarId, input)` — PUT a new `VCALENDAR` with a random UUID UID and `If-None-Match: *`; text is RFC 5545 escaped (commas, semicolons, backslashes, newlines).
- `events.update(calendarId, eventId, patch)` — GET the existing resource, merge supplied fields, PUT the rebuilt VEVENT back. Only supplied fields change.
- `events.delete(calendarId, eventId)` — DELETE; 404/410 resolves as success.
- `freeBusy({ timeMin, timeMax, calendars })` — `REPORT free-busy-query` per calendar, parsing `FREEBUSY` periods into busy/tentative/free blocks.
- `raw` on each event contains `{ ics, href, etag, uid }`.

## Limitations (experimental)

- **No pagination or server-side filtering**: `calendars.list` rejects `limit`/`pageToken`; `events.list` rejects `limit`, `pageToken`, `q`, `orderBy`, `showDeleted` and `singleEvents` with `UnsupportedError`. Filter and expand client-side.
- **Update rebuilds the VEVENT**: unknown properties (VALARM, custom X- properties, extra components) are dropped on update; the organizer is preserved, but attendee PARTSTAT values reset to NEEDS-ACTION. Create sets DTSTAMP automatically.
- **Time zones**: `TZID` values are resolved with `Intl`; floating times and unknown/custom TZIDs are treated as UTC. All-day values use `VALUE=DATE`.
- **No conference/attachments**: `conference`/`attachments` throw `UnsupportedError`; capabilities report them `false`.
- **No sharing or webhooks**. `freeBusy` errors for one calendar propagate; the response has no per-calendar error object.
- `organizer.self` and `htmlLink` are not available from CalDAV and stay `undefined`.
- Only Basic auth is supported; OAuth/SSO DAV servers are out of scope for now.

## Errors and retries

Uses the shared core transport: 401 → `AuthenticationError`, 403 → `PermissionDeniedError`, 404/410 → `NotFoundError`, 429 → `RateLimitError` (with `retryAfterMs`), 5xx → `ProviderError`. GET/PUT/DELETE retry on transient failures; no retries duplicate a failed PUT (PUT is idempotent and safe to retry).
