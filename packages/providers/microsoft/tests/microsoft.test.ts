import { describe, expect, it, vi } from 'vitest';
import {
  AuthenticationError,
  NotFoundError,
  PermissionDeniedError,
  ProviderError,
  type RateLimitError,
  UnsupportedError,
  ValidationError,
} from '@calendar-sdk/core';
import type { FetchLike } from '@calendar-sdk/core';
import { createMicrosoftProvider } from '@calendar-sdk/microsoft';
import calendarsPage1 from './fixtures/calendars-page1.json';
import calendarsPage2 from './fixtures/calendars-page2.json';
import eventsPage1 from './fixtures/events-page1.json';
import eventsPage2 from './fixtures/events-page2.json';
import eventCreated from './fixtures/event-created.json';
import eventUpdated from './fixtures/event-updated.json';
import freeBusyBody from './fixtures/freebusy.json';
import error401 from './fixtures/error-401.json';
import error403 from './fixtures/error-403.json';
import error404 from './fixtures/error-404.json';
import error429 from './fixtures/error-429.json';
import error500 from './fixtures/error-500.json';
import error503 from './fixtures/error-503.json';

interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeFetch(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn: FetchLike = async (input, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: Call = {
      url: new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      ),
      method: (init?.method ?? 'GET').toUpperCase(),
      headers,
      body,
    };
    calls.push(call);
    return handler(call);
  };
  return { fetch: fn, calls };
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function providerWith(
  handler: (call: Call) => Response | Promise<Response>,
  options: {
    getAccessToken?: () => string | Promise<string>;
    retry?: { maxRetries?: number; initialDelayMs?: number; maxDelayMs?: number };
  } = {}
) {
  const { fetch, calls } = fakeFetch(handler);
  const getAccessToken = options.getAccessToken ?? vi.fn(() => 'ms-token');
  const provider = createMicrosoftProvider({
    getAccessToken,
    fetch,
    retry: { initialDelayMs: 0, maxDelayMs: 0, ...options.retry },
  });
  return { provider, calls, getAccessToken };
}

const CAL = 'cal-1';

describe('createMicrosoftProvider configuration', () => {
  it('requires a token callback and exposes capabilities', () => {
    expect(() => createMicrosoftProvider(undefined as never)).toThrow(ValidationError);
    const { provider } = providerWith(() => json({}));
    expect(provider.id).toBe('microsoft');
    expect(provider.capabilities).toEqual({
      events: { create: true, update: true, delete: true, conference: false, attachments: false },
      freeBusy: true,
    });
  });

  it('sends Bearer token and UTC preference on each request', async () => {
    const getAccessToken = vi.fn(async () => 'tok-1');
    const { provider, calls } = providerWith(() => json({ value: [] }), { getAccessToken });
    await provider.calendars.list();
    expect(calls[0]!.headers.authorization).toBe('Bearer tok-1');
    expect(calls[0]!.headers.prefer).toBe('outlook.timezone="UTC"');
    expect(getAccessToken).toHaveBeenCalledTimes(1);
  });
});

describe('Microsoft calendars', () => {
  it('lists calendars and follows @odata.nextLink through pageToken', async () => {
    const { provider, calls } = providerWith((call) =>
      call.url.searchParams.has('$skiptoken') ? json(calendarsPage2) : json(calendarsPage1)
    );
    const page = await provider.calendars.list({ limit: 2 });
    expect(calls[0]!.url.pathname).toBe('/v1.0/me/calendars');
    expect(calls[0]!.url.searchParams.get('$top')).toBe('2');
    expect(page.nextPageToken).toBe(
      'https://graph.microsoft.com/v1.0/me/calendars?$top=2&$skiptoken=abc'
    );
    expect(page.items[0]).toEqual({
      id: 'cal-1',
      name: 'Calendar',
      color: '#9fe1e7',
      primary: true,
      accessRole: 'owner',
      hidden: false,
      readOnly: false,
      raw: calendarsPage1.value[0],
    });
    expect(page.items[1]).toMatchObject({
      id: 'cal-2',
      name: 'Team',
      color: '#0078d4',
      primary: false,
      accessRole: 'reader',
      readOnly: true,
    });

    calls.length = 0;
    const collected = [];
    for await (const calendar of provider.calendars.iterate()) collected.push(calendar.id);
    expect(collected).toEqual(['cal-1', 'cal-2', 'cal-3']);
    expect(calls.map((call) => call.url.toString())).toEqual([
      'https://graph.microsoft.com/v1.0/me/calendars',
      'https://graph.microsoft.com/v1.0/me/calendars?$top=2&$skiptoken=abc',
    ]);
  });

  it('rejects malformed responses', async () => {
    const { provider } = providerWith(() => json({}));
    await expect(provider.calendars.list()).rejects.toMatchObject({
      name: 'ProviderError',
      retryable: false,
    });
  });
});

