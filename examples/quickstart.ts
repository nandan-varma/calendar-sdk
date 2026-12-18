// Runnable end-to-end walkthrough - no credentials or network access required.
// Run with: pnpm --filter @nandan-varma/calendar-sdk-examples quickstart
//
// Swap createMockProvider() for createGoogleProvider({ getAccessToken }) and the same calls
// work against Google Calendar. See google-token-provider.ts.

import { createMockProvider } from '@calendar-sdk/mock';

const provider = createMockProvider();

const calendars = await provider.calendars.list();
const primary = calendars.items[0];
if (!primary) throw new Error('mock provider returned no calendars');
console.log(`Calendar: ${primary.name} (${primary.id})`);

const created = await provider.events.create(primary.id, {
  title: 'Coffee',
  description: 'With Ada',
  start: { dateTime: '2026-08-01T10:00:00Z', timeZone: 'UTC' },
  end: { dateTime: '2026-08-01T10:30:00Z', timeZone: 'UTC' },
  attendees: [{ email: 'ada@example.com', displayName: 'Ada Lovelace' }],
});
console.log(`Created event: ${created.title} (${created.id})`);

for await (const event of provider.events.iterate(primary.id, {
  timeMin: new Date('2026-08-01T00:00:00Z'),
  timeMax: new Date('2026-08-02T00:00:00Z'),
  orderBy: 'startTime',
  maxItems: 10,
})) {
  console.log(`  ${event.start.dateTime ?? event.start.date} - ${event.title}`);
}

const updated = await provider.events.update(primary.id, created.id, { title: 'Tea' });
console.log(`Updated event: ${updated.title}`);

const busy = await provider.freeBusy({
  timeMin: new Date('2026-08-01T00:00:00Z'),
  timeMax: new Date('2026-08-02T00:00:00Z'),
  calendars: [primary.id],
});
console.log(`Busy blocks: ${busy.calendars[primary.id]?.length ?? 0}`);

await provider.events.delete(primary.id, created.id);
console.log('Deleted event');
