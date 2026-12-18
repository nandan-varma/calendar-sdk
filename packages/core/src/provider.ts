import type {
  Calendar,
  CreateEventInput,
  Event,
  EventOptions,
  IterateOptions,
  ListCalendarsQuery,
  ListEventsQuery,
  RequestOptions,
  UpdateEventInput,
} from './model.js';
import type { Page } from './pagination.js';
import { paginate } from './pagination.js';

/** Built-in provider ids, or any custom string id for third-party providers. */
export type ProviderId = 'google' | 'microsoft' | 'caldav' | 'mock' | (string & {});

/** Optional features a provider supports beyond list/get/create/update/delete. */
export interface ProviderCapabilities {
  readonly events: {
    /** Provider can create events. */
    readonly create: boolean;
    /** Provider can update events. */
    readonly update: boolean;
    /** Provider can delete events. */
    readonly delete: boolean;
    /** Provider can create conference links via {@link CreateEventInput.conference}. */
    readonly conference: boolean;
    /** Provider can attach files via {@link CreateEventInput.attachments}. */
    readonly attachments: boolean;
  };
  /** Provider implements {@link CalendarProvider.freeBusy}. */
  readonly freeBusy: boolean;
}

/** Calendar listing methods on a provider. */
export interface CalendarMethods {
  /** Fetches a single page of calendars. */
  list(query?: ListCalendarsQuery): Promise<Page<Calendar>>;
  /** Follows pagination and yields every calendar. */
  iterate(query?: ListCalendarsQuery & IterateOptions): AsyncGenerator<Calendar, void, unknown>;
}

/** Event methods on a provider. All ids are passed explicitly; the provider is stateless. */
export interface EventMethods {
  /** Fetches a single page of events in a calendar. */
  list(calendarId: string, query?: ListEventsQuery): Promise<Page<Event>>;
  /** Follows pagination and yields every matching event. */
  iterate(
    calendarId: string,
    query?: ListEventsQuery & IterateOptions
  ): AsyncGenerator<Event, void, unknown>;
  /** Fetches one event by id without needing a prior list call. */
  get(calendarId: string, eventId: string, options?: RequestOptions): Promise<Event>;
  /** Creates an event and returns the provider's representation. */
  create(calendarId: string, input: CreateEventInput, options?: EventOptions): Promise<Event>;
  /** Updates only the supplied fields and returns the updated event. */
  update(
    calendarId: string,
    eventId: string,
    patch: UpdateEventInput,
    options?: EventOptions
  ): Promise<Event>;
  /**
   * Deletes an event. Deleting an event that no longer exists (provider 404/410) succeeds,
   * matching the idempotent semantics of HTTP DELETE.
   */
  delete(calendarId: string, eventId: string, options?: EventOptions): Promise<void>;
}

/** Query accepted by {@link CalendarProvider.freeBusy}. */
export interface FreeBusyQuery extends RequestOptions {
  /** Start of the window. */
  timeMin: Date | string;
  /** End of the window. */
  timeMax: Date | string;
  /** Calendar ids to check. */
  calendars: string[];
  /** IANA time zone for the returned window. */
  timeZone?: string;
}

/** Busy/free state of a time block. */
export type FreeBusyStatus = 'free' | 'busy' | 'tentative' | 'unknown';

/** One busy or free block returned by a provider. */
export interface FreeBusyBlock {
  start: Date;
  end: Date;
  status: FreeBusyStatus;
  /** Unmodified provider block payload. */
  raw?: unknown;
}

/** A per-calendar error reported inside a successful free/busy response. */
export interface FreeBusyError {
  reason: string;
  message?: string;
}

/** Result of a free/busy query. */
export interface FreeBusyResult {
  /** Blocks keyed by the calendar id passed in the query. */
  calendars: Record<string, FreeBusyBlock[]>;
  timeZone?: string;
  /** Per-calendar errors reported by the provider. */
  errors?: Record<string, FreeBusyError[]>;
  /** Unmodified provider payload. */
  raw?: unknown;
}

/**
 * The stateless provider contract every calendar-sdk provider implements. A provider is bound
 * to a token callback (and optional custom fetch) when created; callers pass calendar and event
 * ids explicitly on every call.
 */
export interface CalendarProvider {
  /** Provider identifier, e.g. `google`. */
  readonly id: ProviderId;
  /** Features the provider supports. */
  readonly capabilities: ProviderCapabilities;
  readonly calendars: CalendarMethods;
  readonly events: EventMethods;
  /** Free/busy lookup, when {@link ProviderCapabilities.freeBusy} is true. */
  readonly freeBusy?: (query: FreeBusyQuery) => Promise<FreeBusyResult>;
}

/**
 * The minimal shape a custom provider needs to implement. Passing it to {@link defineProvider}
 * derives `iterate()` from `list()` automatically; supply your own `iterate` to override.
 */
export type CalendarProviderDefinition = Omit<CalendarProvider, 'calendars' | 'events'> & {
  readonly calendars: Omit<CalendarMethods, 'iterate'> & {
    readonly iterate?: CalendarMethods['iterate'];
  };
  readonly events: Omit<EventMethods, 'iterate'> & { readonly iterate?: EventMethods['iterate'] };
};

/**
 * Wraps a provider definition, adding the standard async-iterator methods from {@link paginate}.
 * Custom providers only need to implement `list` (and the other event methods); `iterate`
 * is derived automatically from `Page.nextPageToken`.
 */
export function defineProvider<T extends ProviderId>(
  definition: CalendarProviderDefinition & { readonly id: T }
): CalendarProvider & { readonly id: T } {
  const calendars: CalendarMethods = {
    list: definition.calendars.list,
    iterate:
      definition.calendars.iterate ??
      ((query) =>
        paginate((pageToken) => definition.calendars.list({ ...query, pageToken }), {
          ...query,
          provider: definition.id,
        })),
  };
  const events: EventMethods = {
    list: definition.events.list,
    get: definition.events.get,
    create: definition.events.create,
    update: definition.events.update,
    delete: definition.events.delete,
    iterate:
      definition.events.iterate ??
      ((calendarId, query) =>
        paginate(
          (pageToken) => definition.events.list(calendarId, { ...query, pageToken }),
          query
        )),
  };
  return {
    ...definition,
    calendars,
    events,
  };
}
