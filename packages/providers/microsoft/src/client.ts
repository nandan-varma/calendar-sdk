import type {
  CalendarProvider,
  CreateEventInput,
  Event,
  EventDateTime,
  EventOptions,
  FetchLike,
  FreeBusyQuery,
  FreeBusyResult,
  ListCalendarsQuery,
  ListEventsQuery,
  ProviderCapabilities,
  RequestOptions,
  RetryOptions,
  TokenProvider,
  UpdateEventInput,
} from '@calendar-sdk/core';
import {
  AuthenticationError,
  ProviderError,
  UnsupportedError,
  ValidationError,
  createTransport,
  defineProvider,
} from '@calendar-sdk/core';
import type {
  GraphCalendar,
  GraphCalendarListResponse,
  GraphDateTime,
  GraphEvent,
  GraphEventsResponse,
  GraphFreeBusyResponse,
} from './types.js';
import {
  mapGraphDateTime,
  mapMicrosoftCalendar,
  mapMicrosoftEvent,
  rruleToOutlookRecurrence,
  toGraphDateTime,
} from './map.js';

const DEFAULT_BASE_URL = 'https://graph.microsoft.com/v1.0';
const PREFER_UTC = 'outlook.timezone="UTC"';

/** Configuration for {@link createMicrosoftProvider}. */
export interface MicrosoftProviderConfig {
  /**
   * Returns a valid Microsoft Graph access token. Called once for every HTTP request;
   * refresh tokens in your auth layer, not in the SDK.
   */
  getAccessToken: TokenProvider;
  /** Injectable fetch for proxying, instrumentation or tests. Defaults to global fetch. */
  fetch?: FetchLike;
  /** Graph API base URL override. */
  baseUrl?: string;
  /** Extra headers sent with every request. */
  headers?: Record<string, string>;
  /** Retry policy overrides. */
  retry?: Partial<RetryOptions>;
}

/** A Microsoft Graph provider: a {@link CalendarProvider} with id 'microsoft'. */
export type MicrosoftProvider = CalendarProvider & {
  readonly id: 'microsoft';
  readonly freeBusy: NonNullable<CalendarProvider['freeBusy']>;
};

const CAPABILITIES: ProviderCapabilities = {
  events: { create: true, update: true, delete: true, conference: false, attachments: false },
  freeBusy: true,
};

/**
 * Creates a stateless Microsoft Graph (Outlook) calendar provider backed by a token callback.
 * Covered operations: calendars list, events list/get/create/update/delete, and free/busy.
 */
