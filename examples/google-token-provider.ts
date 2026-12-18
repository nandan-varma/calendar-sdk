// Better-Auth-style token provider wrapper, runnable without credentials by injecting a fake
// fetch. In a Worker or route handler, replace createProviderForUser's stub with your auth API:
//
//   const { accessToken } = await getAuth().api.getAccessToken({
//     body: { accountId: googleAccount.id, userId },
//   });
//
// Run with: pnpm --filter @nandan-varma/calendar-sdk-examples google-token-provider

import type { FetchLike } from '@calendar-sdk/core';
import { createGoogleProvider } from '@calendar-sdk/google';

function createProviderForUser(userId: string, fetch?: FetchLike) {
  return createGoogleProvider({
    getAccessToken: async () => {
      // Stub for Better Auth's getAccessToken endpoint; replace with your auth layer.
      if (userId !== 'user_123') throw new Error('Google account not connected');
      return 'ya29.example-access-token';
    },
    fetch,
  });
}

// A tiny fake Google endpoint so this example runs offline.
const fakeGoogleFetch: FetchLike = async (input, init) => {
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  );
  const authorized =
    new Headers(init?.headers).get('authorization') === 'Bearer ya29.example-access-token';
  if (!authorized) {
    return new Response(JSON.stringify({ error: { message: 'Unauthorized' } }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (url.pathname.endsWith('/users/me/calendarList')) {
    return Response.json({
      items: [
        {
          id: 'user_123@example.com',
          summary: 'Ada Lovelace',
          primary: true,
          accessRole: 'owner',
          timeZone: 'UTC',
          backgroundColor: '#9fe1e7',
        },
      ],
    });
  }
  return Response.json({
    items: [
      {
        id: 'evt-1',
        summary: 'Design review',
        status: 'confirmed',
        start: { dateTime: '2026-08-01T10:00:00Z', timeZone: 'UTC' },
        end: { dateTime: '2026-08-01T11:00:00Z', timeZone: 'UTC' },
        organizer: { email: 'user_123@example.com', self: true },
        htmlLink: 'https://www.google.com/calendar/event?eid=evt-1',
      },
    ],
  });
};

const google = createProviderForUser('user_123', fakeGoogleFetch);

const calendars = await google.calendars.list({ showHidden: false, showDeleted: false });
const calendar = calendars.items[0];
if (!calendar) throw new Error('No calendars returned');
console.log(`Connected as ${calendar.name}`);

for await (const event of google.events.iterate(calendar.id, {
  timeMin: new Date('2026-08-01T00:00:00Z'),
  timeMax: new Date('2026-08-08T00:00:00Z'),
  singleEvents: true,
  orderBy: 'startTime',
  limit: 250,
})) {
  console.log(`${event.title} - ${event.htmlLink}`);
}

try {
  await createProviderForUser('someone_else').calendars.list();
} catch (error) {
  console.log(`Other user has no connected account: ${(error as Error).message}`);
}
