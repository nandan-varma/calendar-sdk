---
title: Pagination and iteration
description: Manual pages with Page<T>, automatic iteration with for await, and cancellation.
---

```ts
// One page at a time
const page = await provider.events.list(calendarId, { limit: 100 });
console.log(page.items.length, page.nextPageToken);

const next = await provider.events.list(calendarId, {
  limit: 100,
  pageToken: page.nextPageToken,
});
```

```ts
// Follow every page automatically
for await (const event of provider.events.iterate(calendarId, {
  limit: 250,
  maxItems: 500,
  maxPages: 10,
  signal: abortController.signal,
})) {
  console.log(event.title);
}
```

- `Page<T>` is `{ items: T[]; nextPageToken?: string }`. Tokens are opaque: Google `nextPageToken`, Microsoft `@odata.nextLink` URL, mock offset.
- `iterate()` stops when `nextPageToken` is absent, when `maxItems` items have been yielded, when `maxPages` pages have been fetched, or when `signal` aborts (throwing `AbortError`). It does not fetch an extra page once `maxItems` is reached.
- CalDAV has no pagination and rejects `limit`/`pageToken`.

### Custom providers

`defineProvider()` derives `iterate()` from `list()` using `paginate()`, so custom providers only need to return `nextPageToken`:

```ts
import { paginate } from "@calendar-sdk/core";

for await (const item of paginate((pageToken) => fetchPage(pageToken), { maxItems: 20 })) {
  // ...
}
```
