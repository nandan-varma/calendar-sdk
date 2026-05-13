import { exchangeOAuthToken } from './auth.js';
import { standardProviderCapabilities } from './capabilities.js';
import { sdkError } from './errors.js';
import { authHeaders, createTransport, jsonHeaders } from './transport.js';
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
  MeetingSuggestion,
  SuggestionQuery,
  SubscriptionRecord,
  UpdateEventPatch,
  WatchScope,
  WebhookConfig
} from './types.js';

export interface MicrosoftProviderOptions {
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  tenantId?: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}

export const microsoftProvider = (options: MicrosoftProviderOptions = {}): CalendarProviderAdapter => {
  const baseUrl = options.baseUrl ?? 'https://graph.microsoft.com/v1.0';
  const tenant = options.tenantId ?? 'common';
  const transport = createTransport({ fetch: options.fetch });
  const caps = standardProviderCapabilities({ calendars: { create: true, update: true, delete: true }, events: { attachments: true }, sync: { incremental: true, webhook: true }, availability: { freeBusy: true, suggestedTimes: true } });

  return {
    key: 'microsoft',
    async authenticate(input) {
      const auth = input as MicrosoftAuthInput;
      if (auth.code) {
        return exchangeOAuthToken({ tokenEndpoint: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, clientId: required(options.clientId, 'Microsoft clientId is required for code exchange.'), clientSecret: options.clientSecret, redirectUri: options.redirectUri, code: auth.code, fetch: options.fetch });
      }
      if (!auth.accessToken) throw sdkError({ code: 'AUTH_REQUIRED', message: 'Microsoft accessToken or OAuth code is required.' });
      return cleanSession({ accessToken: auth.accessToken, refreshToken: auth.refreshToken, expiry: auth.expiry, tenantId: auth.tenantId ?? options.tenantId, subject: auth.subject, scopes: auth.scopes, providerContext: auth.providerContext });
    },
    async refreshSession(session) {
      if (!session.refreshToken) return session;
      return exchangeOAuthToken({ tokenEndpoint: `https://login.microsoftonline.com/${session.tenantId ?? tenant}/oauth2/v2.0/token`, clientId: required(options.clientId, 'Microsoft clientId is required for refresh.'), clientSecret: options.clientSecret, refreshToken: session.refreshToken, fetch: options.fetch });
    },
    async *listCalendars(session, query?: ListCalendarsQuery) {
      let url: string | undefined = `${baseUrl}/me/calendars`;
      while (url) {
        const res: GraphList<GraphCalendar> = await transport.request<GraphList<GraphCalendar>>(url, { provider: 'microsoft', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }, query: { top: query?.pageSize } });
        for (const item of res.value ?? []) yield mapGraphCalendar(item, caps);
        url = res['@odata.nextLink'];
      }
    },
    async getCalendar(session, calendarProviderId) {
      return mapGraphCalendar(await transport.request<GraphCalendar>(`${baseUrl}/me/calendars/${encodeURIComponent(calendarProviderId)}`, { provider: 'microsoft', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) } }), caps);
    },
    async createCalendar(session, input) {
      return mapGraphCalendar(await transport.request<GraphCalendar>(`${baseUrl}/me/calendars`, { provider: 'microsoft', method: 'POST', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }, body: JSON.stringify({ name: input.name, ...input.raw }) }), caps);
    },
    async updateCalendar(session, calendarProviderId, patch) {
      return mapGraphCalendar(await transport.request<GraphCalendar>(`${baseUrl}/me/calendars/${encodeURIComponent(calendarProviderId)}`, { provider: 'microsoft', method: 'PATCH', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }, body: JSON.stringify({ name: patch.name }) }), caps);
    },
    async deleteCalendar(session, calendarProviderId) {
      await transport.request<void>(`${baseUrl}/me/calendars/${encodeURIComponent(calendarProviderId)}`, { provider: 'microsoft', method: 'DELETE', headers: { ...authHeaders(session.accessToken) } });
    },
    async *listEvents(session, calendarProviderId, query?: ListEventsQuery) {
      const calendarPath = `/me/calendars/${encodeURIComponent(calendarProviderId)}`;
      const useView = Boolean(query?.from && query?.to);
      let url: string | undefined = `${baseUrl}${calendarPath}/${useView ? 'calendarView' : 'events'}`;
      while (url) {
        const res: GraphList<GraphEvent> = await transport.request<GraphList<GraphEvent>>(url, {
          provider: 'microsoft',
          headers: { ...jsonHeaders, Prefer: query?.timezone ? `outlook.timezone="${query.timezone}"` : '', ...authHeaders(session.accessToken) },
          query: { startDateTime: useView ? query?.from : undefined, endDateTime: useView ? query?.to : undefined, top: query?.pageSize, skiptoken: query?.pageToken }
        });
        for (const item of res.value ?? []) yield mapGraphEvent(item, calendarProviderId);
        url = res['@odata.nextLink'];
      }
    },
    async getEvent(session, eventProviderId, calendarProviderId = '') {
      const path = calendarProviderId ? `/me/calendars/${encodeURIComponent(calendarProviderId)}/events/${encodeURIComponent(eventProviderId)}` : `/me/events/${encodeURIComponent(eventProviderId)}`;
      return mapGraphEvent(await transport.request<GraphEvent>(`${baseUrl}${path}`, { provider: 'microsoft', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) } }), calendarProviderId);
    },
    async createEvent(session, calendarProviderId, input) {
      return mapGraphEvent(await transport.request<GraphEvent>(`${baseUrl}/me/calendars/${encodeURIComponent(calendarProviderId)}/events`, { provider: 'microsoft', method: 'POST', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }, body: JSON.stringify(toGraphEvent(input)) }), calendarProviderId);
    },
    async updateEvent(session, eventProviderId, patch, calendarProviderId = '') {
      const path = calendarProviderId ? `/me/calendars/${encodeURIComponent(calendarProviderId)}/events/${encodeURIComponent(eventProviderId)}` : `/me/events/${encodeURIComponent(eventProviderId)}`;
      return mapGraphEvent(await transport.request<GraphEvent>(`${baseUrl}${path}`, { provider: 'microsoft', method: 'PATCH', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }, body: JSON.stringify(toGraphEvent(patch)) }), calendarProviderId);
    },
    async deleteEvent(session, eventProviderId, options?: DeleteOptions, calendarProviderId = '') {
      const path = calendarProviderId ? `/me/calendars/${encodeURIComponent(calendarProviderId)}/events/${encodeURIComponent(eventProviderId)}` : `/me/events/${encodeURIComponent(eventProviderId)}`;
      await transport.request<void>(`${baseUrl}${path}`, { provider: 'microsoft', method: 'DELETE', headers: { ...authHeaders(session.accessToken), ...(options?.ifMatch ? { 'if-match': options.ifMatch } : {}) } });
    },
    async freeBusy(session, query: FreeBusyQuery) {
      const res = await transport.request<GraphScheduleResult>(`${baseUrl}/me/calendar/getSchedule`, { provider: 'microsoft', method: 'POST', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }, body: JSON.stringify({ schedules: query.calendarIds ?? [session.subject].filter(Boolean), startTime: { dateTime: query.from, timeZone: query.timezone ?? 'UTC' }, endTime: { dateTime: query.to, timeZone: query.timezone ?? 'UTC' }, availabilityViewInterval: 30 }) });
      return { blocks: (res.value ?? []).flatMap((schedule) => (schedule.scheduleItems ?? []).map((item) => ({ calendarId: schedule.scheduleId, start: item.start.dateTime, end: item.end.dateTime, status: item.status === 'tentative' ? 'tentative' as const : 'busy' as const, raw: item }))), raw: res };
    },
    async suggest(session, query: SuggestionQuery): Promise<MeetingSuggestion[]> {
      const res = await transport.request<GraphMeetingTimes>(`${baseUrl}/me/findMeetingTimes`, { provider: 'microsoft', method: 'POST', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }, body: JSON.stringify({ attendees: query.attendees?.map((a) => ({ emailAddress: { address: a.email, name: a.name }, type: a.type === 'optional' ? 'optional' : 'required' })), timeConstraint: { timeslots: [{ start: { dateTime: query.from, timeZone: query.timezone ?? 'UTC' }, end: { dateTime: query.to, timeZone: query.timezone ?? 'UTC' } }] }, meetingDuration: `PT${query.durationMinutes}M` }) });
      return (res.meetingTimeSuggestions ?? []).map((s) => ({ start: s.meetingTimeSlot.start.dateTime, end: s.meetingTimeSlot.end.dateTime, confidence: s.confidence, reason: res.emptySuggestionsReason, raw: s }));
    },
    async deltaSync(session, cursor, scope) {
      if (scope?.type !== 'calendar') return { cursor, upserts: [], deletes: [] };
      let url: string | undefined = cursor ?? `${baseUrl}/me/calendars/${encodeURIComponent(scope.calendarProviderId ?? scope.calendarId)}/events/delta`;
      const upserts: CalendarEvent[] = [];
      const deletes: Array<{ providerId: string; calendarProviderId?: string; raw?: unknown }> = [];
      let nextCursor = cursor;
      while (url) {
        const res: GraphList<GraphEvent> = await transport.request<GraphList<GraphEvent>>(url, { provider: 'microsoft', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) } });
        for (const item of res.value ?? []) item['@removed'] ? deletes.push({ providerId: item.id, calendarProviderId: scope.calendarId, raw: item }) : upserts.push(mapGraphEvent(item, scope.calendarId));
        url = res['@odata.nextLink'];
        nextCursor = res['@odata.deltaLink'] ?? nextCursor;
      }
      return { cursor: nextCursor, upserts, deletes };
    },
    async watch(session, scope: WatchScope, webhookConfig: WebhookConfig): Promise<SubscriptionRecord> {
      const resource = scope.type === 'calendar' ? `/me/calendars/${scope.calendarProviderId ?? scope.calendarId}/events` : scope.type === 'resource' ? scope.resource : '/me/events';
      const res = await transport.request<GraphSubscription>(`${baseUrl}/subscriptions`, { provider: 'microsoft', method: 'POST', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }, body: JSON.stringify({ changeType: webhookConfig.providerOptions?.changeType ?? 'created,updated,deleted', notificationUrl: webhookConfig.url, resource, expirationDateTime: webhookConfig.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000).toISOString(), clientState: webhookConfig.secret }) });
      return { id: res.id, provider: 'microsoft', accountId: '', resource: res.resource, status: 'active', expiresAt: res.expirationDateTime, secret: webhookConfig.secret, raw: res };
    },
    async renewWatch(session, subscriptionId) {
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const res = await transport.request<GraphSubscription>(`${baseUrl}/subscriptions/${encodeURIComponent(subscriptionId)}`, { provider: 'microsoft', method: 'PATCH', headers: { ...jsonHeaders, ...authHeaders(session.accessToken) }, body: JSON.stringify({ expirationDateTime: expiresAt }) });
      return { id: res.id, provider: 'microsoft', accountId: '', resource: res.resource, status: 'active', expiresAt: res.expirationDateTime, raw: res };
    },
    async deleteWatch(session, subscriptionId) {
      await transport.request<void>(`${baseUrl}/subscriptions/${encodeURIComponent(subscriptionId)}`, { provider: 'microsoft', method: 'DELETE', headers: { ...authHeaders(session.accessToken) } });
    },
    capabilities() {
      return caps;
    }
  };
};

