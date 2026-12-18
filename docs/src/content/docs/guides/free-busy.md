---
title: Free/busy
description: Check busy blocks across calendars with provider.freeBusy().
---

```ts
const result = await provider.freeBusy({
  timeMin: new Date("2026-08-01T00:00:00Z"),
  timeMax: new Date("2026-08-02T00:00:00Z"),
  calendars: ["ada@example.com", "team@group.calendar.google.com"],
  timeZone: "UTC",
});

for (const block of result.calendars["ada@example.com"] ?? []) {
  console.log(block.start, block.end, block.status);
}
```

- `calendars` is keyed by the calendar ids you passed in.
- Each block has `start: Date`, `end: Date`, `status: "free" | "busy" | "tentative" | "unknown"` and optional provider `raw`.
- `errors` (Google) contains per-calendar errors returned inside a successful response.
- `raw` holds the unmodified provider response.

Provider differences: Google returns `busy` blocks; Microsoft maps Graph `getSchedule` statuses; CalDAV parses `VFREEBUSY` `FREEBUSY` periods (experimental). Passing an empty calendar list throws `ValidationError`.
