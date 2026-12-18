import { describe, expect, it } from 'vitest';
import { AbortError, NotFoundError, ValidationError } from '@calendar-sdk/core';
import { createMockProvider } from '@calendar-sdk/mock';

describe('createMockProvider', () => {
  it('seeds a primary calendar by default and exposes full capabilities', async () => {
    const provider = createMockProvider();
    expect(provider.id).toBe('mock');
    expect(provider.capabilities).toEqual({
      events: { create: true, update: true, delete: true, conference: true, attachments: true },
      freeBusy: true,
    });
    const page = await provider.calendars.list();
    expect(page.items).toEqual([
      expect.objectContaining({
        id: 'primary',
        name: 'Primary',
        primary: true,
        accessRole: 'owner',
        hidden: false,
        readOnly: false,
        timeZone: 'UTC',
      }),
    ]);
    expect(page.items[0]!.raw).toEqual({ mock: true, seed: true });
  });

  it('supports seeded calendars and hidden filtering with pagination', async () => {
    const provider = createMockProvider({
      calendars: [
        { id: 'work', name: 'Work', primary: true },
        { id: 'hidden', name: 'Hidden', hidden: true },
        { id: 'read', name: 'Read only', accessRole: 'reader' },
      ],
      events: [
        {
          id: 'seeded',
          calendarId: 'work',
          title: 'Seeded event',
          start: { dateTime: '2026-08-01T10:00:00Z' },
          end: { dateTime: '2026-08-01T11:00:00Z' },
        },
      ],
    });
    const visible = await provider.calendars.list();
    expect(visible.items.map((calendar) => calendar.id)).toEqual(['work', 'read']);
    expect(visible.items[1]).toMatchObject({ readOnly: true, accessRole: 'reader' });

    const all = await provider.calendars.list({ showHidden: true });
    expect(all.items.map((calendar) => calendar.id)).toEqual(['work', 'hidden', 'read']);

    const first = await provider.calendars.list({ limit: 2, showHidden: true });
    expect(first.items.map((calendar) => calendar.id)).toEqual(['work', 'hidden']);
    expect(first.nextPageToken).toBe('2');
    const second = await provider.calendars.list({
      pageToken: '2',
      limit: 2,
      showHidden: true,
    });
    expect(second.items.map((calendar) => calendar.id)).toEqual(['read']);
    expect(second.nextPageToken).toBeUndefined();

    const events = await provider.events.list('work');
    expect(events.items.map((event) => event.id)).toEqual(['seeded']);
    expect(events.items[0]).toMatchObject({
      title: 'Seeded event',
      calendarId: 'work',
      organizer: { email: 'mock@example.com', self: true },
      recurrenceMaster: true,
    });
  });

  it('supports event CRUD without any prior list call', async () => {
    const provider = createMockProvider();
    const created = await provider.events.create('primary', {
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
      conference: {},
      attachments: [
        { fileUrl: 'https://example.com/agenda.pdf', title: 'Agenda', mimeType: 'application/pdf' },
      ],
    });
    expect(created).toMatchObject({
      calendarId: 'primary',
      title: 'Coffee',
      allDay: false,
      status: 'confirmed',
      transparency: 'opaque',
      visibility: 'default',
      recurrenceMaster: true,
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
      organizer: { email: 'mock@example.com', self: true },
    });
    expect(created.attendees).toEqual([
      { email: 'ada@example.com', displayName: 'Ada Lovelace', responseStatus: 'needsAction' },
      { email: 'grace@example.com', responseStatus: 'needsAction', optional: true },
    ]);
    expect(created.conference?.entryPoints[0]?.uri).toContain('https://meet.example.com/');
    expect(created.attachments[0]).toMatchObject({
      title: 'Agenda',
      mimeType: 'application/pdf',
      fileUrl: 'https://example.com/agenda.pdf',
    });

    // Returned objects are copies: mutating them must not corrupt provider state.
    created.title = 'Mutated';
    created.attendees[0]!.email = 'mutated@example.com';
    const fetched = await provider.events.get('primary', created.id);
    expect(fetched.title).toBe('Coffee');
    expect(fetched.attendees[0]!.email).toBe('ada@example.com');

    const updated = await provider.events.update('primary', created.id, {
      title: 'Tea',
      description: undefined,
      location: 'Kitchen',
      attendees: [{ email: 'ada@example.com' }],
      recurrence: null,
      visibility: 'private',
    });
    expect(updated).toMatchObject({
      title: 'Tea',
      location: 'Kitchen',
      status: 'confirmed',
      visibility: 'private',
    });
    expect(updated.recurrence).toBeUndefined();
    expect(updated.attendees).toHaveLength(1);

    await provider.events.delete('primary', created.id);
    await expect(provider.events.get('primary', created.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(provider.events.delete('primary', 'does-not-exist')).resolves.toBeUndefined();
    await expect(provider.events.delete('primary', created.id)).resolves.toBeUndefined();
  });

  it('filters events by range, query, cancelled state and ordering', async () => {
    const provider = createMockProvider({
      events: [
        {
          id: 'late',
          title: 'Late meeting',
          start: { dateTime: '2026-08-03T10:00:00Z' },
          end: { dateTime: '2026-08-03T11:00:00Z' },
        },
        {
          id: 'early',
          title: 'Early coffee',
          description: 'Espresso',
          start: { dateTime: '2026-08-01T08:00:00Z' },
          end: { dateTime: '2026-08-01T08:30:00Z' },
        },
        {
          id: 'cancelled',
          title: 'Cancelled meeting',
          status: 'cancelled',
          start: { dateTime: '2026-08-01T12:00:00Z' },
          end: { dateTime: '2026-08-01T13:00:00Z' },
        },
        {
          id: 'allday',
          title: 'Offsite',
          start: { date: '2026-08-02' },
          end: { date: '2026-08-03' },
        },
      ],
    });
    const range = await provider.events.list('primary', {
      timeMin: new Date('2026-08-01T00:00:00Z'),
      timeMax: new Date('2026-08-02T00:00:00Z'),
      orderBy: 'startTime',
    });
    expect(range.items.map((event) => event.id)).toEqual(['early']);

    const withDeleted = await provider.events.list('primary', {
      showDeleted: true,
      orderBy: 'startTime',
    });
    expect(withDeleted.items.map((event) => event.id)).toEqual([
      'early',
      'cancelled',
      'allday',
      'late',
    ]);
    expect(withDeleted.items[2]).toMatchObject({ allDay: true, start: { date: '2026-08-02' } });

    const search = await provider.events.list('primary', { q: 'ESPRESSO' });
    expect(search.items.map((event) => event.id)).toEqual(['early']);

    const updatedOrder = await provider.events.list('primary', { orderBy: 'updated' });
    expect(updatedOrder.items).toHaveLength(3);

    const paged = await provider.events.list('primary', { limit: 1, showDeleted: true });
    expect(paged.items).toHaveLength(1);
    expect(paged.nextPageToken).toBe('1');
    const next = await provider.events.list('primary', {
      limit: 1,
      showDeleted: true,
      pageToken: paged.nextPageToken,
    });
    expect(next.items[0]!.id).not.toBe(paged.items[0]!.id);

    const iterated = [];
    for await (const event of provider.events.iterate('primary', { limit: 2 }))
      iterated.push(event.id);
    expect(iterated).toHaveLength(3);
  });

  it('computes free/busy from opaque, non-cancelled events clipped to the window', async () => {
    const provider = createMockProvider({
      events: [
        {
          id: 'busy',
          title: 'Meeting',
          start: { dateTime: '2026-08-01T09:00:00Z' },
          end: { dateTime: '2026-08-01T11:00:00Z' },
        },
        {
          id: 'free',
          title: 'Focus block',
          transparency: 'transparent',
          start: { dateTime: '2026-08-01T11:00:00Z' },
          end: { dateTime: '2026-08-01T12:00:00Z' },
        },
        {
          id: 'cancelled',
          title: 'Cancelled',
          status: 'cancelled',
          start: { dateTime: '2026-08-01T12:00:00Z' },
          end: { dateTime: '2026-08-01T13:00:00Z' },
        },
      ],
    });
    const result = await provider.freeBusy!({
      timeMin: new Date('2026-08-01T10:00:00Z'),
      timeMax: new Date('2026-08-01T10:30:00Z'),
      calendars: ['primary'],
      timeZone: 'UTC',
    });
    expect(result.calendars.primary).toEqual([
      {
        start: new Date('2026-08-01T10:00:00Z'),
        end: new Date('2026-08-01T10:30:00Z'),
        status: 'busy',
        raw: { eventId: 'busy' },
      },
    ]);
    expect(result.timeZone).toBe('UTC');
    expect(result.raw).toEqual({ mock: true });
  });

  it('returns typed errors and honours AbortSignal and validation', async () => {
    const provider = createMockProvider();
    await expect(provider.events.list('nope')).rejects.toBeInstanceOf(NotFoundError);
    await expect(provider.events.get('primary', 'nope')).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      provider.events.get('primary', 'x', { signal: AbortSignal.abort() })
    ).rejects.toBeInstanceOf(AbortError);
    await expect(
      provider.events.create('primary', { title: 'bad' } as never)
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      provider.events.create('nope', {
        title: 'x',
        start: { dateTime: '2026-08-01T10:00:00Z' },
        end: { dateTime: '2026-08-01T11:00:00Z' },
      })
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(provider.calendars.list({ pageToken: 'abc' })).rejects.toBeInstanceOf(
      ValidationError
    );
    await expect(provider.calendars.list({ limit: -1 })).rejects.toBeInstanceOf(ValidationError);
    await expect(
      provider.freeBusy!({
        timeMin: new Date('2026-08-02T00:00:00Z'),
        timeMax: new Date('2026-08-01T00:00:00Z'),
        calendars: ['primary'],
      })
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(provider.events.list('primary', { timeMin: 'bad' })).rejects.toBeInstanceOf(
      ValidationError
    );
    // AbortError from AbortSignal.abort()
    const error = await provider.calendars
      .list({ signal: AbortSignal.abort() })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'ABORTED', provider: 'mock' });
  });

  it('handles events whose calendarId does not match on get/update', async () => {
    const provider = createMockProvider({
      calendars: [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
      ],
      events: [
        {
          id: 'evt',
          calendarId: 'a',
          title: 'A event',
          start: { dateTime: '2026-08-01T10:00:00Z' },
          end: { dateTime: '2026-08-01T11:00:00Z' },
        },
      ],
    });
    await expect(provider.events.get('b', 'evt')).rejects.toBeInstanceOf(NotFoundError);
    await expect(provider.events.update('b', 'evt', { title: 'x' })).rejects.toBeInstanceOf(
      NotFoundError
    );
    await expect(provider.events.delete('b', 'evt')).resolves.toBeUndefined();
  });
});
