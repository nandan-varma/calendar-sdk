// Real Google OAuth connect flow using the optional @calendar-sdk/auth helpers and a
// user-supplied token callback. Set these first (see .env.example):
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI
// Run with: pnpm --filter @nandan-varma/calendar-sdk-examples google-oauth
// Then open http://localhost:3000/login in a browser.
//
// This example keeps tokens in memory and refreshes them by hand to show the split: the auth
// layer owns tokens, the SDK only asks for a valid access token per request.

import { createServer } from 'node:http';
import {
  createAuthorizationUrl,
  createState,
  exchangeCode,
  isTokenExpired,
  refreshAccessToken,
  verifyState,
} from '@calendar-sdk/auth';
import type { TokenSet } from '@calendar-sdk/auth';
import { createGoogleProvider } from '@calendar-sdk/google';

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
const redirectUri = process.env.GOOGLE_REDIRECT_URI ?? 'http://localhost:3000/auth/google/callback';

if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.log(
    'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (see .env.example) to run this example.'
  );
  process.exit(0);
}

const client = {
  provider: 'google' as const,
  clientId: GOOGLE_CLIENT_ID,
  clientSecret: GOOGLE_CLIENT_SECRET,
  redirectUri,
};

let tokens: TokenSet | undefined;
let pendingState: string | undefined;

const google = createGoogleProvider({
  getAccessToken: async () => {
    if (!tokens) throw new Error('Google account not connected');
    if (isTokenExpired(tokens, 60_000) && tokens.refreshToken) {
      tokens = await refreshAccessToken(client, tokens.refreshToken);
    }
    return tokens.accessToken;
  },
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost:3000');

  if (url.pathname === '/login') {
    pendingState = createState();
    const authorizationUrl = createAuthorizationUrl({
      provider: 'google',
      clientId: client.clientId,
      redirectUri: client.redirectUri,
      scopes: ['https://www.googleapis.com/auth/calendar'],
      state: pendingState,
      prompt: 'consent',
    });
    res.writeHead(302, { Location: authorizationUrl }).end();
    return;
  }

  if (url.pathname === '/auth/google/callback') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state') ?? '';
    if (!code || !pendingState || !verifyState(state, pendingState)) {
      res.writeHead(400).end('Missing code or invalid state');
      return;
    }
    pendingState = undefined;
    tokens = await exchangeCode(client, code);
    const calendars = await google.calendars.list({ showHidden: false });
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(`Connected. Found ${calendars.items.length} calendar(s).\n`);
    return;
  }

  res.writeHead(404).end('Not found. Start at /login.');
});

server.listen(3000, () => {
  console.log('Open http://localhost:3000/login to connect a Google account.');
});
