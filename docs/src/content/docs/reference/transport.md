---
title: Transport and retries
description: createTransport, RetryOptions, idempotent retries and error mapping.
---

```ts
import { createTransport } from "@calendar-sdk/core";

const transport = createTransport({
  provider: "acme",
  baseUrl: "https://api.acme.example",
  fetch,                       // optional, defaults to globalThis.fetch
  headers: { "X-App": "my-app" },
  timeoutMs: 30_000,           // 30s per attempt
  retry: {
    maxRetries: 2,             // retries after first attempt
    initialDelayMs: 500,
    maxDelayMs: 5_000,
    backoffMultiplier: 2,
    retryStatuses: [408, 429, 500, 502, 503, 504],
    maxRetryAfterMs: 60_000,
  },
});
```

`transport.request<T>({ method, path, query, headers, body, responseType, timeoutMs, signal, idempotent })`:

- `path` can be relative to `baseUrl` or an absolute URL (e.g. Microsoft `@odata.nextLink`).
- `query` values are encoded; `undefined` is omitted; booleans become `true`/`false`.
- `body`: objects are JSON encoded with `Content-Type: application/json`; strings/`URLSearchParams`/`Uint8Array`/`Blob` are sent as-is.
- `responseType`: `json` (default), `text`, `empty`. 204 and blank bodies return `undefined`.
- Returns `{ data, status, headers, requestId? }`; errors are typed `CalendarSdkError` instances from `mapHttpError`.

## Retry rules

- GET, HEAD, PUT, PATCH, DELETE are idempotent by default and retry on network/timeout failures and configured statuses.
- POST is non-idempotent by default: retried only when the provider rejected the request outright (429 or 503, including rate-limit 403), never after ambiguous 5xx/network failures. Mark a read-only POST with `idempotent: true`.
- Delay is exponential with jitter, or `Retry-After` when present (seconds or HTTP-date, capped by `maxRetryAfterMs`).
- A caller `AbortSignal` stops requests, retries and backoff sleeps promptly and throws `AbortError` (code `ABORTED`, never retried).
- Timeouts abort the attempt and raise retryable `NetworkError` with message `Request timed out after …ms`.

## Error mapping

`mapHttpError(status, provider, body?, { headers?, requestId?, now? })` extracts provider error messages from Google (`error.message` + `errors[].reason`), Microsoft (`error.message` + `error.code`), OAuth (`error`, `error_description`) and plain bodies, reads `Retry-After`, and returns the matching typed subclass with `status`, `providerErrorCode`, `requestId`, `raw`, `retryable` and `retryAfterMs`.

`parseRetryAfter(headerValue, now?)` is exported for custom transports.
