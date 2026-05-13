import { capabilityUnsupported, notFound, sdkError } from './errors.js';
import { assertValidEventInput, collectAsync, nowIso, providerScopedId } from './helpers.js';
import type {
  Calendar,
  CalendarAccount,
  CalendarEvent,
  CalendarProviderAdapter,
  CalendarSdk,
  CalendarSdkOptions,
  CreateEventInput,
  DeleteOptions,
  FreeBusyQuery,
  ListCalendarsQuery,
  ListEventsQuery,
  MeetingSuggestion,
  SuggestionQuery,
  SyncCursor,
  UpdateEventPatch,
  WatchScope,
  WebhookConfig
} from './types.js';

export const createCalendarSdk = (options: CalendarSdkOptions): CalendarSdk => {
  const providers = new Map(options.providers.map((provider) => [provider.key, provider]));
  const storage = options.storage;

  const adapterForAccount = async (accountId: string): Promise<{ account: CalendarAccount; adapter: CalendarProviderAdapter }> => {
    const account = await storage.accounts.get(accountId);
    if (!account) throw notFound('Account');
    const adapter = providers.get(account.provider);
    if (!adapter) throw sdkError({ code: 'PROVIDER_ERROR', message: `Provider adapter is not registered: ${account.provider}` });
    return { account, adapter };
  };

  const sessionFor = async (accountId: string) => {
    const session = await storage.sessions.get(accountId);
    if (!session) throw sdkError({ code: 'AUTH_REQUIRED', message: 'Account session is missing.' });
    return session;
  };

  const saveCalendar = async (account: CalendarAccount, calendar: Calendar): Promise<Calendar> => {
    const id = providerScopedId(account.provider, account.id, 'calendar', calendar.providerId);
    const normalized: Calendar = { ...calendar, id, accountId: account.id };
    await storage.calendars.put(normalized);
    await storage.mappings.put(account.provider, account.id, 'calendar', calendar.providerId, id);
    return normalized;
  };

  const saveEvent = async (calendar: Calendar, event: CalendarEvent): Promise<CalendarEvent> => {
    const provider = (await storage.accounts.get(calendar.accountId))?.provider ?? 'unknown';
    const normalized: CalendarEvent = { ...event, id: providerScopedId(provider, calendar.accountId, 'event', event.providerId), accountId: calendar.accountId, calendarId: calendar.id };
    await storage.events.put(normalized);
    await storage.mappings.put(provider, calendar.accountId, 'event', event.providerId, normalized.id);
    return normalized;
  };

  const calendarWithAdapter = async (calendarId: string) => {
    const calendar = await storage.calendars.get(calendarId);
    if (!calendar) throw notFound('Calendar');
    const { account, adapter } = await adapterForAccount(calendar.accountId);
    return { calendar, account, adapter, session: await sessionFor(account.id) };
  };

  return {
    accounts: {
      async connect(providerKey, authInput) {
        const adapter = providers.get(providerKey);
        if (!adapter) throw sdkError({ code: 'PROVIDER_ERROR', message: `Provider adapter is not registered: ${providerKey}` });
        const session = await adapter.authenticate(authInput);
        const now = nowIso();
        const subject = session.subject ?? crypto.randomUUID();
        const id = `${providerKey}:${subject}`;
        const account = clean({
          id,
          provider: providerKey,
          displayName: session.providerContext?.displayName as string | undefined,
          email: session.subject,
          status: 'active',
          capabilities: adapter.capabilities(session),
          createdAt: now,
          updatedAt: now,
          extensions: { tenantId: session.tenantId, subject: session.subject, scopes: session.scopes }
        }) as CalendarAccount;
        await storage.accounts.put(account);
        await storage.sessions.put(account.id, session);
        return account;
      },
      async list() {
        return storage.accounts.list();
      },
      async get(accountId) {
        const account = await storage.accounts.get(accountId);
        if (!account) throw notFound('Account');
        return account;
      },
      async refresh(accountId) {
        const { account, adapter } = await adapterForAccount(accountId);
        const session = await adapter.refreshSession(await sessionFor(accountId));
        const refreshed = { ...account, status: 'active' as const, capabilities: adapter.capabilities(session), updatedAt: nowIso() };
        await storage.sessions.put(accountId, session);
        await storage.accounts.put(refreshed);
        return refreshed;
      },
      async disconnect(accountId) {
        await storage.sessions.delete(accountId);
        const account = await storage.accounts.get(accountId);
        if (account) await storage.accounts.put({ ...account, status: 'disabled', updatedAt: nowIso() });
      }
    },
    calendars: {
      async list(accountId, query?: ListCalendarsQuery) {
        const { account, adapter } = await adapterForAccount(accountId);
        if (!account.capabilities.calendars.list) throw capabilityUnsupported('calendars.list', account.provider);
        const calendars = await collectAsync(adapter.listCalendars(await sessionFor(account.id), query));
        return Promise.all(calendars.map((calendar) => saveCalendar(account, calendar)));
      },
      async get(calendarId) {
        const calendar = await storage.calendars.get(calendarId);
        if (!calendar) throw notFound('Calendar');
        return calendar;
      },
      async create(accountId, input) {
        const { account, adapter } = await adapterForAccount(accountId);
        if (!account.capabilities.calendars.create || !adapter.createCalendar) throw capabilityUnsupported('calendars.create', account.provider);
        return saveCalendar(account, await adapter.createCalendar(await sessionFor(account.id), input));
      },
      async update(calendarId, patch) {
        const { calendar, account, adapter, session } = await calendarWithAdapter(calendarId);
        if (!account.capabilities.calendars.update || !adapter.updateCalendar) throw capabilityUnsupported('calendars.update', account.provider);
        return saveCalendar(account, await adapter.updateCalendar(session, calendar.providerId, patch));
      },
      async delete(calendarId) {
        const { calendar, account, adapter, session } = await calendarWithAdapter(calendarId);
        if (!account.capabilities.calendars.delete || !adapter.deleteCalendar) throw capabilityUnsupported('calendars.delete', account.provider);
        await adapter.deleteCalendar(session, calendar.providerId);
        await storage.calendars.delete(calendarId);
      },
      async share(calendarId, shareOptions) {
        const { calendar, account, adapter, session } = await calendarWithAdapter(calendarId);
        if (!account.capabilities.calendars.share || !adapter.shareCalendar) throw capabilityUnsupported('calendars.share', account.provider);
        await adapter.shareCalendar(session, calendar.providerId, shareOptions);
      }
    },
    events: {
      async list(calendarId, query?: ListEventsQuery) {
        const { calendar, account, adapter, session } = await calendarWithAdapter(calendarId);
        if (!account.capabilities.events.list) throw capabilityUnsupported('events.list', account.provider);
        const events = await collectAsync(adapter.listEvents(session, calendar.providerId, query));
        return Promise.all(events.map((event) => saveEvent(calendar, event)));
      },
      async get(eventId) {
        const event = await storage.events.get(eventId);
        if (!event) throw notFound('Event');
        return event;
      },
      async create(calendarId, input: CreateEventInput) {
        assertValidEventInput(input);
        const { calendar, account, adapter, session } = await calendarWithAdapter(calendarId);
        if (!account.capabilities.events.create) throw capabilityUnsupported('events.create', account.provider);
        if (input.attachments?.length && !account.capabilities.events.attachments) throw capabilityUnsupported('events.attachments', account.provider);
        if (input.conference && !account.capabilities.events.conferenceData) throw capabilityUnsupported('events.conferenceData', account.provider);
        return saveEvent(calendar, await adapter.createEvent(session, calendar.providerId, input));
      },
      async update(eventId, patch: UpdateEventPatch) {
        assertValidEventInput(patch);
        const event = await storage.events.get(eventId);
        if (!event) throw notFound('Event');
        const { calendar, account, adapter, session } = await calendarWithAdapter(event.calendarId);
        if (!account.capabilities.events.update) throw capabilityUnsupported('events.update', account.provider);
        return saveEvent(calendar, await adapter.updateEvent(session, event.providerId, patch, calendar.providerId));
      },
      async delete(eventId, options?: DeleteOptions) {
        const event = await storage.events.get(eventId);
        if (!event) throw notFound('Event');
        const { calendar, account, adapter, session } = await calendarWithAdapter(event.calendarId);
        if (!account.capabilities.events.delete) throw capabilityUnsupported('events.delete', account.provider);
        await adapter.deleteEvent(session, event.providerId, options, calendar.providerId);
        await storage.events.delete(eventId);
      },
      async move(eventId, targetCalendarId) {
        const event = await storage.events.get(eventId);
        if (!event) throw notFound('Event');
        const { calendar, account, adapter, session } = await calendarWithAdapter(event.calendarId);
        const target = await storage.calendars.get(targetCalendarId);
        if (!target) throw notFound('Target calendar');
        if (!account.capabilities.events.move || !adapter.moveEvent) throw capabilityUnsupported('events.move', account.provider);
        return saveEvent(target, await adapter.moveEvent(session, event.providerId, target.providerId, calendar.providerId));
      },
      async duplicate(eventId, targetCalendarId) {
        const event = await storage.events.get(eventId);
        if (!event) throw notFound('Event');
        const { calendar, account, adapter, session } = await calendarWithAdapter(event.calendarId);
        const target = await storage.calendars.get(targetCalendarId);
        if (!target) throw notFound('Target calendar');
        if (!account.capabilities.events.duplicate || !adapter.duplicateEvent) throw capabilityUnsupported('events.duplicate', account.provider);
        return saveEvent(target, await adapter.duplicateEvent(session, event.providerId, target.providerId, calendar.providerId));
      }
    },
    availability: {
      async freeBusy(accountId, query: FreeBusyQuery) {
        const { account, adapter } = await adapterForAccount(accountId);
        if (!account.capabilities.availability.freeBusy || !adapter.freeBusy) throw capabilityUnsupported('availability.freeBusy', account.provider);
        return adapter.freeBusy(await sessionFor(account.id), query);
      },
      async suggest(accountId, query: SuggestionQuery): Promise<MeetingSuggestion[]> {
        const { account, adapter } = await adapterForAccount(accountId);
        if (!account.capabilities.availability.suggestedTimes || !adapter.suggest) throw capabilityUnsupported('availability.suggest', account.provider);
        return adapter.suggest(await sessionFor(account.id), query);
      }
    },
    sync: {
      async full(accountId, options = {}) {
        const { account, adapter } = await adapterForAccount(accountId);
        const session = await sessionFor(account.id);
        const cursorId = `${account.id}:sync:${JSON.stringify(options.scope ?? { type: 'account' })}`;
        if (adapter.deltaSync) {
          const result = await adapter.deltaSync(session, undefined, options.scope, options.query);
          const cursor = makeCursor(cursorId, account, options.scope ?? { type: 'account' }, result.cursor, options.query, 'active');
          await storage.sync.put(cursor);
          return cursor;
        }
        const cursor = makeCursor(cursorId, account, options.scope ?? { type: 'account' }, undefined, options.query, 'active');
        await storage.sync.put(cursor);
        return cursor;
      },
      async incremental(accountId, cursorId) {
        const { account, adapter } = await adapterForAccount(accountId);
        if (!account.capabilities.sync.incremental || !adapter.deltaSync) throw capabilityUnsupported('sync.incremental', account.provider);
        const previous = await storage.sync.get(cursorId);
        if (!previous) throw notFound('Sync cursor');
        const result = await adapter.deltaSync(await sessionFor(account.id), previous.token, previous.scope, previous.queryShape);
        const next = makeCursor(cursorId, account, previous.scope, result.cursor, previous.queryShape, 'active');
        return storage.sync.putAtomic(previous, next);
      },
      async reconcile(accountId, scope: WatchScope) {
        return this.full(accountId, { scope });
      }
    },
    subscriptions: {
      async create(accountId, scope, webhookConfig: WebhookConfig) {
        if (!webhookConfig.url.startsWith('https://')) throw sdkError({ code: 'VALIDATION_FAILED', message: 'Webhook URLs must use HTTPS.' });
        const { account, adapter } = await adapterForAccount(accountId);
        if (!account.capabilities.sync.webhook || !adapter.watch) throw capabilityUnsupported('subscriptions.create', account.provider);
        const subscription = { ...await adapter.watch(await sessionFor(account.id), scope, webhookConfig), accountId: account.id };
        await storage.subscriptions.put(subscription);
        return subscription;
      },
      async renew(subscriptionId) {
        const subscription = await storage.subscriptions.get(subscriptionId);
        if (!subscription) throw notFound('Subscription');
        const { account, adapter } = await adapterForAccount(subscription.accountId);
        if (!adapter.renewWatch) throw capabilityUnsupported('subscriptions.renew', account.provider);
        const renewed = { ...await adapter.renewWatch(await sessionFor(account.id), subscriptionId), accountId: account.id };
        await storage.subscriptions.put(renewed);
        return renewed;
      },
      async delete(subscriptionId) {
        const subscription = await storage.subscriptions.get(subscriptionId);
        if (!subscription) return;
        const { adapter } = await adapterForAccount(subscription.accountId);
        if (adapter.deleteWatch) await adapter.deleteWatch(await sessionFor(subscription.accountId), subscriptionId);
        await storage.subscriptions.delete(subscriptionId);
      },
      async list(accountId) {
        return storage.subscriptions.list((subscription) => subscription.accountId === accountId);
      }
    }
  };
};

const makeCursor = (
  id: string,
  account: CalendarAccount,
  scope: WatchScope,
  token: string | undefined,
  queryShape: object | undefined,
  status: SyncCursor['status']
): SyncCursor => clean({
  id,
  provider: account.provider,
  accountId: account.id,
  scope,
  token,
  queryShape,
  lastSyncedAt: nowIso(),
  status
}) as SyncCursor;

const clean = <T extends Record<string, unknown>>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
