import type {
  Calendar,
  CalendarProvider,
  CreateEventInput,
  Event,
  FetchLike,
  FreeBusyQuery,
  FreeBusyResult,
  ListCalendarsQuery,
  ListEventsQuery,
  ProviderCapabilities,
  RequestOptions,
  RetryOptions,
  UpdateEventInput,
} from '@calendar-sdk/core';
import {
  ProviderError,
  UnsupportedError,
  ValidationError,
  createTransport,
  defineProvider,
} from '@calendar-sdk/core';
import {
  buildIcsEvent,
  extractUid,
  formatUtcIcs,
  parseFreeBusy,
  parseIcsEvent,
  parseIcsEvents,
} from './ics.js';
import { parseMultistatus, resolveHref } from './xml.js';

/** Configuration for {@link createCalDavProvider}. */
export interface CalDavProviderConfig {
  /**
   * URL of the CalDAV calendar-home collection, e.g.
   * `https://caldav.icloud.com/123456/calendars/`. Calendar resources are discovered with a
   * Depth: 1 PROPFIND against this URL.
   */
  calendarHomeUrl: string;
  /** CalDAV username (Apple ID email for iCloud). */
  username: string;
  /** CalDAV password (an app-specific password for iCloud). */
  password: string;
  /** Injectable fetch for proxying, instrumentation or tests. Defaults to global fetch. */
  fetch?: FetchLike;
  /** Extra headers sent with every request. */
  headers?: Record<string, string>;
  /** Retry policy overrides. */
  retry?: Partial<RetryOptions>;
}

/** A CalDAV provider: a {@link CalendarProvider} with id 'caldav'. Experimental. */
export type CalDavProvider = CalendarProvider & {
  readonly id: 'caldav';
  readonly freeBusy: NonNullable<CalendarProvider['freeBusy']>;
};

const CAPABILITIES: ProviderCapabilities = {
  events: { create: true, update: true, delete: true, conference: false, attachments: false },
  freeBusy: true,
};

/**
 * Creates a stateless CalDAV provider using HTTP Basic authentication.
 *
 * Experimental: calendar discovery, events CRUD and free/busy are tested against recorded
 * fixtures only; server-specific extensions (sharing, alarms, vCard, push) are not supported.
 */
