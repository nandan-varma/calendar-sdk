import { XMLParser } from 'fast-xml-parser';
import { standardProviderCapabilities } from './capabilities.js';
import { sdkError, validationFailed } from './errors.js';
import { createTransport } from './transport.js';
import type {
  AccountSession,
  Calendar,
  CalendarEvent,
  CalendarProviderAdapter,
  CreateEventInput,
  DateTimeValue,
  DeleteOptions,
  FreeBusyQuery,
  ListEventsQuery,
  SyncResult,
  UpdateEventPatch
} from './types.js';

export interface CalDavProviderOptions {
  baseUrl?: string;
  principalUrl?: string;
  calendarHomeSetUrl?: string;
  preset?: 'icloud' | 'generic';
  fetch?: typeof fetch;
  headers?: HeadersInit;
}

export const caldavProvider = (options: CalDavProviderOptions = {}): CalendarProviderAdapter => {
  const transport = createTransport({ fetch: options.fetch });
  const caps = standardProviderCapabilities({ sync: { incremental: true }, availability: { freeBusy: true } });

  const request = async <T>(session: AccountSession, url: string, init: RequestInit & { method: string }): Promise<T> => transport.request<T>(absolute(url, options.baseUrl), {
    provider: 'caldav',
    ...init,
    headers: { authorization: authHeader(session), depth: '1', ...options.headers, ...init.headers }
  });

  return {
    key: 'caldav',
    async authenticate(input) {
      const auth = input as CalDavAuthInput;
      if (!auth.baseUrl && !options.baseUrl) throw validationFailed('CalDAV baseUrl is required.');
      if (!auth.username && !auth.accessToken) throw sdkError({ code: 'AUTH_REQUIRED', message: 'CalDAV username/password or bearer accessToken is required.' });
      return cleanSession({ accessToken: auth.accessToken, subject: auth.subject ?? auth.username, providerContext: { username: auth.username, password: auth.password, baseUrl: auth.baseUrl ?? options.baseUrl, calendarHomeSetUrl: auth.calendarHomeSetUrl ?? options.calendarHomeSetUrl, preset: options.preset ?? 'generic' } });
    },
    async refreshSession(session) {
      return session;
    },
    async *listCalendars(session) {
      const home = String(session.providerContext?.calendarHomeSetUrl ?? options.calendarHomeSetUrl ?? options.baseUrl ?? session.providerContext?.baseUrl);
      const xml = await request<string>(session, home, { method: 'PROPFIND', headers: { depth: '1', 'content-type': 'application/xml' }, body: calendarPropfindBody });
      for (const calendar of parseCalendars(xml, home, caps)) yield calendar;
    },
    async getCalendar(session, calendarProviderId) {
      const xml = await request<string>(session, calendarProviderId, { method: 'PROPFIND', headers: { depth: '0', 'content-type': 'application/xml' }, body: calendarPropfindBody });
      return parseCalendars(xml, calendarProviderId, caps)[0] ?? missingCalendar(calendarProviderId, caps);
    },
    async *listEvents(session, calendarProviderId, query?: ListEventsQuery) {
      const xml = await request<string>(session, calendarProviderId, { method: 'REPORT', headers: { depth: '1', 'content-type': 'application/xml' }, body: calendarQueryBody(query) });
      for (const event of parseCalendarData(xml, calendarProviderId, session)) yield event;
    },
    async getEvent(session, eventProviderId, calendarProviderId = '') {
      const ics = await request<string>(session, joinUrl(calendarProviderId, eventProviderId), { method: 'GET' });
      return parseIcsEvent(ics, calendarProviderId, eventProviderId, session);
    },
    async createEvent(session, calendarProviderId, input: CreateEventInput) {
      const uid = input.raw?.uid as string | undefined ?? crypto.randomUUID();
      const href = joinUrl(calendarProviderId, `${uid}.ics`);
      const ics = toIcs(uid, input);
      await request<void>(session, href, { method: 'PUT', headers: { 'content-type': 'text/calendar; charset=utf-8' }, body: ics });
      return parseIcsEvent(ics, calendarProviderId, `${uid}.ics`, session);
    },
    async updateEvent(session, eventProviderId, patch: UpdateEventPatch, calendarProviderId = '') {
      const previous = await this.getEvent?.(session, eventProviderId, calendarProviderId);
      if (!previous) throw sdkError({ code: 'NOT_FOUND', message: 'CalDAV event was not found.' });
      const merged: CreateEventInput = { title: patch.title ?? previous.title, description: patch.description ?? previous.description, location: patch.location ?? previous.location, start: patch.start ?? previous.start, end: patch.end ?? previous.end, timezone: patch.timezone ?? previous.timezone, attendees: patch.attendees ?? previous.attendees, recurrence: patch.recurrence ?? previous.recurrence, raw: patch.raw };
      const ics = toIcs(previous.iCalUid ?? eventProviderId.replace(/\.ics$/, ''), merged);
      await request<void>(session, joinUrl(calendarProviderId, eventProviderId), { method: 'PUT', headers: { 'content-type': 'text/calendar; charset=utf-8', ...(previous.etag ? { 'if-match': previous.etag } : {}) }, body: ics });
      return parseIcsEvent(ics, calendarProviderId, eventProviderId, session);
    },
    async deleteEvent(session, eventProviderId, options?: DeleteOptions, calendarProviderId = '') {
      await request<void>(session, joinUrl(calendarProviderId, eventProviderId), { method: 'DELETE', headers: options?.ifMatch ? { 'if-match': options.ifMatch } : {} });
    },
    async freeBusy(_session, _query: FreeBusyQuery) {
      throw sdkError({ code: 'CAPABILITY_UNSUPPORTED', message: 'CalDAV free/busy varies by server and is not enabled by this adapter configuration.' });
    },
    async deltaSync(session, cursor, scope): Promise<SyncResult> {
      if (scope?.type !== 'calendar') return { cursor, upserts: [], deletes: [] };
      const xml = await request<string>(session, scope.calendarProviderId ?? scope.calendarId, { method: 'REPORT', headers: { depth: '1', 'content-type': 'application/xml' }, body: syncCollectionBody(cursor) });
      const events = parseCalendarData(xml, scope.calendarProviderId ?? scope.calendarId, session);
      return { cursor: parseSyncToken(xml) ?? cursor, upserts: events, deletes: [] };
    },
    capabilities() {
      return caps;
    }
  };
};