export const microsoftOAuthUrl = (clientId: string, redirectUri: string, scopes = ['offline_access', 'Calendars.ReadWrite'], tenantId = 'common', state?: string): string => {
  const url = new URL(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/authorize`);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scopes.join(' '));
  if (state) url.searchParams.set('state', state);
  return url.toString();
};

type MicrosoftAuthInput = Partial<AccountSession> & { code?: string };
type GraphList<T> = { value?: T[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string };
type GraphCalendar = { id: string; name?: string; color?: string; canEdit?: boolean; canShare?: boolean; canViewPrivateItems?: boolean };
type GraphDate = { dateTime: string; timeZone?: string };
type GraphEvent = Record<string, unknown> & { id: string; subject?: string; bodyPreview?: string; location?: { displayName?: string }; start: GraphDate; end: GraphDate; isAllDay?: boolean; showAs?: string; sensitivity?: string; attendees?: Array<Record<string, unknown>>; organizer?: { emailAddress?: { address?: string; name?: string } }; recurrence?: unknown; onlineMeeting?: { joinUrl?: string }; hasAttachments?: boolean; changeKey?: string; iCalUId?: string; createdDateTime?: string; lastModifiedDateTime?: string; '@removed'?: unknown };
type GraphScheduleResult = { value?: Array<{ scheduleId: string; scheduleItems?: Array<{ status: string; start: GraphDate; end: GraphDate }> }> };
type GraphMeetingTimes = { emptySuggestionsReason?: string; meetingTimeSuggestions?: Array<{ confidence?: number; meetingTimeSlot: { start: GraphDate; end: GraphDate } }> };
type GraphSubscription = { id: string; resource: string; expirationDateTime?: string };

const mapGraphCalendar = (calendar: GraphCalendar, caps: Calendar['capabilities']): Calendar => ({
  id: calendar.id,
  accountId: '',
  providerId: calendar.id,
  name: calendar.name ?? calendar.id,
  color: calendar.color,
  primary: false,
  readOnly: calendar.canEdit === false,
  hidden: false,
  accessRole: calendar.canEdit === false ? 'reader' : 'writer',
  capabilities: caps,
  raw: calendar
});

const mapGraphEvent = (event: GraphEvent, calendarProviderId: string): CalendarEvent => ({
  id: event.id,
  accountId: '',
  calendarId: calendarProviderId,
  providerId: event.id,
  iCalUid: event.iCalUId,
  title: event.subject ?? '',
  description: event.bodyPreview,
  location: event.location?.displayName,
  start: fromGraphDate(event.start, event.isAllDay),
  end: fromGraphDate(event.end, event.isAllDay),
  allDay: event.isAllDay ?? false,
  timezone: event.start.timeZone,
  status: event.showAs === 'tentative' ? 'tentative' : 'confirmed',
  transparency: event.showAs === 'free' ? 'transparent' : 'opaque',
  visibility: event.sensitivity === 'private' ? 'private' : event.sensitivity === 'confidential' ? 'confidential' : 'default',
  attendees: event.attendees?.map((a) => {
    const email = a.emailAddress as Record<string, unknown> | undefined;
    return { email: String(email?.address ?? ''), name: email?.name as string | undefined, type: a.type as never, responseStatus: (a.status as Record<string, unknown> | undefined)?.response as never, raw: a };
  }),
  organizer: event.organizer?.emailAddress ? { email: event.organizer.emailAddress.address, name: event.organizer.emailAddress.name, raw: event.organizer } : undefined,
  recurrence: event.recurrence ? { rrule: [], rdate: [], exdate: [] } : undefined,
  conference: event.onlineMeeting?.joinUrl ? { provider: 'microsoft', url: event.onlineMeeting.joinUrl, raw: event.onlineMeeting } : undefined,
  attachments: event.hasAttachments ? [] : undefined,
  etag: event.changeKey,
  version: event.changeKey,
  createdAt: event.createdDateTime,
  updatedAt: event.lastModifiedDateTime,
  raw: event,
  extensions: { provider: 'microsoft' }
});

const fromGraphDate = (date: GraphDate, allDay?: boolean): DateTimeValue => {
  if (allDay) return { kind: 'date', value: date.dateTime.slice(0, 10) };
  return date.timeZone ? { kind: 'date-time', value: date.dateTime, timezone: date.timeZone } : { kind: 'date-time', value: date.dateTime };
};

const toGraphDate = (date?: DateTimeValue, fallbackZone = 'UTC'): GraphDate | undefined => {
  if (!date) return undefined;
  if (date.kind === 'date') return { dateTime: `${date.value}T00:00:00`, timeZone: fallbackZone };
  return { dateTime: date.value, timeZone: date.timezone ?? fallbackZone };
};

const toGraphEvent = (input: Partial<CreateEventInput | UpdateEventPatch>): Record<string, unknown> => ({
  subject: input.title,
  body: input.description ? { contentType: 'text', content: input.description } : undefined,
  location: input.location ? { displayName: input.location } : undefined,
  start: toGraphDate(input.start, input.timezone),
  end: toGraphDate(input.end, input.timezone),
  isAllDay: input.start?.kind === 'date',
  attendees: input.attendees?.map((a) => ({ emailAddress: { address: a.email, name: a.name }, type: a.type === 'optional' ? 'optional' : 'required' })),
  sensitivity: input.visibility === 'private' ? 'private' : input.visibility === 'confidential' ? 'confidential' : 'normal',
  showAs: input.transparency === 'transparent' ? 'free' : undefined,
  ...input.raw
});

const required = (value: string | undefined, message: string): string => {
  if (!value) throw sdkError({ code: 'VALIDATION_FAILED', message });
  return value;
};

const cleanSession = (session: AccountSession): AccountSession => Object.fromEntries(Object.entries(session).filter(([, value]) => value !== undefined)) as AccountSession;
