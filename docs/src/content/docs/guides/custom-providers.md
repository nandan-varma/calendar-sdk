---
title: Write a provider
description: Implement CalendarProvider with defineProvider(), reuse the shared transport, and keep every model extensible via raw.
---

A provider is a small object implementing `CalendarProvider`. Use `defineProvider()` and implement only the methods you need — `iterate()` is generated from `list()` via `paginate()`.

```ts
import {
  ProviderError,
  createTransport,
  defineProvider,
  type Calendar,
  type Event,
  type Page,
} from "@calendar-sdk/core";

export function createAcmeProvider(config: { getToken: () => Promise<string>; fetch?: typeof fetch }) {
  const transport = createTransport({
    provider: "acme",
    baseUrl: "https://api.acme.example/v1",
    fetch: config.fetch,
  });

  const headers = async () => ({ Authorization: `Bearer ${await config.getToken()}` });

  return defineProvider({
    id: "acme",
    capabilities: {
      events: { create: false, update: false, delete: false, conference: false, attachments: false },
      freeBusy: false,
    },
    calendars: {
      list: async (query): Promise<Page<Calendar>> => {
        const { data } = await transport.request<{ calendars: any[]; cursor?: string }>({
          path: "/calendars",
          query: { limit: query?.limit, cursor: query?.pageToken },
          headers: await headers(),
          signal: query?.signal,
          timeoutMs: query?.timeoutMs,
        });
        if (!Array.isArray(data.calendars)) {
          throw new ProviderError("Acme returned an unexpected payload", { provider: "acme", raw: data });
        }
        return {
          items: data.calendars.map((raw) => ({
            id: raw.id,
            name: typeof raw.name === "string" ? raw.name : "",
            primary: false,
            accessRole: "owner",
            hidden: false,
            readOnly: false,
            raw,
          })),
          nextPageToken: data.cursor,
        };
      },
    },
    events: {
      list: async () => ({ items: [] }),
      get: async () => { throw new Error("not implemented"); },
      create: async () => { throw new Error("not implemented"); },
      update: async () => { throw new Error("not implemented"); },
      delete: async () => { throw new Error("not implemented"); },
    },
  });
}
```

## Checklist

1. **Bind auth at creation.** Take a token callback (and injectable `fetch`), never a client secret.
2. **Use `createTransport`** so retries, timeouts, abort handling and `mapHttpError` are consistent. Mark read-only POSTs (like search or free/busy) with `idempotent: true`; leave writes non-idempotent.
3. **Validate response shapes** and throw `ProviderError` / `ValidationError` / `UnsupportedError` from `@calendar-sdk/core`.
4. **Map provider JSON to canonical models** and preserve the unmodified payload in `raw`. Never invent display fallbacks.
5. **Make `delete()` idempotent** by treating 404/410 as success.
6. **Report capabilities honestly** in `provider.capabilities` and throw `UnsupportedError` for unsupported inputs.
7. **Pass `signal` and `timeoutMs`** through to the transport; `iterate()` checks `signal` between pages and yields.

See the [provider-adapter reference](/reference/provider-adapter/) for the full interface and [transport](/reference/transport/).