export const appleICloudCalDavPreset = (baseUrl = 'https://caldav.icloud.com'): CalDavProviderOptions => ({ preset: 'icloud', baseUrl });

type CalDavAuthInput = Partial<AccountSession> & { username?: string; password?: string; baseUrl?: string; calendarHomeSetUrl?: string };

const calendarPropfindBody = `<?xml version="1.0" encoding="utf-8" ?><d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:displayname/><d:resourcetype/><c:calendar-description/><c:calendar-timezone/><d:current-user-privilege-set/><d:getctag/><d:sync-token/></d:prop></d:propfind>`;

const calendarQueryBody = (query?: ListEventsQuery): string => `<?xml version="1.0" encoding="utf-8" ?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">${query?.from && query.to ? `<c:time-range start="${compactDate(query.from)}" end="${compactDate(query.to)}"/>` : ''}</c:comp-filter></c:comp-filter></c:calendar-query>`;

const syncCollectionBody = (token?: string): string => `<?xml version="1.0" encoding="utf-8" ?><d:sync-collection xmlns:d="DAV:"><d:sync-token>${escapeXml(token ?? '')}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/><c:calendar-data xmlns:c="urn:ietf:params:xml:ns:caldav"/></d:prop></d:sync-collection>`;

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true });

const parseSyncToken = (xml: string): string | undefined => {
  const parsed = parser.parse(xml) as Record<string, unknown>;
  const syncToken = (parsed.multistatus as Record<string, unknown> | undefined)?.syncToken;
  return typeof syncToken === 'string' ? syncToken : undefined;
};

const parseCalendars = (xml: string, home: string, caps: Calendar['capabilities']): Calendar[] => responses(xml).filter((res) => JSON.stringify(res).includes('calendar')).map((res) => {
  const href = stringValue(res.href) ?? home;
  const prop = firstProp(res);
  return {
    id: href,
    accountId: '',
    providerId: absolute(href, home),
    name: stringValue(prop.displayname) ?? href,
    description: stringValue(prop['calendar-description']),
    timezone: stringValue(prop['calendar-timezone']),
    primary: false,
    readOnly: false,
    hidden: false,
    accessRole: 'unknown',
    capabilities: caps,
    raw: res
  };
});

const parseCalendarData = (xml: string, calendarProviderId: string, session: AccountSession): CalendarEvent[] => responses(xml).flatMap((res) => {
  const prop = firstProp(res);
  const ics = stringValue(prop['calendar-data']);
  const href = stringValue(res.href) ?? '';
  return ics ? [parseIcsEvent(ics, calendarProviderId, href.split('/').filter(Boolean).at(-1) ?? href, session, stringValue(prop.getetag))] : [];
});

