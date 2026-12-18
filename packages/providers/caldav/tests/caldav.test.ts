import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AuthenticationError,
  NotFoundError,
  PermissionDeniedError,
  ProviderError,
  RateLimitError,
  UnsupportedError,
  ValidationError,
} from '@calendar-sdk/core';
import type { FetchLike } from '@calendar-sdk/core';
import { createCalDavProvider } from '@calendar-sdk/caldav';

const readFixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const PROPFIND = readFixture('calendars-propfind.xml');
const REPORT = readFixture('events-report.xml');
const EVENT_1 = readFixture('event-1.ics');
const FREEBUSY = readFixture('freebusy.xml');

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function fakeFetch(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn: FetchLike = async (input, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const call: Call = {
      url: typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers,
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    return handler(call);
  };
  return { fetch: fn, calls };
}

function xml(text: string, status = 207): Response {
  return new Response(text, { status, headers: { 'content-type': 'application/xml' } });
}

function providerWith(
  handler: (call: Call) => Response | Promise<Response>,
  retry?: { maxRetries?: number; initialDelayMs?: number; maxDelayMs?: number }
) {
  const { fetch, calls } = fakeFetch(handler);
  const provider = createCalDavProvider({
    calendarHomeUrl: 'https://caldav.example.com/calendars/ada/',
    username: 'ada@example.com',
    password: 'app-password',
    fetch,
    retry: { initialDelayMs: 0, maxDelayMs: 0, ...retry },
  });
  return { provider, calls };
}

const CAL = 'https://caldav.example.com/calendars/ada/main/';

describe('createCalDavProvider configuration', () => {
  it('validates configuration and exposes capabilities', () => {
    expect(() => createCalDavProvider({} as never)).toThrow(ValidationError);
    expect(() =>
      createCalDavProvider({ calendarHomeUrl: '/relative', username: 'a', password: 'b' })
    ).toThrow(ValidationError);
    const { provider } = providerWith(() => xml(PROPFIND));
    expect(provider.id).toBe('caldav');
    expect(provider.capabilities).toEqual({
      events: { create: true, update: true, delete: true, conference: false, attachments: false },
      freeBusy: true,
    });
  });

  it('sends Basic auth built with Web APIs', async () => {
    const { provider, calls } = providerWith(() => xml(PROPFIND));
    await provider.calendars.list();
    expect(calls[0]!.headers.authorization).toBe(`Basic ${btoa('ada@example.com:app-password')}`);
  });
});

describe('CalDAV calendars', () => {
  it('discovers calendars with PROPFIND and maps their properties', async () => {
    const { provider, calls } = providerWith(() => xml(PROPFIND));
    const page = await provider.calendars.list();
    expect(calls[0]!.method).toBe('PROPFIND');
    expect(calls[0]!.url).toBe('https://caldav.example.com/calendars/ada/');
    expect(calls[0]!.headers.depth).toBe('1');
    expect(calls[0]!.headers['content-type']).toContain('application/xml');
    expect(calls[0]!.body).toContain('calendar-description');
    expect(calls[0]!.body).toContain('displayname');

    expect(page.items.map((calendar) => calendar.id)).toEqual([
      'https://caldav.example.com/calendars/ada/main/',
      'https://caldav.example.com/calendars/ada/work/',
    ]);
    expect(page.items[0]).toEqual({
      id: 'https://caldav.example.com/calendars/ada/main/',
      name: "Ada's main calendar",
      description: 'Primary calendar & reminders',
      timeZone: 'Europe/Paris',
      color: '#FF0000',
      primary: false,
      accessRole: 'owner',
      hidden: false,
      readOnly: false,
      raw: {
        href: 'https://caldav.example.com/calendars/ada/main/',
        displayName: "Ada's main calendar",
        description: 'Primary calendar & reminders',
        timeZone: expect.stringContaining('TZID:Europe/Paris'),
        color: '#FF0000FF',
        etag: undefined,
      },
    });
    expect(page.items[1]).toMatchObject({ name: 'Work', primary: false, accessRole: 'owner' });
    expect(page.items[1]!.timeZone).toBeUndefined();
    expect(page.items[1]!.color).toBeUndefined();
    expect(page.items[1]!.description).toBeUndefined();
    expect(page.nextPageToken).toBeUndefined();
  });

  it('iterates the single calendar page and rejects unsupported pagination', async () => {
    const { provider, calls } = providerWith(() => xml(PROPFIND));
    const ids = [];
    for await (const calendar of provider.calendars.iterate()) ids.push(calendar.id);
    expect(ids).toHaveLength(2);
    expect(calls).toHaveLength(1);
    await expect(provider.calendars.list({ limit: 1 })).rejects.toBeInstanceOf(UnsupportedError);
    await expect(provider.calendars.list({ pageToken: 'x' })).rejects.toBeInstanceOf(
      UnsupportedError
    );
  });
});

describe('CalDAV events', () => {
  it('lists events with a calendar-query REPORT and maps ICS fields', async () => {
    const { provider, calls } = providerWith(() => xml(REPORT));
    const page = await provider.events.list(CAL, {
      timeMin: new Date('2026-08-01T00:00:00Z'),
      timeMax: new Date('2026-09-01T00:00:00Z'),
    });
    expect(calls[0]!.method).toBe('REPORT');
    expect(calls[0]!.url).toBe(CAL);
    expect(calls[0]!.headers.depth).toBe('1');
    expect(calls[0]!.headers['content-type']).toContain('application/xml');
    expect(calls[0]!.body).toContain(
      '<C:time-range start="20260801T000000Z" end="20260901T000000Z"/>'
    );

    expect(page.items).toHaveLength(2);
    const [first, second] = page.items;
    expect(first).toMatchObject({
      id: 'evt-1',
      calendarId: CAL,
      iCalUid: 'evt-1@example.com',
      title: 'Design review and weekly planning with the whole team',
      description: 'Line one\nLine two, with commas; and semicolons',
      location: 'Room 4, London',
      allDay: false,
      start: { dateTime: '2026-08-01T08:00:00.000Z', timeZone: 'Europe/Paris' },
      end: { dateTime: '2026-08-01T09:00:00.000Z', timeZone: 'Europe/Paris' },
      status: 'confirmed',
      transparency: 'opaque',
      visibility: 'public',
      organizer: { email: 'ada@example.com', displayName: 'Ada Lovelace' },
      recurrenceMaster: true,
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO', 'EXDATE:20260808T100000'],
      etag: '"etag-1"',
    });
    expect(first!.attendees).toEqual([
      { email: 'grace@example.com', displayName: 'Grace Hopper', responseStatus: 'accepted' },
      {
        email: 'alan@example.com',
        displayName: 'Alan Turing',
        responseStatus: 'tentative',
        optional: true,
      },
    ]);
    expect(first!.createdAt?.toISOString()).toBe('2026-07-28T09:00:00.000Z');
    expect(first!.updatedAt?.toISOString()).toBe('2026-07-30T12:00:00.000Z');
    expect(first!.attachments).toEqual([]);
    expect((first!.raw as { ics: string }).ics).toContain('BEGIN:VEVENT');

    expect(second).toMatchObject({
      id: 'evt-2',
      title: 'Company offsite',
      allDay: true,
      start: { date: '2026-08-08' },
      end: { date: '2026-08-10' },
      status: 'cancelled',
      transparency: 'transparent',
      visibility: 'private',
      attendees: [],
      etag: '"etag-2"',
    });
  });

  it('rejects unsupported list options and malformed REPORT payloads', async () => {
    const { provider, calls } = providerWith(() => xml(REPORT));
    for (const query of [
      { limit: 10 },
      { pageToken: 'p2' },
      { q: 'review' },
      { orderBy: 'startTime' as const },
      { showDeleted: true },
      { singleEvents: true },
    ]) {
      await expect(provider.events.list(CAL, query)).rejects.toBeInstanceOf(UnsupportedError);
    }
    expect(calls).toHaveLength(0);

    const { provider: malformed } = providerWith(() => xml('not xml'));
    await expect(malformed.events.list(CAL)).resolves.toEqual({ items: [] });
  });

  it('gets a single event by resource id', async () => {
    const { provider, calls } = providerWith(
      () =>
        new Response(EVENT_1, {
          status: 200,
          headers: { 'content-type': 'text/calendar', etag: '"etag-get"' },
        })
    );
    const event = await provider.events.get(CAL, 'evt-1');
    expect(calls[0]!.method).toBe('GET');
    expect(calls[0]!.url).toBe(`${CAL}evt-1.ics`);
    expect(event.id).toBe('evt-1');
    expect(event.calendarId).toBe(CAL);
    expect(event.etag).toBe('"etag-get"');
    expect(event.title).toContain('Design review');
  });

  it('creates an event with PUT, escaping ICS text and formatting dates', async () => {
    const { provider, calls } = providerWith(
      () => new Response(null, { status: 201, headers: { etag: '"new-etag"' } })
    );
    const event = await provider.events.create(CAL, {
      title: 'Planning, review; and \nnotes',
      description: 'Line 1\nLine 2',
      location: 'Room 4, London',
      start: { dateTime: '2026-08-01T14:00:00Z', timeZone: 'America/New_York' },
      end: { dateTime: '2026-08-01T15:00:00Z', timeZone: 'America/New_York' },
      attendees: [{ email: 'grace@example.com', displayName: 'Grace, Hopper', optional: true }],
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
      status: 'tentative',
      transparency: 'transparent',
      visibility: 'private',
    });
    expect(calls[0]!.method).toBe('PUT');
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toMatch(/\/calendars\/ada\/main\/[0-9a-f-]{36}\.ics$/);
    expect(calls[0]!.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(calls[0]!.headers['if-none-match']).toBe('*');
    const body = calls[0]!.body!;
    expect(body).toContain('BEGIN:VCALENDAR');
    expect(body).toContain('SUMMARY:Planning\\, review\\; and \\nnotes');
    expect(body).toContain('DESCRIPTION:Line 1\\nLine 2');
    expect(body).toContain('LOCATION:Room 4\\, London');
    expect(body).toContain('DTSTART;TZID=America/New_York:20260801T100000');
    expect(body).toContain('DTEND;TZID=America/New_York:20260801T110000');
    expect(body).toContain(
      'ATTENDEE;CN="Grace, Hopper";ROLE=OPT-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:grace@example.com'
    );
    expect(body).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO');
    expect(body).toContain('STATUS:TENTATIVE');
    expect(body).toContain('TRANSP:TRANSPARENT');
    expect(body).toContain('CLASS:PRIVATE');
    expect(body).toMatch(/UID:([0-9a-f-]{36})@calendar-sdk/);
    expect(event).toMatchObject({
      calendarId: CAL,
      title: 'Planning, review; and \nnotes',
      description: 'Line 1\nLine 2',
      status: 'tentative',
      transparency: 'transparent',
      visibility: 'private',
      etag: '"new-etag"',
    });
    expect(event.attendees).toEqual([
      {
        email: 'grace@example.com',
        displayName: 'Grace, Hopper',
        responseStatus: 'needsAction',
        optional: true,
      },
    ]);
    expect(event.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO']);

    // All-day event uses VALUE=DATE.
    await provider.events.create(CAL, {
      title: 'Offsite',
      start: { date: '2026-08-08' },
      end: { date: '2026-08-10' },
    });
    expect(calls[1]!.body).toContain('DTSTART;VALUE=DATE:20260808');
    expect(calls[1]!.body).toContain('DTEND;VALUE=DATE:20260810');
    expect(calls[1]!.body).toContain('DTSTART;VALUE=DATE:20260808');
  });

  it('rejects unsupported features, bad dates and invalid recurrence on create', async () => {
    const { provider, calls } = providerWith(() => new Response(null, { status: 201 }));
    await expect(
      provider.events.create(CAL, {
        title: 'x',
        start: { dateTime: '2026-08-01T10:00:00Z' },
        end: { dateTime: '2026-08-01T11:00:00Z' },
        conference: {},
      })
    ).rejects.toBeInstanceOf(UnsupportedError);
    await expect(
      provider.events.create(CAL, {
        title: 'x',
        start: { dateTime: '2026-08-01T10:00:00Z' },
        end: { dateTime: '2026-08-01T11:00:00Z' },
        attachments: [{ fileUrl: 'https://example.com/a.pdf' }],
      })
    ).rejects.toBeInstanceOf(UnsupportedError);
    await expect(
      provider.events.create(CAL, {
        title: 'x',
        start: { dateTime: 'not-a-date' },
        end: { dateTime: '2026-08-01T11:00:00Z' },
      })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      provider.events.create(CAL, {
        title: 'x',
        start: { dateTime: '2026-08-01T10:00:00Z' },
        end: { dateTime: '2026-08-01T11:00:00Z' },
        recurrence: ['BOGUS:1'],
      })
    ).rejects.toBeInstanceOf(ValidationError);
    expect(calls).toHaveLength(0);
  });

  it('updates by fetching the existing ICS, merging the patch and PUTting it back', async () => {
    const { provider, calls } = providerWith((call) => {
      if (call.method === 'GET')
        return new Response(EVENT_1, { status: 200, headers: { etag: '"old-etag"' } });
      return new Response(null, { status: 204 });
    });
    const event = await provider.events.update(CAL, 'evt-1', {
      title: 'New title',
      location: 'Room 5',
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.method).toBe('GET');
    expect(calls[1]!.method).toBe('PUT');
    expect(calls[1]!.url).toBe(`${CAL}evt-1.ics`);
    const body = calls[1]!.body!;
    expect(body).toContain('SUMMARY:New title');
    expect(body).toContain('LOCATION:Room 5');
    expect(body).toContain('DESCRIPTION:Line one\\nLine two\\, with commas\\; and semicolons');
    expect(body).toContain('UID:evt-1@example.com');
    expect(body).toContain('ORGANIZER;CN=Ada Lovelace:mailto:ada@example.com');
    expect(body).toContain('DTSTART;TZID=Europe/Paris:20260801T100000');
    expect(event.title).toBe('New title');
    expect(event.etag).toBe('"old-etag"');

    await provider.events.update(CAL, 'evt-1', { recurrence: null });
    expect(calls[3]!.body).not.toContain('RRULE:');
  });

  it('surfaces 404 on get/update and deletes idempotently', async () => {
    const { provider, calls } = providerWith((call) => {
      if (call.url.endsWith('/missing.ics')) {
        return xml(
          '<?xml version="1.0"?><d:error xmlns:d="DAV:"><d:responsedescription>Not found</d:responsedescription></d:error>',
          404
        );
      }
      return new Response(null, { status: 204 });
    });
    await expect(provider.events.get(CAL, 'missing')).rejects.toBeInstanceOf(NotFoundError);
    await expect(provider.events.update(CAL, 'missing', { title: 'x' })).rejects.toBeInstanceOf(
      NotFoundError
    );
    await expect(provider.events.delete(CAL, 'evt-1')).resolves.toBeUndefined();
    await expect(provider.events.delete(CAL, 'missing')).resolves.toBeUndefined();
    expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(2);
    expect(calls.at(-1)!.url).toBe(`${CAL}missing.ics`);
  });

  it('maps 401/403/404/429/500 from the CalDAV server', async () => {
    const statuses = [
      { status: 401, text: 'Unauthorized', check: AuthenticationError },
      { status: 403, text: 'Forbidden', check: PermissionDeniedError },
      { status: 404, text: 'Not found', check: NotFoundError },
      { status: 429, text: 'Slow down', check: RateLimitError },
      { status: 500, text: 'Boom', check: ProviderError },
    ];
    for (const entry of statuses) {
      const { provider } = providerWith(
        () =>
          new Response(entry.text, {
            status: entry.status,
            headers: entry.status === 429 ? { 'retry-after': '2' } : {},
          }),
        { maxRetries: 0 }
      );
      const error = await provider.events.get(CAL, 'evt-1').catch((err: unknown) => err);
      expect(error).toBeInstanceOf(entry.check);
      expect((error as { provider: string }).provider).toBe('caldav');
      expect((error as { status: number }).status).toBe(entry.status);
      if (entry.status === 429) expect((error as RateLimitError).retryAfterMs).toBe(2000);
    }
  });
});

describe('CalDAV freeBusy', () => {
  it('runs a free-busy REPORT per calendar and parses FREEBUSY lines', async () => {
    const { provider, calls } = providerWith(() => new Response(FREEBUSY, { status: 200 }));
    const result = await provider.freeBusy!({
      timeMin: new Date('2026-08-01T00:00:00Z'),
      timeMax: new Date('2026-08-02T00:00:00Z'),
      calendars: [CAL],
    });
    expect(calls[0]!.method).toBe('REPORT');
    expect(calls[0]!.url).toBe(CAL);
    expect(calls[0]!.headers['content-type']).toContain('application/xml');
    expect(calls[0]!.body).toContain(
      '<C:time-range start="20260801T000000Z" end="20260802T000000Z"/>'
    );
    expect(result.calendars[CAL]).toHaveLength(3);
    expect(result.calendars[CAL]![0]).toMatchObject({
      start: new Date('2026-08-01T08:00:00Z'),
      end: new Date('2026-08-01T09:00:00Z'),
      status: 'busy',
    });
    expect(result.calendars[CAL]![2]).toMatchObject({ status: 'tentative' });
    expect(result.timeZone).toBe('UTC');

    await expect(
      provider.freeBusy!({ timeMin: new Date(), timeMax: new Date(), calendars: [] })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      provider.freeBusy!({ timeMin: 'bad', timeMax: new Date(), calendars: [CAL] })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('aborts and retries consistently through the shared transport', async () => {
    const { provider, calls } = providerWith(
      (call) => {
        if (call.method === 'GET' && calls.length === 1)
          return new Response('err', { status: 503 });
        return new Response(EVENT_1, { status: 200 });
      },
      { maxRetries: 1 }
    );
    const event = await provider.events.get(CAL, 'evt-1');
    expect(event.id).toBe('evt-1');
    expect(calls).toHaveLength(2);

    const controller = new AbortController();
    controller.abort();
    await expect(
      provider.events.get(CAL, 'evt-1', { signal: controller.signal })
    ).rejects.toMatchObject({
      name: 'AbortError',
      code: 'ABORTED',
    });
  });
});
