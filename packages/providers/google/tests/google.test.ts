import { describe, expect, it, vi } from 'vitest';
import {
  AbortError,
  AuthenticationError,
  ConflictError,
  NotFoundError,
  PermissionDeniedError,
  ProviderError,
  RateLimitError,
  UnsupportedError,
  ValidationError,
} from '@calendar-sdk/core';
import type { FetchLike } from '@calendar-sdk/core';
import { createGoogleProvider } from '@calendar-sdk/google';
import calendarsPage1 from './fixtures/calendars-page1.json';
import calendarsPage2 from './fixtures/calendars-page2.json';
import eventsPage1 from './fixtures/events-page1.json';
import eventsPage2 from './fixtures/events-page2.json';
import eventCreated from './fixtures/event-created.json';
import eventUpdated from './fixtures/event-updated.json';
import freeBusyBody from './fixtures/freebusy.json';
import error401 from './fixtures/error-401.json';
import error403 from './fixtures/error-403.json';
import error403Rate from './fixtures/error-403-ratelimit.json';
import error404 from './fixtures/error-404.json';
import error409 from './fixtures/error-409.json';
import error410 from './fixtures/error-410.json';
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
  const getAccessToken = options.getAccessToken ?? vi.fn(() => 'test-token');
  const provider = createGoogleProvider({
    getAccessToken,
    fetch,
    retry: { initialDelayMs: 0, maxDelayMs: 0, ...options.retry },
  });
  return { provider, calls, getAccessToken };
}

const CAL = 'ada@example.com';

describe('createGoogleProvider configuration', () => {
  it('requires a getAccessToken callback', () => {
    expect(() => createGoogleProvider(undefined as never)).toThrow(ValidationError);
    expect(() => createGoogleProvider({} as never)).toThrow(ValidationError);
  });

  it('calls getAccessToken for every HTTP request and propagates its errors', async () => {
    const getAccessToken = vi.fn(async () => 'token-1');
    const { provider, calls } = providerWith(
      (call) => json(call.url.pathname.endsWith('/calendarList') ? calendarsPage1 : eventsPage2),
      { getAccessToken }
    );
    await provider.calendars.list();
    await provider.events.list(CAL);
    expect(getAccessToken).toHaveBeenCalledTimes(2);
    expect(calls[0]!.headers.authorization).toBe('Bearer token-1');
    expect(calls[1]!.headers.authorization).toBe('Bearer token-1');

    const failure = new Error('no refresh token');
    const { provider: broken, calls: brokenCalls } = providerWith(() => json(calendarsPage1), {
      getAccessToken: async () => {
        throw failure;
      },
    });
    await expect(broken.calendars.list()).rejects.toBe(failure);
    expect(brokenCalls).toHaveLength(0);
  });

  it('rejects an empty access token with AuthenticationError', async () => {
    const { provider, calls } = providerWith(() => json(calendarsPage1), {
      getAccessToken: async () => '',
    });
    await expect(provider.calendars.list()).rejects.toBeInstanceOf(AuthenticationError);
    expect(calls).toHaveLength(0);
  });

  it('publishes capabilities', () => {
    const { provider } = providerWith(() => json({}));
    expect(provider.id).toBe('google');
    expect(provider.capabilities).toEqual({
      events: { create: true, update: true, delete: true, conference: true, attachments: true },
      freeBusy: true,
    });
  });
});

