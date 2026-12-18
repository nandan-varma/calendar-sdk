---
title: Calendars
description: List and iterate calendars across providers.
---

```ts
const page = await provider.calendars.list({ showHidden: false, limit: 50 });
for (const calendar of page.items) console.log(calendar.id, calendar.name);

for await (const calendar of provider.calendars.iterate({ showHidden: false })) {
  console.log(calendar.id, calendar.accessRole);
}
```

## Query options

| Option | Meaning |
| --- | --- |
| `showHidden` | Include hidden calendars (Google `showHidden`, mock) |
| `showDeleted` | Include deleted calendars (Google `showDeleted`) |
| `limit` | Page size (`maxResults`, `$top`; mock default 100) |
| `pageToken` | Cursor from the previous `nextPageToken` |
| `signal`, `timeoutMs` | Abort and timeout controls |

`iterate()` adds `maxItems` and `maxPages`. CalDAV does not support `limit`/`pageToken` and throws `UnsupportedError` if supplied.

## The `Calendar` model

| Field | Notes |
| --- | --- |
| `id` | Provider calendar id used by every other call |
| `name` | Provider display name, or `""` when absent |
| `description?`, `timeZone?`, `color?` | Optional metadata (Google `backgroundColor`; Microsoft `hexColor`) |
| `primary` | User's primary/default calendar |
| `accessRole` | `owner \| writer \| reader \| freeBusyReader \| none` |
| `hidden`, `readOnly` | Convenience flags derived from provider data |
| `raw` | Unmodified provider payload (typed per provider) |

See the provider pages for what each provider lists and how it maps fields.