const parseIcsEvent = (ics: string, calendarProviderId: string, providerId: string, session: AccountSession, etag?: string): CalendarEvent => {
  const fields = parseIcsFields(ics);
  const start = parseIcsDate(fields.DTSTART ?? '');
  const end = parseIcsDate(fields.DTEND ?? fields.DUE ?? fields.DTSTART ?? '');
  return {
    id: providerId,
    accountId: '',
    calendarId: calendarProviderId,
    providerId,
    iCalUid: fields.UID,
    title: fields.SUMMARY ?? '',
    description: fields.DESCRIPTION,
    location: fields.LOCATION,
    start,
    end,
    allDay: start.kind === 'date',
    timezone: start.kind === 'date-time' ? start.timezone : undefined,
    status: fields.STATUS === 'CANCELLED' ? 'cancelled' : fields.STATUS === 'TENTATIVE' ? 'tentative' : 'confirmed',
    recurrence: fields.RRULE ? { rrule: [fields.RRULE] } : undefined,
    attendees: Object.entries(fields).filter(([key]) => key.startsWith('ATTENDEE')).map(([, value]) => ({ email: value.replace(/^mailto:/i, '') })),
    etag,
    raw: ics,
    extensions: { provider: 'caldav', subject: session.subject }
  };
};

const toIcs = (uid: string, input: CreateEventInput): string => [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//calendar-sdk//EN',
  'BEGIN:VEVENT',
  `UID:${escapeIcs(uid)}`,
  `DTSTAMP:${compactDate(new Date().toISOString())}`,
  `SUMMARY:${escapeIcs(input.title)}`,
  input.description ? `DESCRIPTION:${escapeIcs(input.description)}` : '',
  input.location ? `LOCATION:${escapeIcs(input.location)}` : '',
  `DTSTART${icsDateSuffix(input.start)}:${formatIcsDate(input.start)}`,
  `DTEND${icsDateSuffix(input.end)}:${formatIcsDate(input.end)}`,
  ...(input.recurrence?.rrule ?? []).map((rule) => `RRULE:${rule}`),
  ...(input.attendees ?? []).map((a) => `ATTENDEE;CN=${escapeIcs(a.name ?? a.email)}:mailto:${a.email}`),
  'END:VEVENT',
  'END:VCALENDAR'
].filter(Boolean).join('\r\n');

const parseIcsFields = (ics: string): Record<string, string> => Object.fromEntries(ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).map((line) => {
  const index = line.indexOf(':');
  if (index < 0) return ['', ''];
  return [line.slice(0, index).split(';')[0]!, unescapeIcs(line.slice(index + 1))];
}).filter(([key]) => key));

const parseIcsDate = (value: string): DateTimeValue => /^\d{8}$/.test(value) ? { kind: 'date', value: `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` } : { kind: 'date-time', value: value.endsWith('Z') ? value.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z') : value };

const formatIcsDate = (value: DateTimeValue): string => value.kind === 'date' ? value.value.replaceAll('-', '') : compactDate(value.value);
const icsDateSuffix = (value: DateTimeValue): string => value.kind === 'date' ? ';VALUE=DATE' : value.timezone ? `;TZID=${value.timezone}` : '';
const compactDate = (value: string): string => value.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const escapeIcs = (value: string): string => value.replaceAll('\\', '\\\\').replaceAll(';', '\\;').replaceAll(',', '\\,').replaceAll('\n', '\\n');
const unescapeIcs = (value: string): string => value.replaceAll('\\n', '\n').replaceAll('\\,', ',').replaceAll('\\;', ';').replaceAll('\\\\', '\\');
const escapeXml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const responses = (xml: string): Array<Record<string, unknown>> => {
  const parsed = parser.parse(xml) as Record<string, unknown>;
  const response = ((parsed.multistatus as Record<string, unknown> | undefined)?.response ?? []) as unknown;
  return Array.isArray(response) ? response as Array<Record<string, unknown>> : [response as Record<string, unknown>].filter(Boolean);
};

const firstProp = (response: Record<string, unknown>): Record<string, unknown> => {
  const propstat = response.propstat as Record<string, unknown> | Array<Record<string, unknown>> | undefined;
  const first = Array.isArray(propstat) ? propstat[0] : propstat;
  return (first?.prop as Record<string, unknown> | undefined) ?? {};
};

const stringValue = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined;
const joinUrl = (base: string, path: string): string => `${base.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
const absolute = (url: string, base?: string): string => new URL(url, base).toString();

const authHeader = (session: AccountSession): string => {
  if (session.accessToken) return `Bearer ${session.accessToken}`;
  const username = session.providerContext?.username;
  const password = session.providerContext?.password;
  if (typeof username === 'string' && typeof password === 'string') return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  throw sdkError({ code: 'AUTH_REQUIRED', message: 'CalDAV credentials are missing.' });
};

const missingCalendar = (id: string, caps: Calendar['capabilities']): Calendar => ({ id, accountId: '', providerId: id, name: id, primary: false, readOnly: false, hidden: false, capabilities: caps });
const cleanSession = (session: AccountSession): AccountSession => Object.fromEntries(Object.entries(session).filter(([, value]) => value !== undefined)) as AccountSession;
