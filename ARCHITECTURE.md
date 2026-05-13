# Architecture

## Decisions

1. A single package with explicit subpath exports is used instead of a physical monorepo. This minimizes maintenance while preserving the published API shape: `calendar-sdk`, `calendar-sdk/google`, `calendar-sdk/microsoft`, and `calendar-sdk/caldav`.
2. Core owns models, storage contracts, validation, errors, sync state, subscription lifecycle records, and service orchestration.
3. Providers own HTTP endpoints, provider query rules, provider payload mapping, OAuth token exchange, and provider-specific options.
4. Core never calls provider endpoints directly.
5. Every network operation goes through an injectable `fetch` transport with timeout, retry, `Retry-After`, jitter, redaction-safe errors, and request IDs.
6. Sync cursors are persisted with the original query shape so incremental sync can recover correctly.
7. Webhooks are leases. Subscription records include expiry and status; notifications are treated as sync triggers, not data payloads.
8. CalDAV is standards-first. Apple/iCloud is represented as a CalDAV preset, not a separate Apple REST provider.

## Boundaries

Core service methods check capabilities before provider calls. Provider-specific escape hatches live under `providerOptions` and are passed only to adapters that understand them.

## Storage

`createMemoryStorage` is a real storage adapter for development and tests. Production adapters must encrypt refresh tokens and webhook secrets at rest and provide durable atomic cursor writes.

## Testing Philosophy

Tests are few but meaningful: they verify SDK invariants rather than snapshots of implementation details. Live-provider tests can be added by supplying real OAuth credentials through environment variables.
