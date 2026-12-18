# Examples

Copy-pasteable, runnable programs. Install workspace dependencies at the repo root (`pnpm install`) and build the packages (`pnpm build`) first.

| Script | What it shows | Needs credentials? |
|---|---|---|
| `pnpm --filter @nandan-varma/calendar-sdk-examples quickstart` | List calendars, create events, iterate, update, free/busy, delete using the in-memory mock provider | No |
| `pnpm --filter @nandan-varma/calendar-sdk-examples google-token-provider` | Better-Auth-style `getAccessToken` callback with `createGoogleProvider`, offline via an injected fake fetch | No |
| `pnpm --filter @nandan-varma/calendar-sdk-examples google-oauth` | Real Google OAuth connect flow with the optional `@calendar-sdk/auth` helpers | Yes - `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (see root `.env.example`) |