export function createMicrosoftProvider(config: MicrosoftProviderConfig): MicrosoftProvider {
  if (!config || typeof config.getAccessToken !== 'function') {
    throw new ValidationError('createMicrosoftProvider requires a getAccessToken callback', {
      provider: 'microsoft',
    });
  }

  const transport = createTransport({
    provider: 'microsoft',
    baseUrl: config.baseUrl ?? DEFAULT_BASE_URL,
    fetch: config.fetch,
    headers: config.headers,
    retry: config.retry,
  });

  const authHeaders = async (): Promise<Record<string, string>> => {
    const token = await config.getAccessToken();
    if (typeof token !== 'string' || token.length === 0) {
      throw new AuthenticationError('getAccessToken returned an empty access token', {
        provider: 'microsoft',
      });
    }
    return { Authorization: `Bearer ${token}`, Prefer: PREFER_UTC };
  };

  const eventPath = (calendarId: string, eventId: string) =>
    `/me/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;

  const fetchEvent = async (
    calendarId: string,
    eventId: string,
    options?: RequestOptions
  ): Promise<Event> => {
    const { data } = await transport.request<GraphEvent>({
      path: eventPath(calendarId, eventId),
      headers: await authHeaders(),
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
    return mapMicrosoftEvent(data, calendarId);
  };

  const calendars = {
    list: async (query?: ListCalendarsQuery) => {
      if (query?.limit !== undefined && query.limit < 0) {
        throw new ValidationError('limit must be a non-negative number', {
          provider: 'microsoft',
        });
      }
      const { data } = await transport.request<GraphCalendarListResponse>({
        path: query?.pageToken ?? '/me/calendars',
        query: query?.pageToken ? undefined : { $top: query?.limit },
        headers: await authHeaders(),
        signal: query?.signal,
        timeoutMs: query?.timeoutMs,
      });
      if (!data || !Array.isArray(data.value)) {
        throw new ProviderError('Microsoft Graph returned an unexpected calendars response', {
          provider: 'microsoft',
          retryable: false,
          raw: data,
        });
      }
      const page: { items: ReturnType<typeof mapMicrosoftCalendar>[]; nextPageToken?: string } = {
        items: data.value.map((calendar: GraphCalendar) => mapMicrosoftCalendar(calendar)),
      };
      if (data['@odata.nextLink']) page.nextPageToken = data['@odata.nextLink'];
      return page;
    },
  };

  const events = {
    list: async (calendarId: string, query?: ListEventsQuery) => {
      if (query?.q !== undefined) {
        throw new UnsupportedError('Microsoft Graph events.list does not support q search', {
          provider: 'microsoft',
        });
      }
      if (query?.showDeleted === true) {
        throw new UnsupportedError('Microsoft Graph events.list does not support showDeleted', {
          provider: 'microsoft',
        });
      }
      const timeMin = parseQueryDate(query?.timeMin) ?? new Date();
      const timeMax =
        parseQueryDate(query?.timeMax) ?? new Date(timeMin.getTime() + 30 * 86400_000);
      const { data } = await transport.request<GraphEventsResponse>({
        path: query?.pageToken ?? `/me/calendars/${encodeURIComponent(calendarId)}/calendarView`,
        query: query?.pageToken
          ? undefined
          : {
              startDateTime: timeMin.toISOString(),
              endDateTime: timeMax.toISOString(),
              $top: query?.limit,
            },
        headers: await authHeaders(),
        signal: query?.signal,
        timeoutMs: query?.timeoutMs,
      });
      if (!data || !Array.isArray(data.value)) {
        throw new ProviderError('Microsoft Graph returned an unexpected events response', {
          provider: 'microsoft',
          retryable: false,
          raw: data,
        });
      }
      const page: { items: Event[]; nextPageToken?: string } = {
        items: data.value.map((event) => mapMicrosoftEvent(event, calendarId)),
      };
      if (data['@odata.nextLink']) page.nextPageToken = data['@odata.nextLink'];
      return page;
    },

    get: async (calendarId: string, eventId: string, options?: RequestOptions) =>
      fetchEvent(calendarId, eventId, options),

    create: async (calendarId: string, input: CreateEventInput, options?: EventOptions) => {
      if (!input?.start || !input.end) {
        throw new ValidationError('events.create requires both start and end', {
          provider: 'microsoft',
        });
      }
      assertNoUnsupportedFeatures(input);
      if (input.status === 'cancelled') {
        throw new UnsupportedError('Microsoft Graph cannot create a cancelled event', {
          provider: 'microsoft',
        });
      }
      const body: Record<string, unknown> = {
        subject: input.title,
        start: toGraphDateTime(input.start),
        end: toGraphDateTime(input.end),
        isAllDay: 'date' in input.start,
      };
      if (input.description !== undefined) {
        body.body = { contentType: 'text', content: input.description };
      }
      if (input.location !== undefined) body.location = { displayName: input.location };
      if (input.transparency !== undefined || input.status !== undefined) {
        body.showAs = showAsFor(input.status, input.transparency);
      }
      if (input.visibility !== undefined) {
        body.sensitivity = input.visibility === 'private' ? 'private' : 'normal';
      }
      if (input.attendees !== undefined) body.attendees = mapAttendees(input.attendees);
      if (input.recurrence !== undefined && input.recurrence.length > 0) {
        const rrule = extractRrule(input.recurrence);
        body.recurrence = rruleToOutlookRecurrence(rrule, startDateOf(input.start));
      }

      const { data } = await transport.request<GraphEvent>({
        method: 'POST',
        path: `/me/calendars/${encodeURIComponent(calendarId)}/events`,
        headers: await authHeaders(),
        body,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      return mapMicrosoftEvent(data, calendarId);
    },

    update: async (
      calendarId: string,
      eventId: string,
      patch: UpdateEventInput,
      options?: EventOptions
    ) => {
      assertNoUnsupportedFeatures(patch);
      const body: Record<string, unknown> = {};
      if (patch.title !== undefined) body.subject = patch.title;
      if (patch.description !== undefined) {
        body.body = { contentType: 'text', content: patch.description };
      }
      if (patch.location !== undefined) body.location = { displayName: patch.location };
      if (patch.start !== undefined) {
        body.start = toGraphDateTime(patch.start);
        body.isAllDay = 'date' in patch.start;
      }
      if (patch.end !== undefined) {
        body.end = toGraphDateTime(patch.end);
        if (patch.start === undefined) body.isAllDay = 'date' in patch.end;
      }
      if (patch.transparency !== undefined || patch.status !== undefined) {
        body.showAs = showAsFor(patch.status, patch.transparency);
      }
      if (patch.visibility !== undefined) {
        body.sensitivity = patch.visibility === 'private' ? 'private' : 'normal';
      }
      if (patch.attendees !== undefined) body.attendees = mapAttendees(patch.attendees);
      if (patch.recurrence !== undefined) {
        if (patch.recurrence === null || patch.recurrence.length === 0) {
          body.recurrence = null;
        } else {
          const rrule = extractRrule(patch.recurrence);
          // Graph needs the series start date to build a recurrence range.
          const startUnit = patch.start ?? (await fetchEvent(calendarId, eventId, options)).start;
          body.recurrence = rruleToOutlookRecurrence(rrule, startDateOf(startUnit));
        }
      }

      const { data } = await transport.request<GraphEvent>({
        method: 'PATCH',
        path: eventPath(calendarId, eventId),
        headers: await authHeaders(),
        body,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      return mapMicrosoftEvent(data, calendarId);
    },

    delete: async (calendarId: string, eventId: string, options?: EventOptions) => {
      try {
        await transport.request<void>({
          method: 'DELETE',
          path: eventPath(calendarId, eventId),
          headers: await authHeaders(),
          responseType: 'empty',
          signal: options?.signal,
          timeoutMs: options?.timeoutMs,
        });
      } catch (error) {
        if (isGone(error)) return;
        throw error;
      }
    },
  };

  const freeBusy = async (query: FreeBusyQuery): Promise<FreeBusyResult> => {
    if (!Array.isArray(query.calendars) || query.calendars.length === 0) {
      throw new ValidationError('freeBusy requires at least one calendar id', {
        provider: 'microsoft',
      });
    }
    const timeMin = parseQueryDate(query.timeMin);
    const timeMax = parseQueryDate(query.timeMax);
    if (!timeMin || !timeMax) {
      throw new ValidationError('freeBusy requires timeMin and timeMax', {
        provider: 'microsoft',
      });
    }
    const { data } = await transport.request<GraphFreeBusyResponse>({
      method: 'POST',
      path: '/me/calendar/getSchedule',
      headers: await authHeaders(),
      body: {
        schedules: query.calendars,
        startTime: { dateTime: timeMin.toISOString(), timeZone: 'UTC' },
        endTime: { dateTime: timeMax.toISOString(), timeZone: 'UTC' },
      },
      signal: query.signal,
      timeoutMs: query.timeoutMs,
      idempotent: true,
    });
    if (!data || !Array.isArray(data.value)) {
      throw new ProviderError('Microsoft Graph returned an unexpected getSchedule response', {
        provider: 'microsoft',
        retryable: false,
        raw: data,
      });
    }

    const calendarsResult: FreeBusyResult['calendars'] = {};
    for (const calendarId of query.calendars) calendarsResult[calendarId] = [];
    for (const schedule of data.value) {
      if (!schedule.scheduleId) continue;
      calendarsResult[schedule.scheduleId] = (schedule.scheduleItems ?? [])
        .filter((item) => item.start?.dateTime && item.end?.dateTime)
        .map((item) => {
          const start = mapGraphDateTime(item.start as GraphDateTime);
          const end = mapGraphDateTime(item.end as GraphDateTime);
          return {
            start: new Date(start.dateTime),
            end: new Date(end.dateTime),
            status: mapFreeBusyStatus(item.status),
            raw: item,
          };
        });
    }
    return {
      calendars: calendarsResult,
      timeZone: query.timeZone ?? 'UTC',
      raw: data,
    };
  };

  const provider = defineProvider({
    id: 'microsoft' as const,
    capabilities: CAPABILITIES,
    calendars,
    events,
    freeBusy,
  });
  return provider as MicrosoftProvider;
}

function assertNoUnsupportedFeatures(input: {
  conference?: unknown;
  attachments?: unknown;
  status?: string;
}) {
  if (input.conference !== undefined) {
    throw new UnsupportedError('Microsoft Graph provider does not support conference links', {
      provider: 'microsoft',
    });
  }
  if (input.attachments !== undefined) {
    throw new UnsupportedError('Microsoft Graph provider does not support attachments', {
      provider: 'microsoft',
    });
  }
}

function parseQueryDate(value: Date | string | undefined): Date | undefined {
  if (value === undefined) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError('Invalid date passed to Microsoft query', {
      provider: 'microsoft',
    });
  }
  return date;
}

function showAsFor(
  status: string | undefined,
  transparency: string | undefined
): 'free' | 'tentative' | 'busy' {
  if (transparency === 'transparent') return 'free';
  if (status === 'tentative') return 'tentative';
  return 'busy';
}

function mapAttendees(input: NonNullable<CreateEventInput['attendees']>) {
  return input.map((attendee) => ({
    emailAddress: {
      address: attendee.email,
      ...(attendee.displayName !== undefined ? { name: attendee.displayName } : {}),
    },
    type: attendee.optional ? 'optional' : 'required',
  }));
}

function extractRrule(recurrence: string[]): string {
  const rule = recurrence.find((line) => /^(?:RRULE:)?FREQ=/i.test(line.trim()));
  if (!rule) {
    throw new ValidationError(
      'Microsoft Graph recurrence expects one RRULE line (e.g. "RRULE:FREQ=WEEKLY;BYDAY=MO")',
      { provider: 'microsoft' }
    );
  }
  return rule.trim();
}

function startDateOf(value: EventDateTime | undefined): string {
  if (!value) {
    throw new ValidationError('Updating recurrence requires a start date', {
      provider: 'microsoft',
    });
  }
  if ('date' in value && typeof value.date === 'string') return value.date;
  const dateTime = (value as { dateTime: string }).dateTime;
  return dateTime.slice(0, 10);
}

function mapFreeBusyStatus(
  status: string | undefined
): FreeBusyResult['calendars'][string][number]['status'] {
  if (status === 'free') return 'free';
  if (status === 'tentative') return 'tentative';
  if (status === 'busy' || status === 'oof' || status === 'workingElsewhere') return 'busy';
  return 'unknown';
}

function isGone(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = (error as { status?: unknown }).status;
  return status === 404 || status === 410;
}
