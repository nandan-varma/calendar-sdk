# CLAUDE.md

This file provides guidance when working in this repository.

## What this is

A pnpm workspace monorepo for the stateless `@calendar-sdk/*` calendar SDK (v0.1.0): canonical models, typed errors, pagination and transport in `core`, with provider packages for Google Calendar, Microsoft Graph, CalDAV (experimental) and an in-memory mock, plus optional OAuth helpers in `auth`. See `docs/plan.md` for the 0.1.0 design record and migration notes. `SPEC.md` (the 0.0.1 design) was removed; git history keeps it.

## Commands

```bash
pnpm install
pnpm test              # vitest at the root; aliases workspace packages to src (no build needed)
pnpm build             # tsup ESM + .d.ts for packages/**
pnpm typecheck         # tsc --noEmit for packages and examples (paths map to source)
pnpm lint              # Biome lint
pnpm format / pnpm format:check
pnpm check:packages    # publint --strict, attw --pack, browser bundle, dist scan, ESM import smoke
pnpm example:quickstart
pnpm docs:build        # Astro Starlight site in docs/
```

Run a single test file: `pnpm exec vitest run packages/providers/google/tests/google.test.ts` (add `-t "name"` to filter).

Requirements: Node ≥ 22 (CI matrix: 22 and 26) and pnpm 11.15.1 via `packageManager`. Biome is the linter/formatter; Markdown is not formatted.

## Architecture

- `packages/core/src/` — `model.ts` (models, inputs, queries, `isAllDay`/`toDate`), `provider.ts` (`CalendarProvider`, `CalendarProviderDefinition`, `defineProvider`, capabilities, free/busy), `errors.ts` (typed errors + `mapHttpError`), `pagination.ts` (`Page`, `paginate`), `transport.ts` (`createTransport`). `index.ts` re-exports everything; subpath entries are `errors.ts`, `pagination.ts`, `transport.ts`.
- `packages/providers/{google,microsoft,caldav,mock}/src/` — each exports a factory returning a `CalendarProvider` (via `defineProvider`) plus wire types. Google and Microsoft are first-class; CalDAV is experimental. `mock` is in-memory.
- `packages/auth/src/index.ts` — pure OAuth helpers (URL, code exchange, refresh, revoke, state, expiry); depends on core only for typed errors.
- `examples/` — runnable scripts (`quickstart` mock, `google-token-provider` Better-Auth-style with fake fetch, `google-oauth` real OAuth flow). Typechecked with node types.
- `docs/` — Starlight docs; guides + providers + reference. `examples/` and `docs/` are private workspace packages.
- Removed from 0.0.1 (in git history): `createCalendarSdk`, storage adapters (memory/Postgres/Redis), accounts/calendars/events/availability/subscriptions services, token manager, sync engine, webhooks, hooks, logger, `packages/tests`.

## Conventions and gotchas

- **Stateless only**: providers take `getAccessToken` (called once per HTTP request) and optional `fetch`; never add storage, token caches or client secrets to the SDK. Ids are explicit on every call.
- **Web standards only, zero runtime deps**: no `node:*`, no `Buffer`, no Node globals in `packages/*/src`. `tsconfig.base.json` sets `types: []` and `lib: ["ES2022","DOM","DOM.Iterable"]` to catch violations; tests/examples may use Node APIs (tests run in Node and are not part of package typecheck). `check:packages` bundles every export for browsers and scans `dist` for Node APIs.
- **ESM only**: relative imports use `.js` extensions; tsup builds ESM with `dts`, no minify, no CJS. Package exports are `types` first. `sideEffects: false`.
- **Errors**: throw typed classes from `@calendar-sdk/core`; use `mapHttpError` via the shared transport. 404/410 on delete resolves as success (idempotent delete). POST is non-idempotent by default in the transport; only GET/HEAD/PUT/PATCH/DELETE (and explicit `idempotent: true`) retry on ambiguous failures.
- **Models**: `title`/`name` are provider values or `''` — never invent display fallbacks. All-day `end` is exclusive; `EventDateTime` is `{ date }` or `{ dateTime, timeZone? }` (field name is `timeZone`, not `timezone`). Every model preserves `raw` and provider packages export their wire types.
- **Tests**: Vitest root config (`vitest.config.ts`) aliases all `@calendar-sdk/*` packages to source; keep tests under `packages/**/tests/**/*.test.ts`. Provider tests use recorded fixtures in `tests/fixtures/` and injected fake `fetch` — never call live APIs in tests. Keep public exports documented with TSDoc (d.ts carries the docs).
- **Packaging/release**: all six packages are versioned in lockstep with Changesets (fixed group in `.changeset/config.json`). `.github/workflows/release.yml` publishes with npm Trusted Publishing (GitHub OIDC, no `NPM_TOKEN`): Changesets v2 sub-actions `select-mode` / `version` / `pack` / `publish`, with `id-token: write` only on the publish job and provenance automatic. It runs on package-affecting pushes to `main` (paths filter), `v*` tags and `workflow_dispatch`. `pnpm release` (`changeset publish`) delegates to `pnpm publish`; pnpm 11.15.1 supports OIDC trusted publishing (pnpm v11.0.7/v11.1.3 release notes) and Changesets 3.2 packs tarballs first (workspace ranges rewritten) before publishing them. Node 26's npm 11.21.3 is printed/asserted `>= 11.5.1`. Version is 0.1.0; while 0.x, minor may break, patches are fixes. Deprecated `@nandan-varma/calendar-sdk` stays deprecated.
