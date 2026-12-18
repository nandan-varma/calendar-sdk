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
  RetryOptions,
  TokenProvider,
  UpdateEventInput,
} from '@calendar-sdk/core';
import {
  AuthenticationError,
  ProviderError,
  ValidationError,
  createTransport,
  defineProvider,
} from '@calendar-sdk/core';
import type {
  GoogleCalendarListEntry,
  GoogleCalendarListResponse,
  GoogleEvent,
  GoogleEventsResponse,
  GoogleFreeBusyResponse,
} from './types.js';
import { mapGoogleCalendar, mapGoogleEvent } from './map.js';

const DEFAULT_BASE_URL = 'https://www.googleapis.com/calendar/v3';

/** Configuration for {@link createGoogleProvider}. */
export interface GoogleProviderConfig {
  /**
   * Returns a valid OAuth access token. Called once for every HTTP request (including each
   * page during iteration); refresh tokens in your auth layer, not in the SDK.
   */
  getAccessToken: TokenProvider;
  /** Injectable fetch for proxying, instrumentation or tests. Defaults to global fetch. */
  fetch?: FetchLike;
  /** Calendar API base URL override. */
  baseUrl?: string;
  /** Extra headers sent with every request. */
  headers?: Record<string, string>;
  /** Retry policy overrides. */
  retry?: Partial<RetryOptions>;
}

/** A Google Calendar provider: a {@link CalendarProvider} with id 'google'. */
export type GoogleProvider = CalendarProvider & {
  readonly id: 'google';
  readonly freeBusy: NonNullable<CalendarProvider['freeBusy']>;
};

const CAPABILITIES: ProviderCapabilities = {
  events: { create: true, update: true, delete: true, conference: true, attachments: true },
  freeBusy: true,
};

/**
 * Creates a stateless Google Calendar provider backed by a token callback.
 *
 * @example
 * ```ts
 * const google = createGoogleProvider({ getAccessToken: () => getToken() });
 * const calendars = await google.calendars.list({ showHidden: false });
 * ```
 */
