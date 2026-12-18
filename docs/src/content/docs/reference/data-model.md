---
title: Data model
description: Canonical Calendar, Event, EventDateTime and free/busy types.
---

All models are exported from `@calendar-sdk/core` and keep the unmodified provider payload in `raw`.

## EventDateTime

```ts
type EventDateTime =
  | { date: string; dateTime?: never; timeZone?: never }      // YYYY-MM-DD, all-day
  | { dateTime: string; timeZone?: string; date?: never };    // RFC 3339, timed
```

- All-day `end` values are **exclusive**.
- `isAllDay(value)` narrows the union.
- `toDate(value)` returns a `Date`; date-only values resolve to UTC midnight.

## Calendar

```ts
interface Calendar {
  id: string;
  name: string;                 // provider value or ""
  description?: string;
  timeZone?: string;
  color?: string;
  primary: boolean;
  accessRole: "owner" | "writer" | "reader" | "freeBusyReader" | "none";
  hidden: boolean;
  readOnly: boolean;
  raw: unknown;
}
```

## Event

```ts
interface Event {
  id: string;
  calendarId: string;
  iCalUid?: string;
  title: string;                // provider value or "", never an invented fallback
  description?: string;
  location?: string;
  start: EventDateTime;
  end: EventDateTime;           // exclusive for all-day events
  allDay: boolean;
  status: "confirmed" | "tentative" | "cancelled";
  transparency: "opaque" | "transparent";
  visibility: "default" | "public" | "private";
  attendees: Attendee[];        // email, displayName?, responseStatus, organizer?, self?, optional?, resource?, comment?, additionalGuests?
  organizer?: { email: string; displayName?: string; self?: boolean };
  htmlLink?: string;
  recurringEventId?: string;
  recurrenceMaster: boolean;
  recurrence?: string[];        // raw RFC 5545 lines, e.g. "RRULE:FREQ=WEEKLY;BYDAY=MO"
  conference?: ConferenceData;  // conferenceId?, solution?, name?, entryPoints[]
  attachments: Attachment[];    // fileId?, fileUrl?, title, mimeType?, iconUrl?
  etag?: string;
  createdAt?: Date;
  updatedAt?: Date;
  raw: unknown;
}
```

Provider packages also export their wire types (`GoogleEvent`, `GraphEvent`, …) so you can cast `event.raw`.

## Inputs and queries

```ts
interface CreateEventInput {
  title: string;
  description?: string;
  location?: string;
  start: EventDateTime;
  end: EventDateTime;
  status?: EventStatus;
  transparency?: EventTransparency;
  visibility?: EventVisibility;
  attendees?: AttendeeInput[];
  recurrence?: string[];
  conference?: EventConferenceInput;      // { solution?: string }
  attachments?: EventAttachmentInput[];   // { fileUrl, title?, mimeType? }
}
```

- `UpdateEventInput` has the same fields optional; `recurrence: null` clears recurrence.
- `ListCalendarsQuery`: `pageToken`, `limit`, `showHidden`, `showDeleted`, `signal`, `timeoutMs`.
- `ListEventsQuery`: `pageToken`, `limit`, `timeMin`, `timeMax`, `singleEvents`, `orderBy`, `q`, `showDeleted`, `timeZone`, `signal`, `timeoutMs`. `timeMin`/`timeMax` accept `Date` or ISO strings.
- `EventOptions`: `sendUpdates`, `conferenceDataVersion`, `signal`, `timeoutMs`.
- `IterateOptions`: `maxItems`, `maxPages`, `signal`.

## Free/busy

```ts
interface FreeBusyQuery { timeMin: Date | string; timeMax: Date | string; calendars: string[]; timeZone?: string; signal?: AbortSignal; timeoutMs?: number }
interface FreeBusyResult {
  calendars: Record<string, FreeBusyBlock[]>;  // { start: Date; end: Date; status: "free" | "busy" | "tentative" | "unknown"; raw? }
  timeZone?: string;
  errors?: Record<string, { reason: string; message?: string }[]>;
  raw?: unknown;
}
```

## Page and Options

```ts
interface Page<T> { items: T[]; nextPageToken?: string }
interface RequestOptions { signal?: AbortSignal; timeoutMs?: number }
```
