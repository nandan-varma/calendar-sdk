import type {
  Attendee,
  AttendeeInput,
  Calendar,
  CalendarAccessRole,
  CalendarProvider,
  CreateEventInput,
  Event,
  EventOptions,
  FreeBusyQuery,
  FreeBusyResult,
  ListCalendarsQuery,
  ListEventsQuery,
  Page,
  ProviderCapabilities,
  RequestOptions,
  UpdateEventInput,
} from '@calendar-sdk/core';
import {
  AbortError,
  NotFoundError,
  ValidationError,
  defineProvider,
  isAllDay,
  toDate,
} from '@calendar-sdk/core';

/** Seed data for one calendar in the mock provider. */
export interface MockCalendarSeed {
  /** Calendar id. Defaults to 'primary' for the first seed and a random UUID otherwise. */
  id?: string;
  /** Display name. */
  name: string;
  description?: string;
  timeZone?: string;
  color?: string;
  primary?: boolean;
  accessRole?: CalendarAccessRole;
  hidden?: boolean;
}

/** Seed data for one event in the mock provider. */
export interface MockEventSeed extends CreateEventInput {
  /** Event id. Defaults to a random UUID. */
  id?: string;
  /** Calendar id. Defaults to the first calendar. */
  calendarId?: string;
}

/** Configuration for {@link createMockProvider}. */
export interface MockProviderConfig {
  /** Calendars to seed. Defaults to one primary calendar with id 'primary'. */
  calendars?: MockCalendarSeed[];
  /** Events to seed into the calendars. */
  events?: MockEventSeed[];
}

/** An in-memory provider: a {@link CalendarProvider} with id 'mock'. */
export type MockProvider = CalendarProvider & {
  readonly id: 'mock';
  readonly freeBusy: NonNullable<CalendarProvider['freeBusy']>;
};

const CAPABILITIES: ProviderCapabilities = {
  events: { create: true, update: true, delete: true, conference: true, attachments: true },
  freeBusy: true,
};

const DEFAULT_PAGE_SIZE = 100;

/**
 * Creates a fully in-memory {@link CalendarProvider} with no network calls, useful for tests,
 * examples and local development. State lives in the returned provider instance.
 */
