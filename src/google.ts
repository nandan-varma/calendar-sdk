import { exchangeOAuthToken } from './auth.js';
import { standardProviderCapabilities } from './capabilities.js';
import { sdkError, validationFailed } from './errors.js';
import { createTransport, authHeaders, jsonHeaders } from './transport.js';
import type {
  AccountSession,
  Calendar,
  CalendarEvent,
  CalendarProviderAdapter,
  CreateEventInput,
  DateTimeValue,
  DeleteOptions,
  FreeBusyQuery,
  ListCalendarsQuery,
  ListEventsQuery,
  SubscriptionRecord,
  SyncResult,
  UpdateEventPatch,
  WatchScope,
  WebhookConfig
} from './types.js';

export interface GoogleProviderOptions {
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}

export const googleProvider = (options: GoogleProviderOptions = {}): CalendarProviderAdapter => {
  const baseUrl = options.baseUrl ?? 'https://www.googleapis.com/calendar/v3';
  const transport = createTransport({ fetch: options.fetch });

  return {
    key: 'google',
    async authenticate(input) {
      const auth = input as GoogleAuthInput;
      if (auth.code) {
        return exchangeOAuthToken({
          tokenEndpoint: 'https://oauth2.googleapis.com/token',
          clientId: required(options.clientId, 'Google clientId is required for code exchange.'),
          clientSecret: options.clientSecret,
          redirectUri: options.redirectUri,
          code: auth.code,
          fetch: options.fetch
        });
      }
      if (!auth.accessToken) throw sdkError({ code: 'AUTH_REQUIRED', message: 'Google accessToken or OAuth code is required.' });
      return cleanSession({ accessToken: auth.accessToken, refreshToken: auth.refreshToken, expiry: auth.expiry, subject: auth.subject, scopes: auth.scopes, providerContext: auth.providerContext });
    },
    async refreshSession(session) {
      if (!session.refreshToken) return session;
      return exchangeOAuthToken({
        tokenEndpoint: 'https://oauth2.googleapis.com/token',
        clientId: required(options.clientId, 'Google clientId is required for refresh.'),
        clientSecret: options.clientSecret,
        refreshToken: session.refreshToken,
        fetch: options.fetch
      });
    },
    async *listCalendars(session, query?: ListCalendarsQuery) {
      let pageToken = query?.pageToken;
      do {
        const res = await transport.request<GoogleCalendarList>(`${baseUrl}/users/me/calendarList`, {
          provider: 'google',
          headers: { ...jsonHeaders, ...authHeaders(session.accessToken) },
          query: { showHidden: query?.includeHidden, maxResults: query?.pageSize, pageToken }
        });
        for (const item of res.items ?? []) yield mapGoogleCalendar(item, session);
        pageToken = res.nextPageToken;
      } while (pageToken);
    },
    async getCalendar(session, calendarProviderId) {
      const item = await transport.request<GoogleCalendarListEntry>(`${baseUrl}/users/me/calendarList/${encodeURIComponent(calendarProviderId)}`, {
        provider: 'google',
        headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }
      });
      return mapGoogleCalendar(item, session);
    },
    async createCalendar(session, input) {
      const item = await transport.request<GoogleCalendarResource>(`${baseUrl}/calendars`, {
        provider: 'google',
        method: 'POST',
        headers: { ...jsonHeaders, ...authHeaders(session.accessToken) },
        body: JSON.stringify({ summary: input.name, timeZone: input.timezone, ...input.raw })
      });
      return mapGoogleCalendarResource(item, session);
    },
    async updateCalendar(session, calendarProviderId, patch) {
      const item = await transport.request<GoogleCalendarResource>(`${baseUrl}/calendars/${encodeURIComponent(calendarProviderId)}`, {
        provider: 'google',
        method: 'PATCH',
        headers: { ...jsonHeaders, ...authHeaders(session.accessToken) },
        body: JSON.stringify({ summary: patch.name, description: patch.description, timeZone: patch.timezone })
      });
      return mapGoogleCalendarResource(item, session);
    },
    async deleteCalendar(session, calendarProviderId) {
      await transport.request<void>(`${baseUrl}/calendars/${encodeURIComponent(calendarProviderId)}`, {
        provider: 'google',
        method: 'DELETE',
        headers: { ...authHeaders(session.accessToken) }
      });
    },
    async *listEvents(session, calendarProviderId, query?: ListEventsQuery) {
      validateGoogleEventQuery(query);
      let pageToken = query?.pageToken;
      do {
        const res = await transport.request<GoogleEventsList>(`${baseUrl}/calendars/${encodeURIComponent(calendarProviderId)}/events`, {
          provider: 'google',
          headers: { ...jsonHeaders, ...authHeaders(session.accessToken) },
          query: {
            timeMin: query?.from,
            timeMax: query?.to,
            timeZone: query?.timezone,
            showDeleted: query?.syncToken ? true : query?.includeDeleted,
            singleEvents: query?.expandRecurring,
            maxResults: query?.pageSize,
            pageToken,
            syncToken: query?.syncToken
          }
        });
        for (const item of res.items ?? []) yield mapGoogleEvent(item, calendarProviderId, session);
        pageToken = res.nextPageToken;
      } while (pageToken);
    },
    async getEvent(session, eventProviderId, calendarProviderId = 'primary') {
      const item = await transport.request<GoogleEvent>(`${baseUrl}/calendars/${encodeURIComponent(calendarProviderId)}/events/${encodeURIComponent(eventProviderId)}`, {
        provider: 'google',
        headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }
      });
      return mapGoogleEvent(item, calendarProviderId, session);
    },
    async createEvent(session, calendarProviderId, input) {
      const item = await transport.request<GoogleEvent>(`${baseUrl}/calendars/${encodeURIComponent(calendarProviderId)}/events`, {
        provider: 'google',
        method: 'POST',
        headers: { ...jsonHeaders, ...authHeaders(session.accessToken) },
        query: { conferenceDataVersion: input.conference ? input.providerOptions?.conferenceDataVersion as number | undefined ?? 1 : undefined, supportsAttachments: input.attachments?.length ? true : undefined },
        body: JSON.stringify(toGoogleEvent(input))
      });
      return mapGoogleEvent(item, calendarProviderId, session);
    },
    async updateEvent(session, eventProviderId, patch, calendarProviderId = 'primary') {
      const item = await transport.request<GoogleEvent>(`${baseUrl}/calendars/${encodeURIComponent(calendarProviderId)}/events/${encodeURIComponent(eventProviderId)}`, {
        provider: 'google',
        method: 'PATCH',
        headers: { ...jsonHeaders, ...authHeaders(session.accessToken) },
        query: { conferenceDataVersion: patch.conference ? patch.providerOptions?.conferenceDataVersion as number | undefined ?? 1 : undefined, supportsAttachments: patch.attachments?.length ? true : undefined },
        body: JSON.stringify(toGoogleEvent(patch))
      });
      return mapGoogleEvent(item, calendarProviderId, session);
    },
    async deleteEvent(session, eventProviderId, options?: DeleteOptions, calendarProviderId = 'primary') {
      await transport.request<void>(`${baseUrl}/calendars/${encodeURIComponent(calendarProviderId)}/events/${encodeURIComponent(eventProviderId)}`, {
        provider: 'google',
        method: 'DELETE',
        headers: { ...authHeaders(session.accessToken), ...(options?.ifMatch ? { 'if-match': options.ifMatch } : {}) },
        query: { sendUpdates: options?.sendUpdates }
      });
    },
    async freeBusy(session, query: FreeBusyQuery) {
      const res = await transport.request<GoogleFreeBusy>(`${baseUrl}/freeBusy`, {
        provider: 'google',
        method: 'POST',
        headers: { ...jsonHeaders, ...authHeaders(session.accessToken) },
        body: JSON.stringify({ timeMin: query.from, timeMax: query.to, timeZone: query.timezone, items: (query.calendarIds ?? ['primary']).map((id) => ({ id })) })
      });
      return { blocks: Object.entries(res.calendars ?? {}).flatMap(([calendarId, value]) => (value.busy ?? []).map((busy) => ({ calendarId, start: busy.start, end: busy.end, status: 'busy' as const, raw: busy }))), raw: res };
    },
    async deltaSync(session, cursor, scope, queryShape) {
      if (scope?.type !== 'calendar') return { cursor, upserts: [], deletes: [] };
      const calendarId = scope.calendarProviderId ?? scope.calendarId;
      const events = await collectGoogleEvents(this, session, calendarId, { ...(queryShape as ListEventsQuery | undefined), syncToken: cursor });
      return { cursor: events.nextSyncToken, upserts: events.items.filter((event) => event.status !== 'cancelled'), deletes: events.items.filter((event) => event.status === 'cancelled').map((event) => ({ providerId: event.providerId, calendarProviderId: calendarId, raw: event.raw })) };
    },
    async watch(session, scope: WatchScope, webhookConfig: WebhookConfig) {
      if (scope.type !== 'calendar') throw validationFailed('Google watch requires a calendar scope.');
      const id = crypto.randomUUID();
      const resource = `/calendars/${encodeURIComponent(scope.calendarProviderId ?? scope.calendarId)}/events`;
      const res = await transport.request<GoogleChannel>(`${baseUrl}${resource}/watch`, {
        provider: 'google',
        method: 'POST',
        headers: { ...jsonHeaders, ...authHeaders(session.accessToken) },
        body: JSON.stringify({ id, type: 'web_hook', address: webhookConfig.url, token: webhookConfig.secret, expiration: webhookConfig.expiresAt ? String(Date.parse(webhookConfig.expiresAt)) : undefined })
      });
      return { id: res.id, provider: 'google', accountId: '', resource: res.resourceId ?? resource, status: 'active', expiresAt: res.expiration ? new Date(Number(res.expiration)).toISOString() : webhookConfig.expiresAt, secret: webhookConfig.secret, raw: res };
    },
    async deleteWatch(session, subscriptionId) {
      await transport.request<void>(`${baseUrl}/channels/stop`, {
        provider: 'google',
        method: 'POST',
        headers: { ...jsonHeaders, ...authHeaders(session.accessToken) },
        body: JSON.stringify({ id: subscriptionId })
      });
    },
    capabilities() {
      return standardProviderCapabilities({ calendars: { create: true, update: true, delete: true, share: true }, events: { move: true, duplicate: false, attachments: true, conferenceData: true }, sync: { incremental: true, webhook: true }, availability: { freeBusy: true } });
    }
  };
};

