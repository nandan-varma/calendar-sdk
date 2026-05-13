# TODO

## Implemented Foundation (v1.0.0)

- [x] Canonical domain model with provider-agnostic types
- [x] Capability-first core services with capability gating
- [x] Stable adapter contract (`CalendarProviderAdapter`)
- [x] Error taxonomy with `CalendarSdkException` and `CalendarSdkErrorCode`
- [x] Memory storage adapter with atomic cursor updates
- [x] Sync cursor persistence with query shape storage
- [x] Subscription persistence and capability checks
- [x] Google Calendar HTTP adapter (REST API)
  - OAuth2 authentication and token refresh
  - Calendar CRUD operations
  - Event CRUD with conference data support
  - Free/busy queries
  - Incremental sync via `syncToken`
  - Webhook subscriptions via watch channels
- [x] Microsoft Graph Calendar HTTP adapter
  - OAuth2 authentication and token refresh
  - Calendar CRUD operations
  - Event CRUD with attendee management
  - Free/busy and meeting time suggestions
  - Delta sync for incremental updates
  - Change notification subscriptions
- [x] CalDAV HTTP adapter (iCalendar/WebDAV)
  - Basic auth and bearer token support
  - Calendar discovery via PROPFIND
  - Event CRUD via PUT/DELETE
  - iCalendar parsing and generation
  - Sync-collection for incremental sync
- [x] OAuth URL and token exchange helpers
- [x] Explicit package exports for ESM/CJS/types
  - `calendar-sdk` (core SDK)
  - `calendar-sdk/auth` (OAuth helpers)
  - `calendar-sdk/google` (Google provider)
  - `calendar-sdk/microsoft` (Microsoft provider)
  - `calendar-sdk/caldav` (CalDAV provider)
- [x] Meaningful unit tests (19 tests covering core functionality)

## Production Hardening

- [ ] PostgreSQL storage adapter with encrypted secret fields
- [ ] Redis storage adapter for renewal workers and distributed locks
- [ ] OpenTelemetry bridge package
- [ ] Full iCalendar recurrence expansion utility
- [ ] Provider golden fixture contract tests
- [ ] Live Google sandbox workflow
- [ ] Live Microsoft test tenant workflow
- [ ] Live CalDAV server workflow
- [ ] Webhook receiver helper package
- [ ] Documentation pages for every v1 operation

## Release Checklist

- [ ] Google OAuth connect/list/create/update/delete verified live
- [ ] Microsoft OAuth connect/list/create/update/delete verified live
- [ ] CalDAV connect/list/create/update/delete verified live
- [ ] Cursor invalidation recovery verified live
- [ ] Notification renewal verified live
- [ ] Provider matrix updated with live validation notes