export function createMockProvider(config: MockProviderConfig = {}): MockProvider {
  const calendars = new Map<string, Calendar>();
  const events = new Map<string, Event>();
  let generatedId = 0;
  const nextId = (prefix: string) => `${prefix}-${++generatedId}`;

  const seeds: MockCalendarSeed[] =
    config.calendars && config.calendars.length > 0
      ? config.calendars
      : [{ id: 'primary', name: 'Primary', primary: true, timeZone: 'UTC' }];
  seeds.forEach((seed, index) => {
    const id = seed.id ?? (index === 0 ? 'primary' : nextId('calendar'));
    calendars.set(id, {
      id,
      name: seed.name,
      description: seed.description,
      timeZone: seed.timeZone ?? 'UTC',
      color: seed.color,
      primary: seed.primary ?? false,
      accessRole: seed.accessRole ?? 'owner',
      hidden: seed.hidden ?? false,
      readOnly: (seed.accessRole ?? 'owner') === 'reader' || seed.accessRole === 'freeBusyReader',
      raw: { mock: true, seed: true },
    });
  });

  const defaultCalendarId = seeds[0]?.id ?? 'primary';

  const assertNotAborted = (signal?: AbortSignal) => {
    if (signal?.aborted) throw new AbortError('Request was aborted', { provider: 'mock' });
  };

  const requireCalendar = (id: string): Calendar => {
    const calendar = calendars.get(id);
    if (!calendar) {
      throw new NotFoundError(`Calendar not found: ${id}`, { provider: 'mock' });
    }
    return calendar;
  };

  const requireEvent = (id: string): Event => {
    const event = events.get(id);
    if (!event) throw new NotFoundError(`Event not found: ${id}`, { provider: 'mock' });
    return event;
  };

  const toAttendees = (input: AttendeeInput[] | undefined): Attendee[] =>
    (input ?? []).map((attendee) => ({
      email: attendee.email,
      displayName: attendee.displayName,
      responseStatus: 'needsAction',
      optional: attendee.optional,
      comment: attendee.comment,
      additionalGuests: attendee.additionalGuests,
    }));

  const buildEvent = (
    calendarId: string,
    id: string,
    input: CreateEventInput,
    now: Date
  ): Event => {
    const allDay = isAllDay(input.start);
    const hasConference = input.conference !== undefined;
    const hasAttachments = input.attachments !== undefined;
    const event: Event = {
      id,
      calendarId,
      iCalUid: `${id}@mock`,
      title: input.title,
      description: input.description,
      location: input.location,
      start: input.start,
      end: input.end,
      allDay,
      status: input.status ?? 'confirmed',
      transparency: input.transparency ?? 'opaque',
      visibility: input.visibility ?? 'default',
      attendees: toAttendees(input.attendees),
      organizer: {
        email: 'mock@example.com',
        displayName: 'Mock User',
        self: true,
      },
      recurrenceMaster: true,
      recurrence: input.recurrence ? [...input.recurrence] : undefined,
      conference: hasConference
        ? {
            conferenceId: id,
            solution: input.conference?.solution ?? 'hangoutsMeet',
            name: 'Mock Meet',
            entryPoints: [
              {
                entryPointType: 'video',
                uri: `https://meet.example.com/${id}`,
                label: 'Mock Meet',
              },
            ],
          }
        : undefined,
      attachments: hasAttachments
        ? (input.attachments ?? []).map((attachment, index) => ({
            fileId: `att-${id}-${index + 1}`,
            fileUrl: attachment.fileUrl,
            title: attachment.title ?? '',
            mimeType: attachment.mimeType,
          }))
        : [],
      etag: `mock-etag-${id}`,
      createdAt: now,
      updatedAt: now,
      raw: { mock: true },
    };
    for (const key of Object.keys(event) as Array<keyof Event>) {
      if (event[key] === undefined) delete event[key];
    }
    return event;
  };

  for (const seed of config.events ?? []) {
    const calendarId = seed.calendarId ?? defaultCalendarId;
    requireCalendar(calendarId);
    const now = new Date();
    const id = seed.id ?? nextId('event');
    events.set(id, buildEvent(calendarId, id, seed, now));
  }

  const calendarsApi = {
    list: async (query?: ListCalendarsQuery): Promise<Page<Calendar>> => {
      assertNotAborted(query?.signal);
      let items = [...calendars.values()];
      if (!query?.showHidden) items = items.filter((calendar) => !calendar.hidden);
      return paginateSlice(items, query?.pageToken, query?.limit);
    },
  };

  const eventsApi = {
    list: async (calendarId: string, query?: ListEventsQuery): Promise<Page<Event>> => {
      assertNotAborted(query?.signal);
      requireCalendar(calendarId);
      let items = [...events.values()].filter((event) => event.calendarId === calendarId);
      if (!query?.showDeleted) items = items.filter((event) => event.status !== 'cancelled');
      if (query?.timeMin !== undefined) {
        const min = parseInstant(query.timeMin);
        items = items.filter((event) => toDate(event.end).getTime() > min);
      }
      if (query?.timeMax !== undefined) {
        const max = parseInstant(query.timeMax);
        items = items.filter((event) => toDate(event.start).getTime() < max);
      }
      if (query?.q) {
        const needle = query.q.toLowerCase();
        items = items.filter((event) =>
          [event.title, event.description, event.location]
            .filter((value): value is string => typeof value === 'string')
            .some((value) => value.toLowerCase().includes(needle))
        );
      }
      if (query?.orderBy === 'startTime') {
        items.sort((a, b) => toDate(a.start).getTime() - toDate(b.start).getTime());
      } else if (query?.orderBy === 'updated') {
        items.sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0));
      }
      return paginateSlice(items, query?.pageToken, query?.limit);
    },

    get: async (calendarId: string, eventId: string, options?: RequestOptions): Promise<Event> => {
      assertNotAborted(options?.signal);
      requireCalendar(calendarId);
      const event = requireEvent(eventId);
      if (event.calendarId !== calendarId) {
        throw new NotFoundError(`Event ${eventId} is not in calendar ${calendarId}`, {
          provider: 'mock',
        });
      }
      return cloneEvent(event);
    },

    create: async (
      calendarId: string,
      input: CreateEventInput,
      options?: EventOptions
    ): Promise<Event> => {
      assertNotAborted(options?.signal);
      requireCalendar(calendarId);
      if (!input?.start || !input.end) {
        throw new ValidationError('events.create requires both start and end', {
          provider: 'mock',
        });
      }
      const id = nextId('event');
      const event = buildEvent(calendarId, id, input, new Date());
      events.set(id, event);
      return cloneEvent(event);
    },

    update: async (
      calendarId: string,
      eventId: string,
      patch: UpdateEventInput,
      options?: EventOptions
    ): Promise<Event> => {
      assertNotAborted(options?.signal);
      requireCalendar(calendarId);
      const existing = requireEvent(eventId);
      if (existing.calendarId !== calendarId) {
        throw new NotFoundError(`Event ${eventId} is not in calendar ${calendarId}`, {
          provider: 'mock',
        });
      }
      const updated: Event = {
        ...existing,
        title: patch.title ?? existing.title,
        description: patch.description !== undefined ? patch.description : existing.description,
        location: patch.location !== undefined ? patch.location : existing.location,
        start: patch.start ?? existing.start,
        end: patch.end ?? existing.end,
        status: patch.status ?? existing.status,
        transparency: patch.transparency ?? existing.transparency,
        visibility: patch.visibility ?? existing.visibility,
        attendees: patch.attendees ? toAttendees(patch.attendees) : existing.attendees,
        recurrence:
          patch.recurrence === null
            ? undefined
            : patch.recurrence !== undefined
              ? [...patch.recurrence]
              : existing.recurrence,
        conference:
          patch.conference !== undefined
            ? {
                conferenceId: existing.id,
                solution: patch.conference.solution ?? 'hangoutsMeet',
                name: 'Mock Meet',
                entryPoints: [
                  {
                    entryPointType: 'video',
                    uri: `https://meet.example.com/${existing.id}`,
                    label: 'Mock Meet',
                  },
                ],
              }
            : existing.conference,
        attachments:
          patch.attachments !== undefined
            ? patch.attachments.map((attachment, index) => ({
                fileId: `att-${existing.id}-${index + 1}`,
                fileUrl: attachment.fileUrl,
                title: attachment.title ?? '',
                mimeType: attachment.mimeType,
              }))
            : existing.attachments,
        updatedAt: new Date(),
        etag: `mock-etag-${existing.id}-${Date.now()}`,
      };
      updated.allDay = isAllDay(updated.start);
      if (patch.description === undefined && existing.description === undefined) {
        delete updated.description;
      }
      if (patch.location === undefined && existing.location === undefined) delete updated.location;
      if (patch.recurrence === null && updated.recurrence === undefined) {
        delete updated.recurrence;
      }
      events.set(eventId, updated);
      return cloneEvent(updated);
    },

    delete: async (calendarId: string, eventId: string, options?: EventOptions): Promise<void> => {
      assertNotAborted(options?.signal);
      requireCalendar(calendarId);
      const event = events.get(eventId);
      if (!event) return;
      if (event.calendarId !== calendarId) return;
      events.delete(eventId);
    },
  };

  const freeBusy = async (query: FreeBusyQuery): Promise<FreeBusyResult> => {
    assertNotAborted(query.signal);
    const timeMin = parseInstant(query.timeMin);
    const timeMax = parseInstant(query.timeMax);
    if (timeMin >= timeMax) {
      throw new ValidationError('freeBusy requires timeMin before timeMax', {
        provider: 'mock',
      });
    }
    const result: FreeBusyResult['calendars'] = {};
    for (const calendarId of query.calendars) {
      requireCalendar(calendarId);
      result[calendarId] = [...events.values()]
        .filter(
          (event) =>
            event.calendarId === calendarId &&
            event.status !== 'cancelled' &&
            event.transparency === 'opaque' &&
            toDate(event.end).getTime() > timeMin &&
            toDate(event.start).getTime() < timeMax
        )
        .map((event) => {
          const start = toDate(event.start).getTime();
          const end = toDate(event.end).getTime();
          return {
            start: new Date(Math.max(start, timeMin)),
            end: new Date(Math.min(end, timeMax)),
            status: 'busy' as const,
            raw: { eventId: event.id },
          };
        });
    }
    return { calendars: result, timeZone: query.timeZone ?? 'UTC', raw: { mock: true } };
  };

  const provider = defineProvider({
    id: 'mock' as const,
    capabilities: CAPABILITIES,
    calendars: calendarsApi,
    events: eventsApi,
    freeBusy,
  });
  return provider as MockProvider;

  function cloneEvent(event: Event): Event {
    return {
      ...event,
      start: { ...event.start },
      end: { ...event.end },
      attendees: event.attendees.map((attendee) => ({ ...attendee })),
      recurrence: event.recurrence ? [...event.recurrence] : undefined,
      attachments: event.attachments.map((attachment) => ({ ...attachment })),
    };
  }
}

function parseInstant(value: Date | string): number {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError('Invalid date value', { provider: 'mock' });
  }
  return date.getTime();
}

function paginateSlice<T>(
  items: T[],
  pageToken: string | undefined,
  limit: number | undefined
): Page<T> {
  let offset = 0;
  if (pageToken !== undefined) {
    offset = Number.parseInt(pageToken, 10);
    if (!Number.isInteger(offset) || offset < 0) {
      throw new ValidationError(`Invalid pageToken: ${pageToken}`, { provider: 'mock' });
    }
  }
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new ValidationError('limit must be a non-negative integer', { provider: 'mock' });
  }
  const size = limit ?? DEFAULT_PAGE_SIZE;
  const page = items.slice(offset, offset + size);
  const nextOffset = offset + page.length;
  return nextOffset < items.length && page.length > 0
    ? { items: page, nextPageToken: String(nextOffset) }
    : { items: page };
}
