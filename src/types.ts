export type ProviderKey = 'google' | 'microsoft' | 'caldav' | string;

export interface ProviderRef {
  provider: string;
  accountId: string;
  calendarId?: string;
  resourceId: string;
}

export interface CalendarAccount {
  id: string;
  provider: string;
  displayName?: string;
  email?: string;
  status: 'active' | 'reauthorization_required' | 'disabled' | 'error';
  capabilities: CapabilityMap;
  createdAt: string;
  updatedAt: string;
  raw?: unknown;
  extensions?: Record<string, unknown>;
}

export interface Calendar {
  id: string;
  accountId: string;
  providerId: string;
  name: string;
  description?: string;
  timezone?: string;
  color?: string;
  primary: boolean;
  readOnly: boolean;
  hidden: boolean;
  accessRole?: 'owner' | 'writer' | 'reader' | 'freeBusyReader' | 'delegate' | 'unknown';
  capabilities: CalendarCapabilityMap;
  raw?: unknown;
  extensions?: Record<string, unknown>;
}

export interface CalendarEvent {
  id: string;
  accountId: string;
  calendarId: string;
  providerId: string;
  iCalUid?: string;
  title: string;
  description?: string;
  location?: string;
  start: DateTimeValue;
  end: DateTimeValue;
  allDay: boolean;
  timezone?: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  transparency?: 'opaque' | 'transparent';
  visibility?: 'default' | 'public' | 'private' | 'confidential';
  attendees?: Attendee[];
  organizer?: Organizer;
  reminders?: ReminderConfig;
  recurrence?: RecurrenceSet;
  recurrenceMaster?: boolean;
  recurringEventId?: string;
  occurrenceId?: string;
  exceptions?: EventException[];
  conference?: ConferenceData;
  attachments?: Attachment[];
  etag?: string;
  version?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string;
  raw?: unknown;
  extensions?: Record<string, unknown>;
}

export type DateTimeValue =
  | { kind: 'date-time'; value: string; timezone?: string }
  | { kind: 'date'; value: string };

export interface Attendee {
  email: string;
  name?: string;
  optional?: boolean;
  responseStatus?: 'needsAction' | 'accepted' | 'declined' | 'tentative' | 'delegated';
  type?: 'required' | 'optional' | 'resource';
  raw?: unknown;
}

export interface Organizer {
  email?: string;
  name?: string;
  self?: boolean;
  raw?: unknown;
}

export interface ReminderConfig {
  useDefault?: boolean;
  overrides?: Array<{ method: 'email' | 'popup' | 'sms' | string; minutesBefore: number }>;
  raw?: unknown;
}

export interface RecurrenceSet {
  rrule?: string[];
  rdate?: string[];
  exdate?: string[];
  until?: string;
  count?: number;
}

export interface EventException {
  occurrenceId: string;
  changes: Partial<CalendarEvent>;
  status?: 'confirmed' | 'cancelled';
}

export interface ConferenceData {
  provider?: string;
  url?: string;
  meetingId?: string;
  phoneNumbers?: string[];
  raw?: unknown;
}

export interface ConferenceRequest {
  type?: 'video' | 'phone' | string;
  requestId?: string;
  providerOptions?: Record<string, unknown>;
}

export interface Attachment {
  id?: string;
  url: string;
  title?: string;
  mimeType?: string;
  size?: number;
  raw?: unknown;
}

export interface CapabilityMap {
  calendars: { list: boolean; create: boolean; update: boolean; delete: boolean; share: boolean };
  events: {
    list: boolean;
    create: boolean;
    update: boolean;
    delete: boolean;
    move: boolean;
    duplicate: boolean;
    attachments: boolean;
    conferenceData: boolean;
  };
  sync: { incremental: boolean; webhook: boolean; polling: boolean };
  availability: { freeBusy: boolean; suggestedTimes: boolean };
}

export type CalendarCapabilityMap = CapabilityMap;

export interface AccountSession {
  accessToken?: string;
  refreshToken?: string;
  expiry?: string;
  tenantId?: string;
  subject?: string;
  scopes?: string[];
  providerContext?: Record<string, unknown>;
}

export interface ListCalendarsQuery {
  includeHidden?: boolean;
  pageSize?: number;
  pageToken?: string;
}

export interface ListEventsQuery {
  from?: string;
  to?: string;
  timezone?: string;
  includeDeleted?: boolean;
  includeHiddenInvitations?: boolean;
  expandRecurring?: boolean;
  pageSize?: number;
  pageToken?: string;
  syncToken?: string;
  providerOptions?: Record<string, unknown>;
}

export interface CreateEventInput {
  title: string;
  description?: string;
  location?: string;
  start: DateTimeValue;
  end: DateTimeValue;
  timezone?: string;
  attendees?: Attendee[];
  reminders?: ReminderConfig;
  recurrence?: RecurrenceSet;
  attachments?: Attachment[];
  conference?: ConferenceRequest;
  visibility?: 'default' | 'public' | 'private' | 'confidential';
  transparency?: 'opaque' | 'transparent';
  raw?: Record<string, unknown>;
  providerOptions?: Record<string, unknown>;
}

