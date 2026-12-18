---
title: Working with events
description: List, iterate, fetch, create, update and delete events statelessly.
---

```ts
const page = await provider.events.list(calendarId, {
  timeMin: new Date(),
  timeMax: new Date(Date.now() + 7 * 86400_000),
  singleEvents: true,
  orderBy: "startTime",
  limit: 250,
});

for await (const event of provider.events.iterate(calendarId, { limit: 250 })) {
  console.log(event.id, event.title);
}
```

`list()` returns `{ items, nextPageToken? }`. `iterate()` follows `nextPageToken` and takes `maxItems`, `maxPages` and `signal`.

## Dates and all-day events

`EventDateTime` is one of:

```ts
{ date: "2026-08-08" }                              // all-day (no timeZone)
{ dateTime: "2026-08-01T10:00:00+01:00", timeZone: "Europe/London" } // timed RFC 3339
```

- **All-day ends are exclusive** (the day after the last day), matching RFC 5545 and Google Calendar. A one-day event on Aug 8 is `start: { date: "2026-08-08" }`, `end: { date: "2026-08-09" }`.
- `isAllDay(value)` narrows the union; `toDate(value)` returns a `Date` (all-day dates resolve to UTC midnight, independent of the machine timezone).
- `event.allDay` mirrors the `start` shape.

## Reading provider fields

`Event` carries `id`, `calendarId`, `title`, `description`, `location`, `start`, `end`, `allDay`, `status`, `transparency`, `visibility`, `attendees`, `organizer` (`{ email, displayName?, self? }`), `htmlLink`, `iCalUid`, `recurringEventId`, `recurrenceMaster`, `recurrence`, `conference`, `attachments`, `etag`, `createdAt`, `updatedAt` and `raw`.

`title` is the provider's `summary`/`subject` or `""` — the SDK never invents a fallback such as `"(No title)"`. Apply your own display fallback at the UI boundary. Provider-specific fields live in `raw`.

## Create

```ts
const created = await provider.events.create(calendarId, {
  title: "Coffee",
  description: "With Ada",
  location: "Cafe",
  start: { dateTime: "2026-08-01T10:00:00Z", timeZone: "UTC" },
  end: { dateTime: "2026-08-01T10:30:00Z", timeZone: "UTC" },
  attendees: [{ email: "ada@example.com", displayName: "Ada Lovelace" }],
  status: "confirmed",
  transparency: "opaque",
  visibility: "default",
  recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO"],
  conference: {},                                        // Google: Meet createRequest
  attachments: [{ fileUrl: "https://…", title: "Agenda" }], // Google
}, { sendUpdates: "all" });
```

Unsupported features throw `UnsupportedError` (for example conference/attachments on Microsoft or CalDAV) or are reported `false` in `provider.capabilities`.

## Update

```ts
const updated = await provider.events.update(calendarId, eventId, { title: "Tea" });
await provider.events.update(calendarId, eventId, { recurrence: null }); // clear recurrence
```

Only supplied fields are sent. Works without a prior list/get. For Google, `PATCH` is used.

## Get and delete

```ts
const event = await provider.events.get(calendarId, eventId);
await provider.events.delete(calendarId, eventId, { sendUpdates: "none" });
```

`delete()` is idempotent: a provider 404/410 resolves successfully.

## EventOptions

| Option | Providers | Effect |
| --- | --- | --- |
| `sendUpdates` | Google | `all\|externalOnly\|none` on create/update/delete |
| `conferenceDataVersion` | Google | Defaults to `1` when `conference` is set |
| `signal` | all | Abort request and retries |
| `timeoutMs` | all | Per-request timeout (default 30000) |