describe('Microsoft events', () => {
  it('lists calendarView events with query defaults and maps every field', async () => {
    const { provider, calls } = providerWith(() => json(eventsPage1));
    const page = await provider.events.list(CAL, {
      limit: 25,
      timeMin: new Date('2026-08-01T00:00:00Z'),
      timeMax: new Date('2026-08-31T00:00:00Z'),
    });
    expect(calls[0]!.url.pathname).toBe('/v1.0/me/calendars/cal-1/calendarView');
    expect(calls[0]!.url.searchParams.get('$top')).toBe('25');
    expect(calls[0]!.url.searchParams.get('startDateTime')).toBe('2026-08-01T00:00:00.000Z');
    expect(calls[0]!.url.searchParams.get('endDateTime')).toBe('2026-08-31T00:00:00.000Z');
    expect(page.nextPageToken).toBe(eventsPage1['@odata.nextLink']);

    const [meeting, allDay, occurrence] = page.items;
    expect(meeting).toMatchObject({
      id: 'AAMkAD-1',
      calendarId: CAL,
      title: 'Design review',
      description: 'Bring mocks',
      location: 'Room 4',
      allDay: false,
      start: { dateTime: '2026-08-01T14:00:00.000Z', timeZone: 'America/New_York' },
      end: { dateTime: '2026-08-01T15:00:00.000Z', timeZone: 'America/New_York' },
      status: 'confirmed',
      transparency: 'opaque',
      visibility: 'default',
      organizer: { email: 'ada@example.com', displayName: 'Ada Lovelace' },
      htmlLink: 'https://outlook.office365.com/owa/?itemid=AAMkAD-1',
      recurrenceMaster: true,
      etag: 'W/"etag-1"',
      iCalUid: 'iCal-1@example.com',
      attachments: [],
    });
    expect(meeting!.attendees).toEqual([
      { email: 'grace@example.com', displayName: 'Grace Hopper', responseStatus: 'accepted' },
      {
        email: 'alan@example.com',
        displayName: 'Alan Turing',
        responseStatus: 'tentative',
        optional: true,
      },
    ]);
    expect(meeting!.createdAt?.toISOString()).toBe('2026-07-28T09:00:00.000Z');
    expect(meeting!.updatedAt?.toISOString()).toBe('2026-07-29T10:30:00.000Z');

    expect(allDay).toMatchObject({
      start: { date: '2026-08-08' },
      end: { date: '2026-08-10' },
      allDay: true,
      transparency: 'transparent',
      visibility: 'private',
      attendees: [],
    });
    expect('timeZone' in allDay!.start).toBe(false);

    expect(occurrence).toMatchObject({
      id: 'AAMkAD-3_occ',
      recurringEventId: 'series-1',
      recurrenceMaster: false,
    });
  });

  it('iterates across nextLink pages and honours maxItems/maxPages/signal', async () => {
    const { provider, calls } = providerWith((call) =>
      call.url.searchParams.has('$skiptoken') ? json(eventsPage2) : json(eventsPage1)
    );
    const ids = [];
    for await (const event of provider.events.iterate(CAL, { maxItems: 4 })) ids.push(event.id);
    expect(ids).toEqual(['AAMkAD-1', 'AAMkAD-2', 'AAMkAD-3_occ', 'AAMkAD-4']);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url.searchParams.get('$skiptoken')).toBe('page2');

    calls.length = 0;
    const onePage = [];
    for await (const event of provider.events.iterate(CAL, { maxPages: 1 })) onePage.push(event.id);
    expect(onePage).toEqual(['AAMkAD-1', 'AAMkAD-2', 'AAMkAD-3_occ']);
    expect(calls).toHaveLength(1);

    const controller = new AbortController();
    controller.abort();
    await expect(
      provider.events.iterate(CAL, { signal: controller.signal }).next()
    ).rejects.toMatchObject({
      name: 'AbortError',
      code: 'ABORTED',
    });
  });

  it('maps cancelled events, missing subjects and recurrence rules', async () => {
    const { provider } = providerWith(() => json(eventsPage2));
    const page = await provider.events.list(CAL);
    const [cancelled, series] = page.items;
    expect(cancelled).toMatchObject({ id: 'AAMkAD-4', title: '', status: 'cancelled' });
    expect(cancelled!.organizer).toBeUndefined();
    expect(series!.title).toBe('Standup');
    expect(series!.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261228T235959Z']);
  });

  it('rejects unsupported list query options and malformed events', async () => {
    const { provider, calls } = providerWith(() => json(eventsPage1));
    await expect(provider.events.list(CAL, { q: 'review' })).rejects.toBeInstanceOf(
      UnsupportedError
    );
    await expect(provider.events.list(CAL, { showDeleted: true })).rejects.toBeInstanceOf(
      UnsupportedError
    );
    expect(calls).toHaveLength(0);

    const { provider: malformed } = providerWith(() => json({ value: [{ id: 'no-start' }] }));
    await expect(malformed.events.list(CAL)).rejects.toBeInstanceOf(ProviderError);
  });

  it('gets an event without a prior list call', async () => {
    const { provider, calls } = providerWith(() => json(eventsPage1.value[0]));
    const event = await provider.events.get(CAL, 'AAMkAD-1');
    expect(calls[0]!.url.pathname).toBe('/v1.0/me/calendars/cal-1/events/AAMkAD-1');
    expect(event.id).toBe('AAMkAD-1');
  });

  it('creates events with attendees, recurrence and timezone conversion', async () => {
    const { provider, calls } = providerWith(() => json(eventCreated));
    const event = await provider.events.create(CAL, {
      title: 'Coffee',
      description: 'With Ada',
      location: 'Cafe',
      start: { dateTime: '2026-08-01T10:00:00Z', timeZone: 'UTC' },
      end: { dateTime: '2026-08-01T10:30:00Z', timeZone: 'UTC' },
      attendees: [{ email: 'ada@example.com', displayName: 'Ada Lovelace' }],
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=5'],
      transparency: 'opaque',
      visibility: 'private',
      status: 'confirmed',
    });
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url.pathname).toBe('/v1.0/me/calendars/cal-1/events');
    const body = calls[0]!.body as Record<string, any>;
    expect(body.subject).toBe('Coffee');
    expect(body.body).toEqual({ contentType: 'text', content: 'With Ada' });
    expect(body.location).toEqual({ displayName: 'Cafe' });
    expect(body.start).toEqual({ dateTime: '2026-08-01T10:00:00.0000000', timeZone: 'UTC' });
    expect(body.end).toEqual({ dateTime: '2026-08-01T10:30:00.0000000', timeZone: 'UTC' });
    expect(body.isAllDay).toBe(false);
    expect(body.showAs).toBe('busy');
    expect(body.sensitivity).toBe('private');
    expect(body.attendees).toEqual([
      { emailAddress: { address: 'ada@example.com', name: 'Ada Lovelace' }, type: 'required' },
    ]);
    expect(body.recurrence).toEqual({
      pattern: { interval: 1, type: 'weekly', daysOfWeek: ['monday'] },
      range: { type: 'numbered', startDate: '2026-08-01', numberOfOccurrences: 5 },
    });
    expect(event).toMatchObject({ id: 'AAMkAD-new', title: 'Coffee', calendarId: CAL });

    // All-day events convert to midnight with isAllDay true.
    await provider.events.create(CAL, {
      title: 'Offsite',
      start: { date: '2026-08-08' },
      end: { date: '2026-08-10' },
    });
    const allDayBody = calls[1]!.body as Record<string, any>;
    expect(allDayBody.start).toEqual({ dateTime: '2026-08-08T00:00:00.0000000', timeZone: 'UTC' });
    expect(allDayBody.end).toEqual({ dateTime: '2026-08-10T00:00:00.0000000', timeZone: 'UTC' });
    expect(allDayBody.isAllDay).toBe(true);

    // Wall-clock conversion preserves the instant when a timeZone is supplied.
    await provider.events.create(CAL, {
      title: 'NY call',
      start: { dateTime: '2026-08-01T14:00:00Z', timeZone: 'America/New_York' },
      end: { dateTime: '2026-08-01T15:00:00Z', timeZone: 'America/New_York' },
    });
    const zonedBody = calls[2]!.body as Record<string, any>;
    expect(zonedBody.start).toEqual({
      dateTime: '2026-08-01T10:00:00.0000000',
      timeZone: 'America/New_York',
    });
  });

  it('validates create inputs and rejects unsupported features', async () => {
    const { provider, calls } = providerWith(() => json(eventCreated));
    await expect(provider.events.create(CAL, { title: 'x' } as never)).rejects.toBeInstanceOf(
      ValidationError
    );
    await expect(
      provider.events.create(CAL, {
        title: 'x',
        start: { dateTime: '2026-08-01T10:00:00Z' },
        end: { dateTime: '2026-08-01T10:30:00Z' },
        conference: {},
      })
    ).rejects.toBeInstanceOf(UnsupportedError);
    await expect(
      provider.events.create(CAL, {
        title: 'x',
        start: { dateTime: '2026-08-01T10:00:00Z' },
        end: { dateTime: '2026-08-01T10:30:00Z' },
        attachments: [{ fileUrl: 'https://example.com/a.pdf' }],
      })
    ).rejects.toBeInstanceOf(UnsupportedError);
    await expect(
      provider.events.create(CAL, {
        title: 'x',
        start: { dateTime: '2026-08-01T10:00:00Z' },
        end: { dateTime: '2026-08-01T10:30:00Z' },
        recurrence: ['EXDATE:20260808T100000Z'],
      })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      provider.events.create(CAL, {
        title: 'x',
        start: { dateTime: '2026-08-01T10:00:00Z' },
        end: { dateTime: '2026-08-01T10:30:00Z' },
        status: 'cancelled',
      })
    ).rejects.toBeInstanceOf(UnsupportedError);
    expect(calls).toHaveLength(0);
  });

  it('updates only supplied fields', async () => {
    const { provider, calls } = providerWith(() => json(eventUpdated));
    const event = await provider.events.update(CAL, 'AAMkAD-new', { title: 'Tea' });
    expect(calls[0]!.method).toBe('PATCH');
    expect(calls[0]!.url.pathname).toBe('/v1.0/me/calendars/cal-1/events/AAMkAD-new');
    expect(calls[0]!.body).toEqual({ subject: 'Tea' });
    expect(event.title).toBe('Tea');

    await provider.events.update(CAL, 'AAMkAD-new', {
      location: 'Kitchen',
      attendees: [],
      visibility: 'private',
      transparency: 'transparent',
      recurrence: null,
    });
    expect(calls[1]!.body).toEqual({
      location: { displayName: 'Kitchen' },
      attendees: [],
      sensitivity: 'private',
      showAs: 'free',
      recurrence: null,
    });
  });

  it('fetches the existing event to resolve recurrence start date when needed', async () => {
    const { provider, calls } = providerWith((call) =>
      call.method === 'GET' ? json(eventsPage1.value[0]) : json(eventUpdated)
    );
    await provider.events.update(CAL, 'AAMkAD-1', {
      recurrence: ['FREQ=DAILY;COUNT=3'],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.method).toBe('GET');
    expect(calls[1]!.method).toBe('PATCH');
    const body = calls[1]!.body as Record<string, any>;
    expect(body.recurrence).toEqual({
      pattern: { interval: 1, type: 'daily' },
      range: { type: 'numbered', startDate: '2026-08-01', numberOfOccurrences: 3 },
    });
  });

  it('deletes idempotently', async () => {
    const { provider, calls } = providerWith((call) => {
      if (call.url.pathname.endsWith('/gone')) return json(error404, 404);
      if (call.url.pathname.endsWith('/forbidden')) return json(error403, 403);
      return new Response(null, { status: 204 });
    });
    await provider.events.delete(CAL, 'AAMkAD-1');
    expect(calls[0]!.method).toBe('DELETE');
    await expect(provider.events.delete(CAL, 'gone')).resolves.toBeUndefined();
    await expect(provider.events.delete(CAL, 'forbidden')).rejects.toBeInstanceOf(
      PermissionDeniedError
    );
  });
});