export type UpdateEventPatch = Partial<Omit<CreateEventInput, 'title' | 'raw'>> & {
  title?: string;
  raw?: Record<string, unknown>;
};

export interface DeleteOptions {
  sendUpdates?: 'all' | 'externalOnly' | 'none';
  ifMatch?: string;
  providerOptions?: Record<string, unknown>;
}

export interface FreeBusyQuery {
  from: string;
  to: string;
  timezone?: string;
  calendarIds?: string[];
  providerOptions?: Record<string, unknown>;
}

export interface BusyBlock {
  calendarId?: string;
  start: string;
  end: string;
  status: 'busy' | 'tentative' | 'free' | 'unknown';
  raw?: unknown;
}

export interface FreeBusyResult {
  blocks: BusyBlock[];
  raw?: unknown;
}

export interface SuggestionQuery extends FreeBusyQuery {
  durationMinutes: number;
  attendees?: Attendee[];
}

export interface MeetingSuggestion {
  start: string;
  end: string;
  confidence?: number;
  reason?: string;
  raw?: unknown;
}

export interface SyncCursor {
  id: string;
  provider: string;
  accountId: string;
  scope: WatchScope;
  token?: string;
  queryShape?: object;
  expiresAt?: string;
  lastSyncedAt: string;
  status: 'active' | 'expired' | 'invalid' | 'resync_required';
}

export interface SyncResult {
  cursor?: string;
  upserts: CalendarEvent[];
  deletes: Array<{ providerId: string; calendarProviderId?: string; raw?: unknown }>;
  raw?: unknown;
}

export type SyncState =
  | { state: 'idle' }
  | { state: 'full-sync-running' }
  | { state: 'incremental-sync-running' }
  | { state: 'resync-required'; reason: string }
  | { state: 'subscription-renewal-required' }
  | { state: 'error'; error: CalendarSdkError };

export type WatchScope =
  | { type: 'account' }
  | { type: 'calendar'; calendarId: string; calendarProviderId?: string }
  | { type: 'resource'; resource: string };

export interface WebhookConfig {
  url: string;
  secret?: string;
  expiresAt?: string;
  providerOptions?: Record<string, unknown>;
}

export interface SubscriptionRecord {
  id: string;
  provider: string;
  accountId: string;
  resource: string;
  status: 'active' | 'expiring' | 'expired' | 'deleted' | 'error';
  expiresAt?: string;
  secret?: string;
  raw?: unknown;
  extensions?: Record<string, unknown>;
}

export type CalendarSdkErrorCode =
  | 'AUTH_REQUIRED'
  | 'AUTH_EXPIRED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'CAPABILITY_UNSUPPORTED'
  | 'VALIDATION_FAILED'
  | 'SYNC_CURSOR_EXPIRED'
  | 'SUBSCRIPTION_EXPIRED'
  | 'NETWORK_ERROR'
  | 'PROVIDER_ERROR';

export interface CalendarSdkError {
  code: CalendarSdkErrorCode;
  message: string;
  provider?: string;
  httpStatus?: number;
  providerCode?: string;
  requestId?: string;
  retryable?: boolean;
  remediation?: string;
  cause?: unknown;
  raw?: unknown;
}

export interface CalendarProviderAdapter {
  key: string;
  authenticate(input: unknown): Promise<AccountSession>;
  refreshSession(session: AccountSession): Promise<AccountSession>;
  listCalendars(session: AccountSession, query?: ListCalendarsQuery): AsyncIterable<Calendar>;
  getCalendar(session: AccountSession, calendarProviderId: string): Promise<Calendar>;
  createCalendar?(session: AccountSession, input: { name: string; timezone?: string; raw?: Record<string, unknown> }): Promise<Calendar>;
  updateCalendar?(session: AccountSession, calendarProviderId: string, patch: Partial<Calendar>): Promise<Calendar>;
  deleteCalendar?(session: AccountSession, calendarProviderId: string): Promise<void>;
  shareCalendar?(session: AccountSession, calendarProviderId: string, options: Record<string, unknown>): Promise<void>;
  listEvents(session: AccountSession, calendarProviderId: string, query?: ListEventsQuery): AsyncIterable<CalendarEvent>;
  getEvent?(session: AccountSession, eventProviderId: string, calendarProviderId?: string): Promise<CalendarEvent>;
  createEvent(session: AccountSession, calendarProviderId: string, input: CreateEventInput): Promise<CalendarEvent>;
  updateEvent(session: AccountSession, eventProviderId: string, patch: UpdateEventPatch, calendarProviderId?: string): Promise<CalendarEvent>;
  deleteEvent(session: AccountSession, eventProviderId: string, options?: DeleteOptions, calendarProviderId?: string): Promise<void>;
  moveEvent?(session: AccountSession, eventProviderId: string, targetCalendarProviderId: string, sourceCalendarProviderId?: string): Promise<CalendarEvent>;
  duplicateEvent?(session: AccountSession, eventProviderId: string, targetCalendarProviderId: string, sourceCalendarProviderId?: string): Promise<CalendarEvent>;
  freeBusy?(session: AccountSession, query: FreeBusyQuery): Promise<FreeBusyResult>;
  suggest?(session: AccountSession, query: SuggestionQuery): Promise<MeetingSuggestion[]>;
  deltaSync?(session: AccountSession, cursor?: string, scope?: WatchScope, queryShape?: object): Promise<SyncResult>;
  watch?(session: AccountSession, scope: WatchScope, webhookConfig: WebhookConfig): Promise<SubscriptionRecord>;
  renewWatch?(session: AccountSession, subscriptionId: string): Promise<SubscriptionRecord>;
  deleteWatch?(session: AccountSession, subscriptionId: string): Promise<void>;
  mapError?(error: unknown): CalendarSdkError;
  capabilities(session: AccountSession): CapabilityMap;
}