export const googleOAuthUrl = (clientId: string, redirectUri: string, scopes = ['https://www.googleapis.com/auth/calendar'], state?: string): string => {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('scope', scopes.join(' '));
  if (state) url.searchParams.set('state', state);
  return url.toString();
};

type GoogleAuthInput = Partial<AccountSession> & { code?: string };
type GoogleCalendarList = { items?: GoogleCalendarListEntry[]; nextPageToken?: string };
type GoogleCalendarListEntry = GoogleCalendarResource & { id: string; summary?: string; backgroundColor?: string; primary?: boolean; hidden?: boolean; selected?: boolean; accessRole?: string };
type GoogleCalendarResource = { id: string; summary?: string; description?: string; timeZone?: string };
type GoogleEventsList = { items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string };
type GoogleEvent = Record<string, unknown> & { id: string; summary?: string; description?: string; location?: string; start?: GoogleDate; end?: GoogleDate; status?: string; transparency?: string; visibility?: string; attendees?: Array<Record<string, unknown>>; organizer?: Record<string, unknown>; reminders?: Record<string, unknown>; recurrence?: string[]; conferenceData?: Record<string, unknown>; attachments?: Array<Record<string, unknown>>; etag?: string; updated?: string; created?: string; iCalUID?: string; recurringEventId?: string; originalStartTime?: GoogleDate };
type GoogleDate = { date?: string; dateTime?: string; timeZone?: string };
type GoogleFreeBusy = { calendars?: Record<string, { busy?: Array<{ start: string; end: string }> }> };
type GoogleChannel = { id: string; resourceId?: string; expiration?: string };