describe('Microsoft freeBusy', () => {
  it('calls getSchedule and maps items to free/busy/tentative/busy', async () => {
    const { provider, calls } = providerWith(() => json(freeBusyBody));
    const result = await provider.freeBusy!({
      timeMin: new Date('2026-08-01T00:00:00Z'),
      timeMax: new Date('2026-08-02T00:00:00Z'),
      calendars: ['ada@example.com', 'grace@example.com'],
      timeZone: 'UTC',
    });
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url.pathname).toBe('/v1.0/me/calendar/getSchedule');
    expect(calls[0]!.body).toEqual({
      schedules: ['ada@example.com', 'grace@example.com'],
      startTime: { dateTime: '2026-08-01T00:00:00.000Z', timeZone: 'UTC' },
      endTime: { dateTime: '2026-08-02T00:00:00.000Z', timeZone: 'UTC' },
    });
    expect(result.calendars['ada@example.com']!.map((block) => block.status)).toEqual([
      'busy',
      'free',
      'tentative',
      'busy',
    ]);
    expect(result.calendars['ada@example.com']![0]).toMatchObject({
      start: new Date('2026-08-01T10:00:00Z'),
      end: new Date('2026-08-01T11:00:00Z'),
    });
    expect(result.calendars['grace@example.com']).toEqual([]);
    expect(result.raw).toEqual(freeBusyBody);

    await expect(
      provider.freeBusy!({ timeMin: new Date(), timeMax: new Date(), calendars: [] })
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('Microsoft error handling', () => {
  const cases = [
    { status: 401, body: error401, name: 'AuthenticationError' },
    { status: 403, body: error403, name: 'PermissionDeniedError' },
    { status: 404, body: error404, name: 'NotFoundError' },
    { status: 429, body: error429, name: 'RateLimitError' },
    { status: 500, body: error500, name: 'ProviderError' },
  ] as const;

  for (const testCase of cases) {
    it(`maps HTTP ${testCase.status} to ${testCase.name}`, async () => {
      const { provider, calls } = providerWith(
        () =>
          json(
            testCase.body,
            testCase.status,
            testCase.status === 429 ? { 'retry-after': '1' } : {}
          ),
        { retry: { maxRetries: 0 } }
      );
      const error = await provider.events.get(CAL, 'AAMkAD-1').catch((err: unknown) => err);
      expect((error as Error).name).toBe(testCase.name);
      expect((error as { provider: string }).provider).toBe('microsoft');
      expect((error as { status: number }).status).toBe(testCase.status);
      expect(calls).toHaveLength(1);
      if (testCase.status === 401) expect(error).toBeInstanceOf(AuthenticationError);
      if (testCase.status === 403) expect(error).toBeInstanceOf(PermissionDeniedError);
      if (testCase.status === 404) expect(error).toBeInstanceOf(NotFoundError);
      if (testCase.status === 429) expect((error as RateLimitError).retryAfterMs).toBe(1000);
      if (testCase.status === 500) expect((error as ProviderError).retryable).toBe(true);
    });
  }

  it('retries GET on 5xx but not POST create', async () => {
    let attempt = 0;
    const { provider: reader, calls: getCalls } = providerWith(
      () => {
        attempt += 1;
        if (attempt === 1) return json(error503, 503);
        return json(eventsPage1.value[0]);
      },
      { retry: { maxRetries: 2 } }
    );
    await expect(reader.events.get(CAL, 'AAMkAD-1')).resolves.toMatchObject({ id: 'AAMkAD-1' });
    expect(getCalls).toHaveLength(2);

    const { provider: writer, calls: postCalls } = providerWith(() => json(error500, 500), {
      retry: { maxRetries: 3 },
    });
    await expect(
      writer.events.create(CAL, {
        title: 'No duplicates',
        start: { dateTime: '2026-08-01T10:00:00Z' },
        end: { dateTime: '2026-08-01T10:30:00Z' },
      })
    ).rejects.toBeInstanceOf(ProviderError);
    expect(postCalls).toHaveLength(1);
  });
});
