# @calendar-sdk/mock

A fully in-memory `CalendarProvider` for tests, examples and local development. No network, no credentials, deterministic seed ids.

```bash
npm install @calendar-sdk/core @calendar-sdk/mock
```

## Usage

```ts
import { createMockProvider } from "@calendar-sdk/mock";

const provider = createMockProvider();
const [calendar] = (await provider.calendars.list()).items;

const created = await provider.events.create(calendar!.id, {
  title: "Coffee",
  start: { dateTime: "2026-08-01T10:00:00Z", timeZone: "UTC" },
  end: { dateTime: "2026-08-01T10:30:00Z", timeZone: "UTC" },
});
const events = await provider.events.list(calendar!.id, {
  timeMin: new Date("2026-08-01T00:00:00Z"),
  timeMax: new Date("2026-08-02T00:00:00Z"),
});
```

## Seeding

```ts
const provider = createMockProvider({
  calendars: [
    { id: "work", name: "Work", primary: true, timeZone: "UTC" },
    { id: "hidden", name: "Private", hidden: true },
  ],
  events: [
    {
      id: "standup",
      calendarId: "work",
      title: "Standup",
      start: { dateTime: "2026-08-03T09:00:00Z" },
      end: { dateTime: "2026-08-03T09:15:00Z" },
    },
  ],
});
```

Defaults: one calendar with id `primary` named `Primary` (primary, owner, UTC), and no events.

## Behaviour

- Full surface: `calendars.list/iterate`, `events.list/iterate/get/create/update/delete`, `freeBusy`; capabilities report conference and attachments supported (a deterministic mock Meet link / attachment ids are generated).
- Pagination uses `limit` (default 100) and numeric-string `pageToken` offsets.
- `events.list` supports `timeMin`/`timeMax` (semi-open overlap), `q` (title/description/location substring), `orderBy: 'startTime' | 'updated'`, `showDeleted`; cancelled events are hidden unless `showDeleted`.
- `events.delete` on an unknown or foreign event resolves without error (idempotent delete).
- `freeBusy` returns busy blocks for opaque, non-cancelled events clipped to the requested window.
- Returned models are clones; mutating them does not affect provider state.
- Errors use the core typed classes with `provider: 'mock'`; `AbortSignal` throws `AbortError`.
- Recurrence is stored but not expanded into instances (same as a provider returning the master rule).