export function createCalDavProvider(config: CalDavProviderConfig): CalDavProvider {
  if (
    !config ||
    typeof config.calendarHomeUrl !== 'string' ||
    !/^https?:\/\//i.test(config.calendarHomeUrl)
  ) {
    throw new ValidationError('createCalDavProvider requires an absolute http(s) calendarHomeUrl', {
      provider: 'caldav',
    });
  }
  if (!config.username || !config.password) {
    throw new ValidationError('createCalDavProvider requires username and password', {
      provider: 'caldav',
    });
  }

  const calendarHomeUrl = config.calendarHomeUrl.endsWith('/')
    ? config.calendarHomeUrl
    : `${config.calendarHomeUrl}/`;
  const transport = createTransport({
    provider: 'caldav',
    fetch: config.fetch,
    headers: config.headers,
    retry: config.retry,
  });

  const authHeader = `Basic ${encodeBasicAuth(config.username, config.password)}`;
  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    Authorization: authHeader,
    ...extra,
  });

  const calendarResourceUrl = (calendarId: string) => `${calendarId.replace(/\/+$/, '')}/`;
  const eventResourceUrl = (calendarId: string, eventId: string) =>
    `${calendarId.replace(/\/+$/, '')}/${encodeURIComponent(eventId)}.ics`;

  const calendars = {
    list: async (query?: ListCalendarsQuery) => {
      if (query?.limit !== undefined || query?.pageToken !== undefined) {
        throw new UnsupportedError('CalDAV does not support limit or pageToken pagination', {
          provider: 'caldav',
        });
      }
      const { data } = await transport.request<string>({
        method: 'PROPFIND',
        path: calendarHomeUrl,
        headers: headers({ 'Content-Type': 'application/xml; charset=utf-8', Depth: '1' }),
        responseType: 'text',
        body: `<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop>
    <D:displayname/>
    <C:calendar-description/>
    <C:calendar-timezone/>
    <D:resourcetype/>
  </D:prop>
</D:propfind>`,
        signal: query?.signal,
        timeoutMs: query?.timeoutMs,
      });
      const items = parseMultistatus(data)
        .filter((response) => response.isCalendar)
        .map((response): Calendar => {
          const href = resolveHref(response.href, calendarHomeUrl);
          const calendar: Calendar = {
            id: href,
            name: response.props.displayName ?? '',
            primary: false,
            accessRole: 'owner',
            hidden: false,
            readOnly: false,
            raw: {
              href,
              displayName: response.props.displayName,
              description: response.props.description,
              timeZone: response.props.timeZone,
              color: response.props.color,
              etag: response.props.etag,
            },
          };
          if (response.props.description !== undefined) {
            calendar.description = response.props.description;
          }
          const timeZone = extractTimeZone(response.props.timeZone);
          if (timeZone !== undefined) calendar.timeZone = timeZone;
          const color = normalizeColor(response.props.color);
          if (color !== undefined) calendar.color = color;
          return calendar;
        });
      return { items };
    },
  };

  const readEventIcs = async (
    calendarId: string,
    eventId: string,
    options?: RequestOptions
  ): Promise<{ ics: string; etag?: string; href: string }> => {
    const href = eventResourceUrl(calendarId, eventId);
    const { data, headers: responseHeaders } = await transport.request<string>({
      path: href,
      headers: headers({ Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.8' }),
      responseType: 'text',
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
    if (typeof data !== 'string') {
      throw new ProviderError('CalDAV server returned an empty event resource', {
        provider: 'caldav',
        retryable: false,
      });
    }
    return { ics: data, etag: responseHeaders.etag, href };
  };

  const events = {
    list: async (calendarId: string, query?: ListEventsQuery) => {
      if (
        query?.pageToken !== undefined ||
        query?.limit !== undefined ||
        query?.q !== undefined ||
        query?.orderBy !== undefined ||
        query?.showDeleted !== undefined ||
        query?.singleEvents !== undefined
      ) {
        throw new UnsupportedError(
          'CalDAV events.list supports only timeMin and timeMax; filter or expand client-side',
          { provider: 'caldav' }
        );
      }
      const timeMin = toDateInstant(query?.timeMin);
      const timeMax = toDateInstant(query?.timeMax);
      let timeRange = '';
      if (timeMin || timeMax) {
        const startAttr = timeMin ? ` start="${formatUtcIcs(timeMin)}"` : '';
        const endAttr = timeMax ? ` end="${formatUtcIcs(timeMax)}"` : '';
        timeRange = `<C:time-range${startAttr}${endAttr}/>`;
      }
      const { data } = await transport.request<string>({
        method: 'REPORT',
        path: calendarResourceUrl(calendarId),
        headers: headers({
          'Content-Type': 'application/xml; charset=utf-8',
          Depth: '1',
        }),
        responseType: 'text',
        body: `<?xml version="1.0" encoding="utf-8"?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop>
    <D:getetag/>
    <C:calendar-data/>
  </D:prop>
  <C:filter>
    <C:comp-filter name="VCALENDAR">
      <C:comp-filter name="VEVENT">${timeRange}</C:comp-filter>
    </C:comp-filter>
  </C:filter>
</C:calendar-query>`,
        signal: query?.signal,
        timeoutMs: query?.timeoutMs,
      });
      const items: Event[] = [];
      for (const response of parseMultistatus(data)) {
        if (!response.props.calendarData) continue;
        const href = resolveHref(response.href, calendarResourceUrl(calendarId));
        const id = resourceIdFromHref(href);
        items.push(
          ...parseIcsEvents(response.props.calendarData, calendarId, {
            id,
            href,
            etag: response.props.etag,
          })
        );
      }
      return { items };
    },

    get: async (calendarId: string, eventId: string, options?: RequestOptions) => {
      const resource = await readEventIcs(calendarId, eventId, options);
      return parseIcsEvent(resource.ics, calendarId, {
        id: eventId,
        href: resource.href,
        etag: resource.etag,
      });
    },

    create: async (calendarId: string, input: CreateEventInput, options?: RequestOptions) => {
      assertSupportedInput(input);
      if (!input?.start || !input.end) {
        throw new ValidationError('events.create requires both start and end', {
          provider: 'caldav',
        });
      }
      const id = crypto.randomUUID();
      const uid = `${id}@calendar-sdk`;
      const ics = buildIcsEvent(uid, input);
      const href = eventResourceUrl(calendarId, id);
      const response = await transport.request<void>({
        method: 'PUT',
        path: href,
        headers: headers({
          'Content-Type': 'text/calendar; charset=utf-8',
          'If-None-Match': '*',
        }),
        body: ics,
        responseType: 'empty',
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      const etag = response.headers.etag;
      return parseIcsEvent(ics, calendarId, { id, href, etag });
    },

    update: async (
      calendarId: string,
      eventId: string,
      patch: UpdateEventInput,
      options?: RequestOptions
    ) => {
      assertSupportedInput(patch);
      const existing = await readEventIcs(calendarId, eventId, options);
      const current = parseIcsEvent(existing.ics, calendarId, { id: eventId });
      const merged: CreateEventInput = {
        title: patch.title ?? current.title,
        description: patch.description !== undefined ? patch.description : current.description,
        location: patch.location !== undefined ? patch.location : current.location,
        start: patch.start ?? current.start,
        end: patch.end ?? current.end,
        status: patch.status ?? current.status,
        transparency: patch.transparency ?? current.transparency,
        visibility: patch.visibility ?? current.visibility,
        attendees:
          patch.attendees ??
          current.attendees.map((attendee) => ({
            email: attendee.email,
            displayName: attendee.displayName,
            optional: attendee.optional,
          })),
        recurrence:
          patch.recurrence === null
            ? undefined
            : patch.recurrence !== undefined
              ? patch.recurrence
              : current.recurrence,
      };
      const uid = extractUid(existing.ics) ?? `${eventId}@calendar-sdk`;
      const ics = buildIcsEvent(uid, merged, new Date(), current.organizer);
      const href = eventResourceUrl(calendarId, eventId);
      const response = await transport.request<void>({
        method: 'PUT',
        path: href,
        headers: headers({ 'Content-Type': 'text/calendar; charset=utf-8' }),
        body: ics,
        responseType: 'empty',
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      return parseIcsEvent(ics, calendarId, {
        id: eventId,
        href,
        etag: response.headers.etag ?? existing.etag,
      });
    },

    delete: async (calendarId: string, eventId: string, options?: RequestOptions) => {
      try {
        await transport.request<void>({
          method: 'DELETE',
          path: eventResourceUrl(calendarId, eventId),
          headers: headers(),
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
        provider: 'caldav',
      });
    }
    const timeMin = toDateInstant(query.timeMin);
    const timeMax = toDateInstant(query.timeMax);
    if (!timeMin || !timeMax) {
      throw new ValidationError('freeBusy requires timeMin and timeMax', { provider: 'caldav' });
    }
    const calendarsResult: FreeBusyResult['calendars'] = {};
    for (const calendarId of query.calendars) {
      const { data } = await transport.request<string>({
        method: 'REPORT',
        path: calendarResourceUrl(calendarId),
        headers: headers({ 'Content-Type': 'application/xml; charset=utf-8', Depth: '1' }),
        responseType: 'text',
        body: `<?xml version="1.0" encoding="utf-8"?>
<C:free-busy-query xmlns:C="urn:ietf:params:xml:ns:caldav">
  <C:time-range start="${formatUtcIcs(timeMin)}" end="${formatUtcIcs(timeMax)}"/>
</C:free-busy-query>`,
        signal: query.signal,
        timeoutMs: query.timeoutMs,
      });
      calendarsResult[calendarId] = parseFreeBusy(data);
    }
    return { calendars: calendarsResult, timeZone: query.timeZone ?? 'UTC' };
  };

  const provider = defineProvider({
    id: 'caldav' as const,
    capabilities: CAPABILITIES,
    calendars,
    events,
    freeBusy,
  });
  return provider as CalDavProvider;
}

function encodeBasicAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function extractTimeZone(calendarTimezone: string | undefined): string | undefined {
  if (!calendarTimezone) return undefined;
  const match = /TZID[^:\r\n]*:([^\r\n]+)/.exec(calendarTimezone);
  return match?.[1]?.trim() || undefined;
}

function normalizeColor(color: string | undefined): string | undefined {
  if (!color) return undefined;
  const trimmed = color.trim();
  const eightDigit = /^#([0-9a-fA-F]{6})[0-9a-fA-F]{2}$/.exec(trimmed);
  return eightDigit ? `#${eightDigit[1]}` : trimmed;
}

function resourceIdFromHref(href: string): string {
  const withoutQuery = href.split(/[?#]/)[0] ?? href;
  const last = withoutQuery.replace(/\/+$/, '').split('/').pop() ?? '';
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    // Keep the raw segment when it is not valid percent-encoding.
  }
  return decoded.endsWith('.ics') ? decoded.slice(0, -4) : decoded;
}

function toDateInstant(value: Date | string | undefined): Date | undefined {
  if (value === undefined) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError('Invalid Date passed to CalDAV query', { provider: 'caldav' });
  }
  return date;
}

function assertSupportedInput(input: { conference?: unknown; attachments?: unknown }) {
  if (input.conference !== undefined) {
    throw new UnsupportedError('CalDAV provider does not support conference links', {
      provider: 'caldav',
    });
  }
  if (input.attachments !== undefined) {
    throw new UnsupportedError('CalDAV provider does not support attachments', {
      provider: 'caldav',
    });
  }
}

function isGone(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = (error as { status?: unknown }).status;
  return status === 404 || status === 410;
}