describe('Google calendars', () => {
  it('lists calendars with showHidden/showDeleted params and maps the entry fields', async () => {
    const { provider, calls } = providerWith((call) =>
      json(call.url.searchParams.has('pageToken') ? calendarsPage2 : calendarsPage1)
    );
    const page = await provider.calendars.list({
      showHidden: false,
      showDeleted: false,
      limit: 50,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('GET');
    expect(calls[0]!.url.pathname).toBe('/calendar/v3/users/me/calendarList');
    expect(calls[0]!.url.searchParams.get('showHidden')).toBe('false');
    expect(calls[0]!.url.searchParams.get('showDeleted')).toBe('false');
    expect(calls[0]!.url.searchParams.get('maxResults')).toBe('50');
    expect(calls[0]!.url.searchParams.has('pageToken')).toBe(false);

    expect(page.nextPageToken).toBe('cal-page-2');
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toEqual({
      id: 'ada@example.com',
      name: 'Ada Lovelace',
      description: 'Primary calendar',
      timeZone: 'Europe/London',
      color: '#9fe1e7',
      primary: true,
      accessRole: 'owner',
      hidden: false,
      readOnly: false,
      raw: calendarsPage1.items[0],
    });
    expect(page.items[1]).toMatchObject({
      id: 'team@group.calendar.google.com',
      name: 'Team',
      primary: false,
      accessRole: 'reader',
      hidden: true,
      readOnly: true,
    });
  });

  it('does not send showHidden/showDeleted when not requested', async () => {
    const { provider, calls } = providerWith(() => json({ items: [] }));
    await provider.calendars.list();
    expect(calls[0]!.url.searchParams.has('showHidden')).toBe(false);
    expect(calls[0]!.url.searchParams.has('showDeleted')).toBe(false);
  });

  it('iterates across pages and forwards pageToken', async () => {
    const { provider, calls } = providerWith((call) =>
      call.url.searchParams.get('pageToken') === 'cal-page-2'
        ? json(calendarsPage2)
        : json(calendarsPage1)
    );
    const calendars = [];
    for await (const calendar of provider.calendars.iterate({ limit: 2 })) {
      calendars.push(calendar);
    }
    expect(calendars.map((calendar) => calendar.id)).toEqual([
      'ada@example.com',
      'team@group.calendar.google.com',
      'en.uk#holiday@group.v.calendar.google.com',
    ]);
    expect(calls[0]!.url.searchParams.getAll('maxResults')).toEqual(['2']);
    expect(calls[1]!.url.searchParams.get('pageToken')).toBe('cal-page-2');
    expect(calendars[2]).toMatchObject({
      primary: false,
      accessRole: 'freeBusyReader',
      readOnly: true,
      color: '#0b8043',
    });
  });

  it('rejects malformed calendarList responses', async () => {
    const { provider } = providerWith(() => json({ kind: 'calendar#calendarList' }));
    await expect(provider.calendars.list()).rejects.toMatchObject({
      name: 'ProviderError',
      code: 'PROVIDER_ERROR',
      retryable: false,
    });
  });
});

describe('Google events', () => {
  it('lists events with query parameters and maps every fixture event faithfully', async () => {
    const { provider, calls } = providerWith(() => json(eventsPage1));
    const page = await provider.events.list(CAL, {
      limit: 250,
      singleEvents: true,
      orderBy: 'startTime',
      timeMin: new Date('2026-08-01T00:00:00Z'),
      timeMax: '2026-08-08T00:00:00Z',
      q: 'review',
      showDeleted: true,
      timeZone: 'Europe/London',
    });

    const params = calls[0]!.url.searchParams;
    expect(calls[0]!.url.pathname).toBe('/calendar/v3/calendars/ada%40example.com/events');
    expect(params.get('maxResults')).toBe('250');
    expect(params.get('singleEvents')).toBe('true');
    expect(params.get('orderBy')).toBe('startTime');
    expect(params.get('timeMin')).toBe('2026-08-01T00:00:00.000Z');
    expect(params.get('timeMax')).toBe('2026-08-08T00:00:00.000Z');
    expect(params.get('q')).toBe('review');
    expect(params.get('showDeleted')).toBe('true');
    expect(params.get('timeZone')).toBe('Europe/London');

    expect(page.nextPageToken).toBe('ev-page-2');
    expect(page.items).toHaveLength(4);
    const [meeting, allDay, instance, cancelled] = page.items;

    expect(meeting).toMatchObject({
      id: 'evt-1',
      calendarId: CAL,
      title: 'Weekly design review',
      description: 'Bring the latest mocks',
      location: 'Room 4, London',
      allDay: false,
      start: { dateTime: '2026-08-01T10:00:00+01:00', timeZone: 'Europe/London' },
      end: { dateTime: '2026-08-01T11:00:00+01:00', timeZone: 'Europe/London' },
      status: 'confirmed',
      transparency: 'opaque',
      visibility: 'public',
      organizer: { email: 'ada@example.com', displayName: 'Ada Lovelace', self: true },
      htmlLink: 'https://www.google.com/calendar/event?eid=evt-1',
      recurrenceMaster: true,
      etag: '"etag-event-1"',
      iCalUid: 'evt-1@google.com',
    });
    expect(meeting!.attendees).toHaveLength(3);
    expect(meeting!.attendees[0]).toMatchObject({
      email: 'ada@example.com',
      self: true,
      organizer: true,
      responseStatus: 'accepted',
    });
    expect(meeting!.attendees[2]).toMatchObject({
      email: 'alan@example.com',
      responseStatus: 'tentative',
      optional: true,
    });
    expect(meeting!.conference).toMatchObject({
      conferenceId: 'abc-defg-hij',
      solution: 'hangoutsMeet',
      name: 'Google Meet',
    });
    expect(meeting!.conference?.entryPoints[0]).toMatchObject({
      entryPointType: 'video',
      uri: 'https://meet.google.com/abc-defg-hij',
    });
    expect(meeting!.attachments).toEqual([
      {
        fileId: '123',
        fileUrl: 'https://drive.google.com/file/d/123/view',
        title: 'Design brief',
        mimeType: 'application/pdf',
        iconUrl: 'https://drive.google.com/icon17.png',
      },
    ]);
    expect(meeting!.createdAt?.toISOString()).toBe('2026-07-28T09:00:00.000Z');
    expect(meeting!.updatedAt?.toISOString()).toBe('2026-07-29T10:30:00.000Z');
    expect(meeting!.raw).toEqual(eventsPage1.items[0]);

    expect(allDay).toMatchObject({
      start: { date: '2026-08-08' },
      end: { date: '2026-08-10' },
      allDay: true,
      transparency: 'transparent',
      visibility: 'private',
      attendees: [],
    });
    expect('timeZone' in allDay!.start).toBe(false);

    expect(instance).toMatchObject({
      id: 'evt-3_20260803T090000Z',
      recurringEventId: 'evt-3',
      recurrenceMaster: false,
      title: 'Weekly sync',
    });

    expect(cancelled).toMatchObject({ id: 'evt-4', status: 'cancelled', title: '' });
    expect(cancelled!.organizer).toEqual({ email: 'grace@example.com', self: undefined });
    expect(cancelled!.htmlLink).toBeUndefined();
  });

  it('does not invent a title fallback', async () => {
    const { provider } = providerWith(() => json(eventsPage2));
    const page = await provider.events.list(CAL);
    expect(page.items[0]!.title).toBe('');
  });

  it('iterates events across pages, supports maxItems/maxPages and aborts', async () => {
    const { provider, calls } = providerWith((call) =>
      call.url.searchParams.get('pageToken') === 'ev-page-2' ? json(eventsPage2) : json(eventsPage1)
    );
    const collected = [];
    for await (const event of provider.events.iterate(CAL, { limit: 250, maxItems: 5 })) {
      collected.push(event.id);
    }
    expect(collected).toEqual(['evt-1', 'evt-2', 'evt-3_20260803T090000Z', 'evt-4', 'evt-5']);
    expect(calls[0]!.url.searchParams.get('maxResults')).toBe('250');
    expect(calls[1]!.url.searchParams.get('pageToken')).toBe('ev-page-2');

    calls.length = 0;
    const firstPageOnly = [];
    for await (const event of provider.events.iterate(CAL, { maxPages: 1 }))
      firstPageOnly.push(event.id);
    expect(firstPageOnly).toEqual(['evt-1', 'evt-2', 'evt-3_20260803T090000Z', 'evt-4']);
    expect(calls).toHaveLength(1);

    const controller = new AbortController();
    controller.abort();
    await expect(
      provider.events.iterate(CAL, { signal: controller.signal }).next()
    ).rejects.toMatchObject({ name: 'AbortError', code: 'ABORTED' });

    const mid = new AbortController();
    const iterator = provider.events.iterate(CAL, { signal: mid.signal });
    expect((await iterator.next()).value.id).toBe('evt-1');
    mid.abort();
    await expect(iterator.next()).rejects.toBeInstanceOf(AbortError);
  });

  it('gets an event without a prior list call', async () => {
    const { provider, calls } = providerWith(() => json(eventsPage1.items[0]));
    const event = await provider.events.get(CAL, 'evt-1');
    expect(calls[0]!.url.pathname).toBe('/calendar/v3/calendars/ada%40example.com/events/evt-1');
    expect(event.id).toBe('evt-1');
    expect(event.calendarId).toBe(CAL);
    expect(event.title).toBe('Weekly design review');
  });

  it('creates an event with attendees, conference, attachments and EventOptions', async () => {
    const { provider, calls } = providerWith(() => json(eventCreated));
    const event = await provider.events.create(
      CAL,
      {
        title: 'Coffee',
        description: 'With Ada',
        location: 'Cafe',
        start: { dateTime: '2026-08-01T10:00:00Z', timeZone: 'UTC' },
        end: { dateTime: '2026-08-01T10:30:00Z', timeZone: 'UTC' },
        attendees: [
          { email: 'ada@example.com', displayName: 'Ada Lovelace' },
          { email: 'grace@example.com', optional: true },
        ],
        recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
        transparency: 'opaque',
        visibility: 'default',
        status: 'confirmed',
        conference: {},
        attachments: [
          {
            fileUrl: 'https://drive.google.com/file/d/456/view',
            title: 'Agenda',
            mimeType: 'text/plain',
          },
        ],
      },
      { sendUpdates: 'all' }
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url.pathname).toBe('/calendar/v3/calendars/ada%40example.com/events');
    expect(calls[0]!.url.searchParams.get('sendUpdates')).toBe('all');
    expect(calls[0]!.url.searchParams.get('conferenceDataVersion')).toBe('1');
    expect(calls[0]!.url.searchParams.get('supportsAttachments')).toBe('true');
    const body = calls[0]!.body as Record<string, any>;
    expect(body.summary).toBe('Coffee');
    expect(body.description).toBe('With Ada');
    expect(body.location).toBe('Cafe');
    expect(body.start).toEqual({ dateTime: '2026-08-01T10:00:00Z', timeZone: 'UTC' });
    expect(body.end).toEqual({ dateTime: '2026-08-01T10:30:00Z', timeZone: 'UTC' });
    expect(body.attendees).toEqual([
      { email: 'ada@example.com', displayName: 'Ada Lovelace' },
      { email: 'grace@example.com', optional: true },
    ]);
    expect(body.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO']);
    expect(body.conferenceData.createRequest.conferenceSolutionKey).toEqual({
      type: 'hangoutsMeet',
    });
    expect(body.conferenceData.createRequest.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.attachments).toEqual([
      {
        fileUrl: 'https://drive.google.com/file/d/456/view',
        title: 'Agenda',
        mimeType: 'text/plain',
      },
    ]);

    expect(event).toMatchObject({
      id: 'new-event-1',
      title: 'Coffee',
      organizer: { email: 'ada@example.com', self: true },
      htmlLink: 'https://www.google.com/calendar/event?eid=new-event-1',
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
    });
    expect(event.conference?.entryPoints[0]?.uri).toBe('https://meet.google.com/xyz-123');
    expect(event.attachments[0]?.title).toBe('Agenda');
  });

  it('maps all-day events to date-only payloads on create and validates start/end', async () => {
    const { provider, calls } = providerWith(() => json(eventsPage1.items[1]));
    await provider.events.create(CAL, {
      title: 'Company offsite',
      start: { date: '2026-08-08' },
      end: { date: '2026-08-10' },
    });
    const body = calls[0]!.body as Record<string, any>;
    expect(body.start).toEqual({ date: '2026-08-08' });
    expect(body.end).toEqual({ date: '2026-08-10' });
    expect(calls[0]!.url.searchParams.has('conferenceDataVersion')).toBe(false);
    expect(calls[0]!.url.searchParams.has('supportsAttachments')).toBe(false);
    expect(calls[0]!.url.searchParams.has('sendUpdates')).toBe(false);

    await expect(provider.events.create(CAL, { title: 'Broken' } as never)).rejects.toBeInstanceOf(
      ValidationError
    );
    await expect(provider.calendars.list({ limit: -1 })).rejects.toBeInstanceOf(ValidationError);
  });

  it('updates only supplied fields and forwards update options', async () => {
    const { provider, calls } = providerWith(() => json(eventUpdated));
    const event = await provider.events.update(CAL, 'new-event-1', { title: 'Tea' });
    expect(calls[0]!.method).toBe('PATCH');
    expect(calls[0]!.url.pathname).toBe(
      '/calendar/v3/calendars/ada%40example.com/events/new-event-1'
    );
    expect(calls[0]!.body).toEqual({ summary: 'Tea' });
    expect(calls[0]!.url.searchParams.size).toBe(0);
    expect(event.title).toBe('Tea');

    await provider.events.update(
      CAL,
      'new-event-1',
      {
        start: { date: '2026-08-08' },
        end: { date: '2026-08-09' },
        attendees: [],
        recurrence: null,
        transparency: 'transparent',
        visibility: 'private',
        location: '',
        description: 'Updated',
      },
      { sendUpdates: 'none' }
    );
    const body = calls[1]!.body as Record<string, any>;
    expect(calls[1]!.url.searchParams.get('sendUpdates')).toBe('none');
    expect(body).toEqual({
      summary: undefined,
      start: { date: '2026-08-08' },
      end: { date: '2026-08-09' },
      attendees: [],
      recurrence: [],
      transparency: 'transparent',
      visibility: 'private',
      location: '',
      description: 'Updated',
    });
    expect('summary' in body).toBe(false);
  });

  it('deletes events idempotently and treats 404/410 as success', async () => {
    const { provider, calls } = providerWith((call) => {
      if (call.url.pathname.endsWith('/evt-gone')) return json(error404, 404);
      if (call.url.pathname.endsWith('/evt-deleted')) return json(error410, 410);
      if (call.url.pathname.endsWith('/evt-forbidden')) return json(error403, 403);
      return new Response(null, { status: 204 });
    });
    await provider.events.delete(CAL, 'evt-1', { sendUpdates: 'externalOnly' });
    expect(calls[0]!.method).toBe('DELETE');
    expect(calls[0]!.url.searchParams.get('sendUpdates')).toBe('externalOnly');
    await expect(provider.events.delete(CAL, 'evt-gone')).resolves.toBeUndefined();
    await expect(provider.events.delete(CAL, 'evt-deleted')).resolves.toBeUndefined();
    await expect(provider.events.delete(CAL, 'evt-forbidden')).rejects.toBeInstanceOf(
      PermissionDeniedError
    );
  });

  it('rejects malformed event responses and missing dates', async () => {
    const { provider } = providerWith((call) => {
      if (call.url.pathname.endsWith('/events')) return json({ kind: 'calendar#events' });
      return json({ id: 'broken', status: 'confirmed' });
    });
    await expect(provider.events.list(CAL)).rejects.toMatchObject({
      name: 'ProviderError',
      retryable: false,
    });
    await expect(provider.events.get(CAL, 'broken')).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('Google freeBusy', () => {
  it('posts the query and maps busy blocks and per-calendar errors', async () => {
    const { provider, calls } = providerWith(() => json(freeBusyBody));
    const result = await provider.freeBusy!({
      timeMin: new Date('2026-08-01T00:00:00Z'),
      timeMax: new Date('2026-08-02T00:00:00Z'),
      calendars: [CAL, 'team@group.calendar.google.com'],
      timeZone: 'UTC',
    });
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url.pathname).toBe('/calendar/v3/freeBusy');
    expect(calls[0]!.body).toEqual({
      timeMin: '2026-08-01T00:00:00.000Z',
      timeMax: '2026-08-02T00:00:00.000Z',
      timeZone: 'UTC',
      items: [{ id: CAL }, { id: 'team@group.calendar.google.com' }],
    });
    expect(result.timeZone).toBe('UTC');
    expect(result.calendars[CAL]).toHaveLength(2);
    expect(result.calendars[CAL]![0]).toMatchObject({
      start: new Date('2026-08-01T10:00:00Z'),
      end: new Date('2026-08-01T11:00:00Z'),
      status: 'busy',
    });
    expect(result.errors).toEqual({
      'team@group.calendar.google.com': [{ reason: 'notFound', message: 'Not found' }],
    });
    expect(result.raw).toEqual(freeBusyBody);
  });

  it('validates calendars and dates', async () => {
    const { provider, calls } = providerWith(() => json(freeBusyBody));
    await expect(
      provider.freeBusy!({ timeMin: new Date(), timeMax: new Date(), calendars: [] })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      provider.freeBusy!({ timeMin: 'bad', timeMax: new Date(), calendars: [CAL] })
    ).rejects.toBeInstanceOf(ValidationError);
    expect(calls).toHaveLength(0);
  });
});

describe('Google error mapping and retry policy', () => {
  const cases: Array<{
    name: string;
    body: unknown;
    status: number;
    headers?: Record<string, string>;
    check: (error: any) => void;
  }> = [
    {
      name: '401',
      body: error401,
      status: 401,
      check: (e) => {
        expect(e).toBeInstanceOf(AuthenticationError);
        expect(e.code).toBe('AUTH_REQUIRED');
      },
    },
    {
      name: '403',
      body: error403,
      status: 403,
      check: (e) => expect(e).toBeInstanceOf(PermissionDeniedError),
    },
    {
      name: '403 rate limit',
      body: error403Rate,
      status: 403,
      check: (e) => {
        expect(e).toBeInstanceOf(RateLimitError);
        expect(e.retryable).toBe(true);
      },
    },
    {
      name: '404',
      body: error404,
      status: 404,
      check: (e) => expect(e).toBeInstanceOf(NotFoundError),
    },
    {
      name: '409',
      body: error409,
      status: 409,
      check: (e) => expect(e).toBeInstanceOf(ConflictError),
    },
    {
      name: '410',
      body: error410,
      status: 410,
      check: (e) => {
        expect(e).toBeInstanceOf(NotFoundError);
        expect(e.status).toBe(410);
      },
    },
    {
      name: '429',
      body: error429,
      status: 429,
      headers: { 'retry-after': '2' },
      check: (e) => {
        expect(e).toBeInstanceOf(RateLimitError);
        expect(e.status).toBe(429);
        expect(e.retryable).toBe(true);
        expect(e.retryAfterMs).toBe(2000);
        expect(e.raw).toEqual(error429);
      },
    },
    {
      name: '500',
      body: error500,
      status: 500,
      check: (e) => {
        expect(e).toBeInstanceOf(ProviderError);
        expect(e.status).toBe(500);
        expect(e.retryable).toBe(true);
      },
    },
  ];

  for (const testCase of cases) {
    it(`maps ${testCase.name}`, async () => {
      const { provider, calls } = providerWith(
        () => json(testCase.body, testCase.status, testCase.headers),
        { retry: { maxRetries: 0 } }
      );
      const error = await provider.events.get(CAL, 'evt-1').catch((err: unknown) => err);
      expect(error).toBeInstanceOf(Error);
      testCase.check(error);
      expect((error as { provider: string }).provider).toBe('google');
      expect(calls).toHaveLength(1);
    });
  }

  it('retries idempotent GET on 5xx but never retries event creation on ambiguous 5xx', async () => {
    let getAttempts = 0;
    const { provider: reader, calls: getCalls } = providerWith(
      () => {
        getAttempts += 1;
        if (getAttempts === 1) return json(error503, 503);
        return json(eventsPage1.items[0]);
      },
      { retry: { maxRetries: 2 } }
    );
    await expect(reader.events.get(CAL, 'evt-1')).resolves.toMatchObject({ id: 'evt-1' });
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

  it('retries event creation on pre-send 503/429', async () => {
    let attempt = 0;
    const { provider, calls } = providerWith(
      () => {
        attempt += 1;
        if (attempt === 1) return json(error429, 429, { 'retry-after': '0' });
        return json(eventCreated);
      },
      { retry: { maxRetries: 1 } }
    );
    await provider.events.create(CAL, {
      title: 'Coffee',
      start: { dateTime: '2026-08-01T10:00:00Z' },
      end: { dateTime: '2026-08-01T10:30:00Z' },
    });
    expect(calls).toHaveLength(2);
  });

  it('aborts requests with AbortError', async () => {
    const { provider, calls } = providerWith(() => json(eventsPage1));
    const controller = new AbortController();
    controller.abort();
    await expect(provider.events.list(CAL, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
      code: 'ABORTED',
      provider: 'google',
    });
    expect(calls).toHaveLength(0);

    const live = new AbortController();
    const { provider: hanging } = providerWith(
      (_call) =>
        new Promise<Response>((_resolve, reject) => {
          live.signal.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError'))
          );
          queueMicrotask(() => live.abort());
        })
    );
    await expect(hanging.events.get(CAL, 'evt-1', { signal: live.signal })).rejects.toBeInstanceOf(
      AbortError
    );
  });

  it('never uses unsupported errors for supported Google features', () => {
    const { provider } = providerWith(() => json({}));
    expect(provider.capabilities.events.conference).toBe(true);
    expect(provider.capabilities.events.attachments).toBe(true);
    expect(UnsupportedError).toBeDefined();
  });
});