const mapGoogleCalendar = (item: GoogleCalendarListEntry, session: AccountSession): Calendar => ({
  id: item.id,
  accountId: '',
  providerId: item.id,
  name: item.summary ?? item.id,
  description: item.description,
  timezone: item.timeZone,
  color: item.backgroundColor,
  primary: item.primary ?? false,
  readOnly: item.accessRole === 'reader' || item.accessRole === 'freeBusyReader',
  hidden: item.hidden ?? item.selected === false,
  accessRole: mapGoogleRole(item.accessRole),
  capabilities: googleProvider().capabilities(session),
  raw: item
});

const mapGoogleCalendarResource = (item: GoogleCalendarResource, session: AccountSession): Calendar => ({
  id: item.id,
  accountId: '',
  providerId: item.id,
  name: item.summary ?? item.id,
  description: item.description,
  timezone: item.timeZone,
  primary: false,
  readOnly: false,
  hidden: false,
  accessRole: 'owner',
  capabilities: googleProvider().capabilities(session),
  raw: item
});

const mapGoogleRole = (role?: string): Calendar['accessRole'] => role === 'owner' || role === 'writer' || role === 'reader' || role === 'freeBusyReader' ? role : 'unknown';

const mapGoogleEvent = (event: GoogleEvent, calendarProviderId: string, session: AccountSession): CalendarEvent => {
  const start = fromGoogleDate(event.start);
  const end = fromGoogleDate(event.end);
  return {
    id: event.id,
    accountId: '',
    calendarId: calendarProviderId,
    providerId: event.id,
    iCalUid: event.iCalUID,
    title: event.summary ?? '',
    description: event.description,
    location: event.location,
    start,
    end,
    allDay: start.kind === 'date',
    timezone: start.kind === 'date-time' ? start.timezone : undefined,
    status: event.status === 'cancelled' ? 'cancelled' : event.status === 'tentative' ? 'tentative' : 'confirmed',
    transparency: event.transparency === 'transparent' ? 'transparent' : event.transparency === 'opaque' ? 'opaque' : undefined,
    visibility: event.visibility as CalendarEvent['visibility'],
    attendees: event.attendees?.map((a) => ({ email: String(a.email ?? ''), name: a.displayName as string | undefined, optional: a.optional as boolean | undefined, responseStatus: a.responseStatus as never, raw: a })),
    organizer: event.organizer ? { email: event.organizer.email as string | undefined, name: event.organizer.displayName as string | undefined, self: event.organizer.self as boolean | undefined, raw: event.organizer } : undefined,
    reminders: event.reminders ? { raw: event.reminders } : undefined,
    recurrence: event.recurrence ? { rrule: event.recurrence.filter((r) => r.startsWith('RRULE:')).map((r) => r.slice(6)), rdate: event.recurrence.filter((r) => r.startsWith('RDATE:')).map((r) => r.slice(6)), exdate: event.recurrence.filter((r) => r.startsWith('EXDATE:')).map((r) => r.slice(7)) } : undefined,
    recurrenceMaster: Boolean(event.recurrence?.length),
    recurringEventId: event.recurringEventId,
    occurrenceId: event.originalStartTime?.dateTime ?? event.originalStartTime?.date,
    conference: event.conferenceData ? { provider: 'google', url: firstConferenceUrl(event.conferenceData), raw: event.conferenceData } : undefined,
    attachments: event.attachments?.map((a) => ({ url: String(a.fileUrl ?? a.iconLink ?? ''), title: a.title as string | undefined, mimeType: a.mimeType as string | undefined, raw: a })),
    etag: event.etag,
    createdAt: event.created,
    updatedAt: event.updated,
    deletedAt: event.status === 'cancelled' ? event.updated : undefined,
    raw: event,
    extensions: { provider: 'google', sessionSubject: session.subject }
  };
};

