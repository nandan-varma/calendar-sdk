import { describe, expect, it, vi } from 'vitest';
import { defineProvider, isAllDay, toDate } from '@calendar-sdk/core';
import type { Calendar, CalendarProvider, Event, Page } from '@calendar-sdk/core';

describe('date helpers', () => {
  it('identifies all-day values and converts them to UTC midnight', () => {
    const allDay = { date: '2026-08-08' };
    expect(isAllDay(allDay)).toBe(true);
    expect(isAllDay({ dateTime: '2026-08-08T10:00:00Z' })).toBe(false);
    expect(toDate(allDay).toISOString()).toBe('2026-08-08T00:00:00.000Z');
    expect(toDate({ dateTime: '2026-08-08T10:00:00+02:00' }).toISOString()).toBe(
      '2026-08-08T08:00:00.000Z'
    );
  });
});

describe('defineProvider', () => {
  const calendar: Calendar = {
    id: 'primary',
    name: 'Primary',
    primary: true,
    accessRole: 'owner',
    hidden: false,
    readOnly: false,
    raw: {},
  };
  const event: Event = {
    id: 'e1',
    calendarId: 'primary',
    title: 'Coffee',
    start: { dateTime: '2026-08-01T10:00:00Z', timeZone: 'UTC' },
    end: { dateTime: '2026-08-01T10:30:00Z', timeZone: 'UTC' },
    allDay: false,
    status: 'confirmed',
    transparency: 'opaque',
    visibility: 'default',
    attendees: [],
    recurrenceMaster: true,
    attachments: [],
    raw: {},
  };

  it('derives iterate() from list() and forwards pageToken and query options', async () => {
    const listCalendars = vi.fn(
      async (query?: { pageToken?: string }): Promise<Page<Calendar>> =>
        query?.pageToken ? { items: [] } : { items: [calendar], nextPageToken: 'next' }
    );
    const listEvents = vi.fn(
      async (_calendarId: string, query?: { pageToken?: string }): Promise<Page<Event>> =>
        query?.pageToken ? { items: [event] } : { items: [event], nextPageToken: 'next' }
    );
    const definition = {
      id: 'custom' as const,
      capabilities: {
        events: {
          create: false,
          update: false,
          delete: false,
          conference: false,
          attachments: false,
        },
        freeBusy: false,
      },
      calendars: { list: listCalendars },
      events: {
        list: listEvents,
        get: async () => event,
        create: async () => event,
        update: async () => event,
        delete: async () => {},
      },
    };
    const provider: CalendarProvider = defineProvider(definition);
    expect(provider.id).toBe('custom');

    const calendars: Calendar[] = [];
    for await (const item of provider.calendars.iterate({ limit: 5 })) calendars.push(item);
    expect(calendars).toEqual([calendar]);
    expect(listCalendars).toHaveBeenNthCalledWith(1, { limit: 5, pageToken: undefined });
    expect(listCalendars).toHaveBeenNthCalledWith(2, { limit: 5, pageToken: 'next' });

    const events: Event[] = [];
    for await (const item of provider.events.iterate('primary', { limit: 10 })) events.push(item);
    expect(events).toHaveLength(2);
    expect(listEvents).toHaveBeenNthCalledWith(1, 'primary', { limit: 10, pageToken: undefined });
    expect(listEvents).toHaveBeenNthCalledWith(2, 'primary', { limit: 10, pageToken: 'next' });

    const controller = new AbortController();
    controller.abort();
    await expect(
      provider.calendars.iterate({ signal: controller.signal }).next()
    ).rejects.toMatchObject({
      code: 'ABORTED',
    });
  });

  it('keeps a custom iterate implementation', async () => {
    const customIterate = async function* (): AsyncGenerator<Event, void, unknown> {
      yield event;
    };
    const provider = defineProvider({
      id: 'custom',
      capabilities: {
        events: {
          create: false,
          update: false,
          delete: false,
          conference: false,
          attachments: false,
        },
        freeBusy: false,
      },
      calendars: { list: async () => ({ items: [] }) },
      events: {
        list: async () => ({ items: [] }),
        iterate: customIterate,
        get: async () => event,
        create: async () => event,
        update: async () => event,
        delete: async () => {},
      },
    });
    const items: Event[] = [];
    for await (const item of provider.events.iterate('primary')) items.push(item);
    expect(items).toEqual([event]);
  });
});
