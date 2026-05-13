# calendar-sdk

Provider-agnostic TypeScript SDK for Google Calendar, Microsoft Graph Calendar, and CalDAV/iCloud-compatible calendars.

## Install

```sh
npm install calendar-sdk
```

## Quickstart

```ts
import { createCalendarSdk, createMemoryStorage } from 'calendar-sdk';
import { googleProvider } from 'calendar-sdk/google';

const sdk = createCalendarSdk({
  storage: createMemoryStorage(),
  providers: [googleProvider()]
});

// Connect with existing access token
const account = await sdk.accounts.connect('google', {
  accessToken: process.env.GOOGLE_ACCESS_TOKEN,
  refreshToken: process.env.GOOGLE_REFRESH_TOKEN,
  subject: 'user@example.com',
  scopes: ['https://www.googleapis.com/auth/calendar']
});

// List calendars and events
const calendars = await sdk.calendars.list(account.id);
const events = await sdk.events.list(calendars[0]!.id, { from: new Date().toISOString() });
```

## Usage Examples

### OAuth Flow (Google)

```ts
import { googleOAuthUrl, googleProvider } from 'calendar-sdk/google';

// Generate authorization URL
const authUrl = googleOAuthUrl(
  'your-client-id',
  'https://your-app.com/callback',
  ['https://www.googleapis.com/auth/calendar']
);

// After user authorizes and you receive the code:
const account = await sdk.accounts.connect('google', {
  code: 'auth-code-from-callback',
  // clientId and clientSecret are read from provider options
});
```

### OAuth Flow (Microsoft)

```ts
import { microsoftOAuthUrl, microsoftProvider } from 'calendar-sdk/microsoft';

const authUrl = microsoftOAuthUrl(
  'your-client-id',
  'https://your-app.com/callback',
  ['Calendars.ReadWrite', 'offline_access'],
  'your-tenant-id' // or 'common' for multi-tenant
);

const account = await sdk.accounts.connect('microsoft', {
  code: 'auth-code-from-callback'
});
```

### Multiple Providers

```ts
import { createCalendarSdk, createMemoryStorage } from 'calendar-sdk';
import { googleProvider } from 'calendar-sdk/google';
import { microsoftProvider } from 'calendar-sdk/microsoft';
import { caldavProvider, appleICloudCalDavPreset } from 'calendar-sdk/caldav';

const sdk = createCalendarSdk({
  storage: createMemoryStorage(),
  providers: [
    googleProvider({ clientId: '...', clientSecret: '...' }),
    microsoftProvider({ clientId: '...', clientSecret: '...' }),
    caldavProvider(appleICloudCalDavPreset()) // Apple iCloud via CalDAV
  ]
});

// The SDK routes operations to the correct provider automatically
const googleAccount = await sdk.accounts.connect('google', { ... });
const msAccount = await sdk.accounts.connect('microsoft', { ... });
```

### Creating Events

```ts
import { createDateTime, createAttendee, createConferenceRequest } from 'calendar-sdk';

const calendar = calendars[0];

const event = await sdk.events.create(calendar.id, {
  title: 'Team Meeting',
  description: 'Weekly sync',
  location: 'Conference Room A',
  start: createDateTime('2024-12-25T10:00:00', 'America/New_York'),
  end: createDateTime('2024-12-25T11:00:00', 'America/New_York'),
  attendees: [
    createAttendee('alice@example.com', { name: 'Alice' }),
    createAttendee('bob@example.com', { name: 'Bob', optional: true })
  ],
  conference: createConferenceRequest() // Requests Google Meet/Microsoft Teams
});
```

### All-Day Events

```ts
import { createAllDayDate } from 'calendar-sdk';

const holiday = await sdk.events.create(calendar.id, {
  title: 'Christmas Holiday',
  start: createAllDayDate('2024-12-25'),
  end: createAllDayDate('2024-12-26') // End is exclusive for all-day
});
```

### Recurring Events

```ts
import { createRecurringRule } from 'calendar-sdk';

const weeklyMeeting = await sdk.events.create(calendar.id, {
  title: 'Weekly Standup',
  start: createDateTime('2024-12-25T09:00:00Z'),
  end: createDateTime('2024-12-25T09:30:00Z'),
  recurrence: createRecurringRule('FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=10')
});
```

### Incremental Sync

```ts
// Initial full sync
const syncCursor = await sdk.sync.full(googleAccount.id, {
  scope: { type: 'calendar', calendarId: primaryCalendar.id }
});

// Later: incremental sync using stored cursor
const updatedCursor = await sdk.sync.incremental(googleAccount.id, syncCursor.id);

// If cursor expires, the SDK automatically falls back to full sync
```

### Webhook Subscriptions