const fromGoogleDate = (value?: GoogleDate): DateTimeValue => {
  if (value?.date) return { kind: 'date', value: value.date };
  return value?.timeZone ? { kind: 'date-time', value: value?.dateTime ?? '', timezone: value.timeZone } : { kind: 'date-time', value: value?.dateTime ?? '' };
};

const toGoogleDate = (value?: DateTimeValue): GoogleDate | undefined => {
  if (!value) return undefined;
  if (value.kind === 'date') return { date: value.value };
  return value.timezone ? { dateTime: value.value, timeZone: value.timezone } : { dateTime: value.value };
};

const toGoogleEvent = (input: Partial<CreateEventInput | UpdateEventPatch>): Record<string, unknown> => ({
  summary: input.title,
  description: input.description,
  location: input.location,
  start: toGoogleDate(input.start),
  end: toGoogleDate(input.end),
  attendees: input.attendees?.map((a) => ({ email: a.email, displayName: a.name, optional: a.optional, responseStatus: a.responseStatus })),
  reminders: input.reminders?.raw ?? (input.reminders ? { useDefault: input.reminders.useDefault, overrides: input.reminders.overrides?.map((o) => ({ method: o.method, minutes: o.minutesBefore })) } : undefined),
  recurrence: input.recurrence ? [...(input.recurrence.rrule ?? []).map((v) => `RRULE:${v}`), ...(input.recurrence.rdate ?? []).map((v) => `RDATE:${v}`), ...(input.recurrence.exdate ?? []).map((v) => `EXDATE:${v}`)] : undefined,
  attachments: input.attachments?.map((a) => ({ fileUrl: a.url, title: a.title, mimeType: a.mimeType })),
  conferenceData: input.conference ? { createRequest: { requestId: input.conference.requestId ?? crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } : undefined,
  visibility: input.visibility,
  transparency: input.transparency,
  ...input.raw
});

const validateGoogleEventQuery = (query?: ListEventsQuery): void => {
  if (!query?.syncToken) return;
  if (query.from || query.to) throw validationFailed('Google syncToken cannot be combined with from/to filters. Reuse the original sync query shape.');
  if (query.includeDeleted === false) throw validationFailed('Google syncToken requires deleted events to be included.');
};

const collectGoogleEvents = async (adapter: CalendarProviderAdapter, session: AccountSession, calendarId: string, query?: ListEventsQuery): Promise<{ items: CalendarEvent[]; nextSyncToken?: string }> => {
  const items: CalendarEvent[] = [];
  for await (const event of adapter.listEvents(session, calendarId, query)) items.push(event);
  const lastRaw = items.at(-1)?.raw as GoogleEventsList | undefined;
  return { items, nextSyncToken: lastRaw?.nextSyncToken };
};

const firstConferenceUrl = (data: Record<string, unknown>): string | undefined => {
  const entryPoints = data.entryPoints as Array<Record<string, unknown>> | undefined;
  return entryPoints?.find((e) => typeof e.uri === 'string')?.uri as string | undefined;
};

const required = (value: string | undefined, message: string): string => {
  if (!value) throw sdkError({ code: 'VALIDATION_FAILED', message });
  return value;
};

const cleanSession = (session: AccountSession): AccountSession => Object.fromEntries(Object.entries(session).filter(([, value]) => value !== undefined)) as AccountSession;
