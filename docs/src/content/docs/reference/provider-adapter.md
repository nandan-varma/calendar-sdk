---
title: Provider interface
description: CalendarProvider, CalendarProviderDefinition, defineProvider and capabilities.
---

## CalendarProvider

```ts
interface CalendarProvider {
  readonly id: ProviderId;                       // "google" | "microsoft" | "caldav" | "mock" | custom
  readonly capabilities: ProviderCapabilities;
  readonly calendars: {
    list(query?: ListCalendarsQuery): Promise<Page<Calendar>>;
    iterate(query?: ListCalendarsQuery & IterateOptions): AsyncGenerator<Calendar>;
  };
  readonly events: {
    list(calendarId: string, query?: ListEventsQuery): Promise<Page<Event>>;
    iterate(calendarId: string, query?: ListEventsQuery & IterateOptions): AsyncGenerator<Event>;
    get(calendarId: string, eventId: string, options?: RequestOptions): Promise<Event>;
    create(calendarId: string, input: CreateEventInput, options?: EventOptions): Promise<Event>;
    update(calendarId: string, eventId: string, patch: UpdateEventInput, options?: EventOptions): Promise<Event>;
    delete(calendarId: string, eventId: string, options?: EventOptions): Promise<void>;
  };
  freeBusy?(query: FreeBusyQuery): Promise<FreeBusyResult>;
}
```

`delete()` must be idempotent: provider 404/410 means success.

## ProviderCapabilities

```ts
interface ProviderCapabilities {
  readonly events: {
    readonly create: boolean;
    readonly update: boolean;
    readonly delete: boolean;
    readonly conference: boolean;   // supports CreateEventInput.conference
    readonly attachments: boolean;  // supports CreateEventInput.attachments
  };
  readonly freeBusy: boolean;       // freeBusy() is implemented
}
```

## defineProvider

```ts
type CalendarProviderDefinition = Omit<CalendarProvider, "calendars" | "events"> & {
  calendars: { list: ...; iterate?: ... };
  events: { list; get; create; update; delete; iterate?: ... };
};

function defineProvider<T extends ProviderId>(
  definition: CalendarProviderDefinition & { readonly id: T }
): CalendarProvider & { readonly id: T };
```

If `iterate` is omitted, `defineProvider` builds it from `list` using `paginate()` with `maxItems`, `maxPages` and `signal`. Supplying a custom `iterate` keeps it.

## Built-in factory signatures

```ts
createGoogleProvider({ getAccessToken, fetch?, baseUrl?, headers?, retry? }): GoogleProvider
createMicrosoftProvider({ getAccessToken, fetch?, baseUrl?, headers?, retry? }): MicrosoftProvider
createCalDavProvider({ calendarHomeUrl, username, password, fetch?, headers?, retry? }): CalDavProvider
createMockProvider({ calendars?, events? }): MockProvider
```

All take an injectable `fetch`. `getAccessToken: () => string | Promise<string>` is called once per HTTP request.