export interface CalendarStorage {
  accounts: EntityStore<CalendarAccount>;
  sessions: KeyValueStore<AccountSession>;
  calendars: EntityStore<Calendar>;
  events: EntityStore<CalendarEvent>;
  sync: SyncStore;
  subscriptions: EntityStore<SubscriptionRecord>;
  mappings: MappingStore;
}

export interface EntityStore<T extends { id: string }> {
  get(id: string): Promise<T | undefined>;
  list(filter?: (value: T) => boolean): Promise<T[]>;
  put(value: T): Promise<T>;
  delete(id: string): Promise<void>;
}

export interface KeyValueStore<T> {
  get(key: string): Promise<T | undefined>;
  put(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface SyncStore extends EntityStore<SyncCursor> {
  putAtomic(previous: SyncCursor | undefined, next: SyncCursor): Promise<SyncCursor>;
}

export interface MappingStore {
  get(provider: string, accountId: string, kind: 'calendar' | 'event', providerId: string): Promise<string | undefined>;
  put(provider: string, accountId: string, kind: 'calendar' | 'event', providerId: string, sdkId: string): Promise<void>;
  delete(provider: string, accountId: string, kind: 'calendar' | 'event', providerId: string): Promise<void>;
}

export interface CalendarSdkOptions {
  storage: CalendarStorage;
  providers: CalendarProviderAdapter[];
}

export interface CalendarSdk {
  accounts: {
    connect(providerKey: string, authInput: unknown): Promise<CalendarAccount>;
    list(): Promise<CalendarAccount[]>;
    get(accountId: string): Promise<CalendarAccount>;
    refresh(accountId: string): Promise<CalendarAccount>;
    disconnect(accountId: string): Promise<void>;
  };
  calendars: {
    list(accountId: string, query?: ListCalendarsQuery): Promise<Calendar[]>;
    get(calendarId: string): Promise<Calendar>;
    create(accountId: string, input: { name: string; timezone?: string; raw?: Record<string, unknown> }): Promise<Calendar>;
    update(calendarId: string, patch: Partial<Calendar>): Promise<Calendar>;
    delete(calendarId: string): Promise<void>;
    share(calendarId: string, options: Record<string, unknown>): Promise<void>;
  };
  events: {
    list(calendarId: string, query?: ListEventsQuery): Promise<CalendarEvent[]>;
    get(eventId: string): Promise<CalendarEvent>;
    create(calendarId: string, input: CreateEventInput): Promise<CalendarEvent>;
    update(eventId: string, patch: UpdateEventPatch): Promise<CalendarEvent>;
    delete(eventId: string, options?: DeleteOptions): Promise<void>;
    move(eventId: string, targetCalendarId: string): Promise<CalendarEvent>;
    duplicate(eventId: string, targetCalendarId: string): Promise<CalendarEvent>;
  };
  availability: {
    freeBusy(accountId: string, query: FreeBusyQuery): Promise<FreeBusyResult>;
    suggest(accountId: string, query: SuggestionQuery): Promise<MeetingSuggestion[]>;
  };
  sync: {
    full(accountId: string, options?: { scope?: WatchScope; query?: ListEventsQuery }): Promise<SyncCursor>;
    incremental(accountId: string, cursorId: string): Promise<SyncCursor>;
    reconcile(accountId: string, scope: WatchScope): Promise<SyncCursor>;
  };
  subscriptions: {
    create(accountId: string, scope: WatchScope, webhookConfig: WebhookConfig): Promise<SubscriptionRecord>;
    renew(subscriptionId: string): Promise<SubscriptionRecord>;
    delete(subscriptionId: string): Promise<void>;
    list(accountId: string): Promise<SubscriptionRecord[]>;
  };
}