export function createGoogleProvider(config: GoogleProviderConfig): GoogleProvider {
  if (!config || typeof config.getAccessToken !== 'function') {
    throw new ValidationError('createGoogleProvider requires a getAccessToken callback', {
      provider: 'google',
    });
  }

  const transport = createTransport({
    provider: 'google',
    baseUrl: config.baseUrl ?? DEFAULT_BASE_URL,
    fetch: config.fetch,
    headers: config.headers,
    retry: config.retry,
  });

  const authHeaders = async (): Promise<Record<string, string>> => {
    const token = await config.getAccessToken();
    if (typeof token !== 'string' || token.length === 0) {
      throw new AuthenticationError('getAccessToken returned an empty access token', {
        provider: 'google',
      });
    }
    return { Authorization: `Bearer ${token}` };
  };

  const calendars = {
    list: async (query?: ListCalendarsQuery) => {
      if (query?.limit !== undefined && query.limit < 0) {
        throw new ValidationError('limit must be a non-negative number', { provider: 'google' });
      }
      const params = {
        maxResults: query?.limit,
        pageToken: query?.pageToken,
        showHidden: query?.showHidden,
        showDeleted: query?.showDeleted,
      };
      const { data } = await transport.request<GoogleCalendarListResponse>({
        path: '/users/me/calendarList',
        query: params,
        headers: await authHeaders(),
        signal: query?.signal,
        timeoutMs: query?.timeoutMs,
      });
      if (!data || !Array.isArray(data.items)) {
        throw new ProviderError('Google returned an unexpected calendarList response', {
          provider: 'google',
          retryable: false,
          raw: data,
        });
      }
      const page: { items: ReturnType<typeof mapGoogleCalendar>[]; nextPageToken?: string } = {
        items: data.items.map((entry: GoogleCalendarListEntry) => mapGoogleCalendar(entry)),
      };
      if (data.nextPageToken) page.nextPageToken = data.nextPageToken;
      return page;
    },
  };

  const events = {
    list: async (calendarId: string, query?: ListEventsQuery) => {
      const params = {
        maxResults: query?.limit,
        pageToken: query?.pageToken,
        timeMin: toIsoString(query?.timeMin),
        timeMax: toIsoString(query?.timeMax),
        singleEvents: query?.singleEvents,
        orderBy: query?.orderBy,
        q: query?.q,
        showDeleted: query?.showDeleted,
        timeZone: query?.timeZone,
      };
      const { data } = await transport.request<GoogleEventsResponse>({
        path: `/calendars/${encodeURIComponent(calendarId)}/events`,
        query: params,
        headers: await authHeaders(),
        signal: query?.signal,
        timeoutMs: query?.timeoutMs,
      });
      if (!data || !Array.isArray(data.items)) {
        throw new ProviderError('Google returned an unexpected events response', {
          provider: 'google',
          retryable: false,
          raw: data,
        });
      }
      const page: { items: Event[]; nextPageToken?: string } = {
        items: data.items.map((event) => mapGoogleEvent(event, calendarId)),
      };
      if (data.nextPageToken) page.nextPageToken = data.nextPageToken;
      return page;
    },

    get: async (calendarId: string, eventId: string, options?: EventOptions) => {
      const { data } = await transport.request<GoogleEvent>({
        path: `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
        headers: await authHeaders(),
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      return mapGoogleEvent(data, calendarId);
    },

    create: async (calendarId: string, input: CreateEventInput, options?: EventOptions) => {
      validateEventRange(input, 'create');
      const body = buildCreateBody(input);
      const query = eventOptionsQuery(options, {
        conference: input.conference !== undefined,
        attachments: input.attachments !== undefined,
      });
      const { data } = await transport.request<GoogleEvent>({
        method: 'POST',
        path: `/calendars/${encodeURIComponent(calendarId)}/events`,
        query,
        headers: await authHeaders(),
        body,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      return mapGoogleEvent(data, calendarId);
    },

    update: async (
      calendarId: string,
      eventId: string,
      patch: UpdateEventInput,
      options?: EventOptions
    ) => {
      const body = buildUpdateBody(patch);
      const query = eventOptionsQuery(options, {
        conference: patch.conference !== undefined,
        attachments: patch.attachments !== undefined,
      });
      const { data } = await transport.request<GoogleEvent>({
        method: 'PATCH',
        path: `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
        query,
        headers: await authHeaders(),
        body,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      return mapGoogleEvent(data, calendarId);
    },

    delete: async (calendarId: string, eventId: string, options?: EventOptions) => {
      const query: Record<string, string | undefined> = {};
      if (options?.sendUpdates) query.sendUpdates = options.sendUpdates;
      try {
        await transport.request<void>({
          method: 'DELETE',
          path: `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
          query,
          headers: await authHeaders(),
          responseType: 'empty',
          signal: options?.signal,
          timeoutMs: options?.timeoutMs,
        });
      } catch (error) {
        // DELETE is idempotent: a missing event is already deleted.
        if (isGone(error)) return;
        throw error;
      }
    },
  };

  const freeBusy = async (query: FreeBusyQuery): Promise<FreeBusyResult> => {
    if (!Array.isArray(query.calendars) || query.calendars.length === 0) {
      throw new ValidationError('freeBusy requires at least one calendar id', {
        provider: 'google',
      });
    }
    const timeMin = toIsoString(query.timeMin);
    const timeMax = toIsoString(query.timeMax);
    if (!timeMin || !timeMax) {
      throw new ValidationError('freeBusy requires timeMin and timeMax', { provider: 'google' });
    }
    const { data } = await transport.request<GoogleFreeBusyResponse>({
      method: 'POST',
      path: '/freeBusy',
      headers: await authHeaders(),
      body: {
        timeMin,
        timeMax,
        timeZone: query.timeZone,
        items: query.calendars.map((id) => ({ id })),
      },
      signal: query.signal,
      timeoutMs: query.timeoutMs,
      idempotent: true,
    });
    if (!data || typeof data !== 'object') {
      throw new ProviderError('Google returned an unexpected freeBusy response', {
        provider: 'google',
        retryable: false,
        raw: data,
      });
    }

    const result: FreeBusyResult = { calendars: {}, raw: data };
    if (data.timeZone !== undefined) result.timeZone = data.timeZone;
    const errors: NonNullable<FreeBusyResult['errors']> = {};
    for (const [calendarId, entry] of Object.entries(data.calendars ?? {})) {
      result.calendars[calendarId] = (entry.busy ?? [])
        .filter(
          (block): block is { start: string; end: string } =>
            typeof block.start === 'string' && typeof block.end === 'string'
        )
        .map((block) => ({
          start: new Date(block.start),
          end: new Date(block.end),
          status: 'busy' as const,
          raw: block,
        }));
      if (entry.errors && entry.errors.length > 0) {
        errors[calendarId] = entry.errors.map((err) => ({
          reason: err.reason ?? 'unknown',
          message: err.message,
        }));
      }
    }
    if (Object.keys(errors).length > 0) result.errors = errors;
    return result;
  };

  const provider = defineProvider({
    id: 'google' as const,
    capabilities: CAPABILITIES,
    calendars,
    events,
    freeBusy,
  });
  return provider as GoogleProvider;
}

function toIsoString(value: Date | string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError('Invalid date passed to Google query', { provider: 'google' });
  }
  return date.toISOString();
}

function toGoogleDateTime(value: EventDateTime): Record<string, string> {
  if ('date' in value && typeof value.date === 'string') return { date: value.date };
  const modelled = value as { dateTime: string; timeZone?: string };
  const mapped: Record<string, string> = { dateTime: modelled.dateTime };
  if (modelled.timeZone) mapped.timeZone = modelled.timeZone;
  return mapped;
}

function validateEventRange(value: { start?: EventDateTime; end?: EventDateTime }, action: string) {
  if (!value.start || !value.end) {
    throw new ValidationError(`events.${action} requires both start and end`, {
      provider: 'google',
    });
  }
}

function mapAttendees(input: NonNullable<CreateEventInput['attendees']>) {
  return input.map((attendee) => {
    const mapped: Record<string, unknown> = { email: attendee.email };
    if (attendee.displayName !== undefined) mapped.displayName = attendee.displayName;
    if (attendee.optional !== undefined) mapped.optional = attendee.optional;
    if (attendee.comment !== undefined) mapped.comment = attendee.comment;
    if (attendee.additionalGuests !== undefined) {
      mapped.additionalGuests = attendee.additionalGuests;
    }
    return mapped;
  });
}

function buildCreateBody(input: CreateEventInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    summary: input.title,
    start: toGoogleDateTime(input.start),
    end: toGoogleDateTime(input.end),
  };
  if (input.description !== undefined) body.description = input.description;
  if (input.location !== undefined) body.location = input.location;
  if (input.status !== undefined) body.status = input.status;
  if (input.transparency !== undefined) body.transparency = input.transparency;
  if (input.visibility !== undefined) body.visibility = input.visibility;
  if (input.attendees !== undefined) body.attendees = mapAttendees(input.attendees);
  if (input.recurrence !== undefined) body.recurrence = input.recurrence;
  if (input.conference !== undefined) body.conferenceData = conferenceRequest(input.conference);
  if (input.attachments !== undefined) body.attachments = attachmentList(input.attachments);
  return body;
}

function buildUpdateBody(patch: UpdateEventInput): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (patch.title !== undefined) body.summary = patch.title;
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.location !== undefined) body.location = patch.location;
  if (patch.start !== undefined) body.start = toGoogleDateTime(patch.start);
  if (patch.end !== undefined) body.end = toGoogleDateTime(patch.end);
  if (patch.status !== undefined) body.status = patch.status;
  if (patch.transparency !== undefined) body.transparency = patch.transparency;
  if (patch.visibility !== undefined) body.visibility = patch.visibility;
  if (patch.attendees !== undefined) body.attendees = mapAttendees(patch.attendees);
  if (patch.recurrence !== undefined) body.recurrence = patch.recurrence ?? [];
  if (patch.conference !== undefined) body.conferenceData = conferenceRequest(patch.conference);
  if (patch.attachments !== undefined) body.attachments = attachmentList(patch.attachments);
  return body;
}

function conferenceRequest(conference: NonNullable<CreateEventInput['conference']>) {
  return {
    createRequest: {
      requestId: crypto.randomUUID(),
      conferenceSolutionKey: { type: conference.solution ?? 'hangoutsMeet' },
    },
  };
}

function attachmentList(attachments: NonNullable<CreateEventInput['attachments']>) {
  return attachments.map((attachment) => {
    const mapped: Record<string, unknown> = { fileUrl: attachment.fileUrl };
    if (attachment.title !== undefined) mapped.title = attachment.title;
    if (attachment.mimeType !== undefined) mapped.mimeType = attachment.mimeType;
    return mapped;
  });
}

function eventOptionsQuery(
  options: EventOptions | undefined,
  flags: { conference: boolean; attachments: boolean }
): Record<string, string | number | boolean | undefined> {
  const query: Record<string, string | number | boolean | undefined> = {};
  if (options?.sendUpdates) query.sendUpdates = options.sendUpdates;
  const conferenceVersion = options?.conferenceDataVersion ?? (flags.conference ? 1 : undefined);
  if (conferenceVersion !== undefined) query.conferenceDataVersion = conferenceVersion;
  if (flags.attachments) query.supportsAttachments = true;
  return query;
}

function isGone(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = (error as { status?: unknown }).status;
  return status === 404 || status === 410;
}