```ts
// Google push notifications (requires HTTPS endpoint)
const subscription = await sdk.subscriptions.create(
  googleAccount.id,
  { type: 'calendar', calendarId: primaryCalendar.id },
  {
    url: 'https://your-app.com/webhooks/google',
    secret: 'webhook-verification-secret'
  }
);

// Renew before expiration (Google channels expire after ~1 week)
await sdk.subscriptions.renew(subscription.id);

// Clean up
await sdk.subscriptions.delete(subscription.id);
```

### Free/Busy Queries

```ts
const availability = await sdk.availability.freeBusy(googleAccount.id, {
  from: '2024-12-25T00:00:00Z',
  to: '2024-12-26T00:00:00Z',
  calendarIds: [primaryCalendar.id, secondaryCalendar.id]
});

// Microsoft: get meeting time suggestions
const suggestions = await sdk.availability.suggest(microsoftAccount.id, {
  from: '2024-12-25T09:00:00Z',
  to: '2024-12-25T18:00:00Z',
  durationMinutes: 60,
  attendees: [
    { email: 'alice@example.com' },
    { email: 'bob@example.com' }
  ]
});
```

### Capability Checking

```ts
// Check what operations are supported before calling
const account = await sdk.accounts.get(accountId);

if (account.capabilities.events.conferenceData) {
  // Safe to create events with conference data
}

if (account.capabilities.availability.suggestedTimes) {
  // Only Microsoft supports this
  const suggestions = await sdk.availability.suggest(accountId, query);
} else {
  // Fallback to manual free/busy
  const busy = await sdk.availability.freeBusy(accountId, query);
}
```

### Error Handling

```ts
import { CalendarSdkException } from 'calendar-sdk';

try {
  await sdk.events.create(calendarId, eventData);
} catch (error) {
  if (error instanceof CalendarSdkException) {
    switch (error.code) {
      case 'CAPABILITY_UNSUPPORTED':
        console.log('Operation not supported by this provider');
        break;
      case 'AUTH_EXPIRED':
        // Refresh token and retry
        await sdk.accounts.refresh(accountId);
        break;
      case 'RATE_LIMITED':
        // Exponential backoff
        await sleep(1000);
        break;
      default:
        console.error(`${error.code}: ${error.message}`);
        if (error.remediation) {
          console.log(`Fix: ${error.remediation}`);
        }
    }
  }
}
```

### Custom Storage (Production)

For production, implement `CalendarStorage` with persistent, encrypted storage:

```ts
import type { CalendarStorage } from 'calendar-sdk';

const productionStorage: CalendarStorage = {
  accounts: /* PostgreSQL/MongoDB store */,
  sessions: /* Redis with encryption for tokens */,
  calendars: /* Your database */,
  events: /* Your database */,
  sync: /* Atomic cursor store */,
  subscriptions: /* Your database */,
  mappings: /* Provider ID to SDK ID mapping */
};

const sdk = createCalendarSdk({
  storage: productionStorage,
  providers: [...]
});
```

## Provider Matrix

| Feature | Google | Microsoft | CalDAV |
| --- | --- | --- | --- |
| List calendars | Yes | Yes | Yes |
| List events | Yes | Yes | Yes |
| Create/update/delete events | Yes | Yes | Yes |
| Free/busy | Yes | Yes | Server-dependent |
| Meeting suggestions | No | Yes | No |
| Incremental sync | `syncToken` | delta query | `sync-token`/polling where supported |
| Webhooks/subscriptions | watch channels | subscriptions | Server-dependent |
| Recurrence preservation | Yes | Yes | Yes, via iCalendar fields |

## Architecture

The SDK follows these principles:

1. **Canonical, not lowest-common-denominator**: Common behavior has stable types; provider-native data is preserved in `raw` and `extensions`
2. **Capability-first**: Every account exposes what it supports via `capabilities`; unsupported operations fail with `CAPABILITY_UNSUPPORTED` before network calls
3. **Lossless round-trip**: Provider-specific fields are retained for full fidelity
4. **Stateful sync**: Sync is a persisted state machine with cursors, not a simple list operation
5. **Webhook leases**: Subscriptions are time-bound and require renewal

See [ARCHITECTURE.md](./ARCHITECTURE.md) for detailed design decisions.

## Current Scope

This package contains a production-ready v1 foundation with:

- Real HTTP adapters for Google Calendar API, Microsoft Graph, and CalDAV
- OAuth2 authentication flow support
- Capability gating at every layer
- Sync cursor persistence with atomic updates
- Subscription lifecycle management
- iCalendar (RFC 5545) parsing and generation for CalDAV
- Memory storage adapter for development
- Comprehensive error taxonomy with actionable remediation hints
- Full TypeScript definitions with ESM/CJS dual exports

## Testing

```sh
npm test
```

The test suite covers:
- Domain model validation
- Storage operations (atomic cursor updates)
- Provider capability exposure
- SDK service orchestration
- OAuth URL generation

For live provider testing, set environment variables and run:

```sh
GOOGLE_ACCESS_TOKEN=xxx GOOGLE_REFRESH_TOKEN=yyy npm test
```

## License

MIT
