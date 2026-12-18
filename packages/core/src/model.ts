/**
 * Provider-agnostic calendar models shared by every calendar-sdk provider.
 */

/** Returns (or resolves to) an OAuth access token. Called once per HTTP request. */
export type TokenProvider = () => string | Promise<string>;

/** A date with no time component, formatted as `YYYY-MM-DD`. */
export interface EventDate {
  /** Local calendar date in `YYYY-MM-DD` form. */
  date: string;
  dateTime?: never;
  timeZone?: never;
}

/** A timed value in RFC 3339 form with an optional IANA time zone name. */
export interface EventDateTimeValue {
  /** RFC 3339 timestamp, including a UTC offset or `Z`. */
  dateTime: string;
  /** IANA time zone name (e.g. `America/New_York`) when the provider reports one. */
  timeZone?: string;
  date?: never;
}

/**
 * The start or end of an event: either a date-only value for all-day events or a timed
 * RFC 3339 value. All-day ends are **exclusive** (the day after the last day of the event),
 * matching RFC 5545 and Google Calendar.
 */
export type EventDateTime = EventDate | EventDateTimeValue;

/** True when `value` is an all-day date value. */
export function isAllDay(value: EventDateTime): value is EventDate {
  return typeof (value as EventDate).date === 'string';
}

/**
 * Converts an {@link EventDateTime} to a JavaScript `Date`.
 *
 * Timed values are parsed from their RFC 3339 string. All-day values resolve to midnight UTC
 * on that calendar date so the result never depends on the machine's local time zone.
 */
export function toDate(value: EventDateTime): Date {
  if (isAllDay(value)) {
    return new Date(`${value.date}T00:00:00.000Z`);
  }
  return new Date(value.dateTime);
}

/** Access level the authenticated user has on a calendar. */
export type CalendarAccessRole = 'owner' | 'writer' | 'reader' | 'freeBusyReader' | 'none';

/** A calendar collection returned by a provider. */
export interface Calendar {
  /** Provider calendar id, valid for every other call against this calendar. */
  id: string;
  /** Display name. Empty string when the provider did not supply one. */
  name: string;
  description?: string;
  /** IANA time zone of the calendar, when known. */
  timeZone?: string;
  /** Display colour reported by the provider (Google `backgroundColor`). */
  color?: string;
  /** True for the user's primary calendar. */
  primary: boolean;
  accessRole: CalendarAccessRole;
  /** True when the calendar is hidden from the provider's calendar list. */
  hidden: boolean;
  /** True when the access role does not allow writing events. */
  readOnly: boolean;
  /** Unmodified provider payload. */
  raw: unknown;
}

/** Whether the user has accepted, declined or not yet answered an invitation. */
export type AttendeeStatus = 'accepted' | 'tentative' | 'declined' | 'needsAction';

/** A person or resource invited to an event. */
export interface Attendee {
  email: string;
  displayName?: string;
  responseStatus: AttendeeStatus;
  /** True when this attendee is the organizer listed among attendees. */
  organizer?: boolean;
  /** True when this attendee is the authenticated user. */
  self?: boolean;
  /** True for optional attendees. */
  optional?: boolean;
  resource?: boolean;
  comment?: string;
  additionalGuests?: number;
}

/** The organizer of an event, taken from the provider's top-level organizer field. */
export interface Organizer {
  email: string;
  displayName?: string;
  /** True when the organizer is the authenticated user. */
  self?: boolean;
}

/** Confirmation state of an event. */
export type EventStatus = 'confirmed' | 'tentative' | 'cancelled';

/** Whether the event blocks time on the calendar. */
export type EventTransparency = 'opaque' | 'transparent';

/** Visibility audience of an event. */
export type EventVisibility = 'default' | 'public' | 'private';

/** One connection option for a conference attached to an event. */
export interface ConferenceEntryPoint {
  /** Kind of entry point, e.g. `video`, `phone`, `sip` or `more`. */
  entryPointType: string;
  uri: string;
  label?: string;
  password?: string;
  pin?: string;
}

/** Conference information returned by a provider. */
export interface ConferenceData {
  /** Provider conference id, when assigned. */
  conferenceId?: string;
  /** Provider solution key, e.g. `hangoutsMeet`. */
  solution?: string;
  /** Human readable solution name, e.g. `Google Meet`. */
  name?: string;
  entryPoints: ConferenceEntryPoint[];
}

/** Request to create a conference link when creating or updating an event. */
export interface EventConferenceInput {
  /** Provider solution key; defaults to `hangoutsMeet` on Google. */
  solution?: string;
}

/** A file attached to an event. */
export interface Attachment {
  fileId?: string;
  fileUrl?: string;
  /** Provider title, or empty string when not supplied. */
  title: string;
  mimeType?: string;
  iconUrl?: string;
}

/** A file to attach when creating or updating an event. */
export interface EventAttachmentInput {
  fileUrl: string;
  title?: string;
  mimeType?: string;
}

/** A calendar event in canonical form. */
export interface Event {
  /** Provider event id, scoped to `calendarId`. */
  id: string;
  /** Calendar id the event belongs to. */
  calendarId: string;
  iCalUid?: string;
  /** Event summary exactly as reported by the provider, or `''` when absent. */
  title: string;
  description?: string;
  location?: string;
  /** Start; all-day values use `date`. */
  start: EventDateTime;
  /** Exclusive end; all-day values use `date`. */
  end: EventDateTime;
  /** True when `start` is a date-only value. */
  allDay: boolean;
  status: EventStatus;
  transparency: EventTransparency;
  visibility: EventVisibility;
  attendees: Attendee[];
  /** Top-level organizer reported by the provider, never inferred from attendees. */
  organizer?: Organizer;
  /** Link to open the event in the provider's web UI, when available. */
  htmlLink?: string;
  /** Id of the master recurring event, for instances and exceptions. */
  recurringEventId?: string;
  /** True when this is not an instance of a recurring event. */
  recurrenceMaster: boolean;
  /** Raw RFC 5545 recurrence lines as reported by the provider (e.g. `RRULE:...`). */
  recurrence?: string[];
  conference?: ConferenceData;
  attachments: Attachment[];
  etag?: string;
  createdAt?: Date;
  updatedAt?: Date;
  /** Unmodified provider payload. */
  raw: unknown;
}

/** Input for an attendee when creating or updating an event. */
export interface AttendeeInput {
  email: string;
  displayName?: string;
  optional?: boolean;
  comment?: string;
  additionalGuests?: number;
}

/** Fields accepted when creating an event. */
export interface CreateEventInput {
  /** Event summary. */
  title: string;
  description?: string;
  location?: string;
  start: EventDateTime;
  /** Exclusive end. */
  end: EventDateTime;
  status?: EventStatus;
  transparency?: EventTransparency;
  visibility?: EventVisibility;
  attendees?: AttendeeInput[];
  /** RFC 5545 recurrence lines, e.g. `['RRULE:FREQ=WEEKLY;BYDAY=MO']`. */
  recurrence?: string[];
  /** Create a conference link for the event, when the provider supports it. */
  conference?: EventConferenceInput;
  /** Attach files to the event, when the provider supports it. */
  attachments?: EventAttachmentInput[];
}

/**
 * Fields accepted when updating an event. Only supplied fields are sent to the provider.
 * Set `recurrence` to `null` to remove an existing recurrence rule.
 */
export interface UpdateEventInput {
  title?: string;
  description?: string;
  location?: string;
  start?: EventDateTime;
  end?: EventDateTime;
  status?: EventStatus;
  transparency?: EventTransparency;
  visibility?: EventVisibility;
  attendees?: AttendeeInput[];
  recurrence?: string[] | null;
  conference?: EventConferenceInput;
  attachments?: EventAttachmentInput[];
}

/** Per-request controls shared by every provider method. */
export interface RequestOptions {
  /** Abort the request (and any retries) when this signal fires. */
  signal?: AbortSignal;
  /** Per-request timeout in milliseconds. Defaults to 30 000. */
  timeoutMs?: number;
}

/** Query accepted by `calendars.list()` and `calendars.iterate()`. */
export interface ListCalendarsQuery extends RequestOptions {
  /** Opaque cursor returned as `nextPageToken` by a previous page. */
  pageToken?: string;
  /** Maximum number of calendars to return in this page. */
  limit?: number;
  /** Include calendars hidden from the provider's calendar list. */
  showHidden?: boolean;
  /** Include calendars marked as deleted, where the provider supports it. */
  showDeleted?: boolean;
}

/** Query accepted by `events.list()` and `events.iterate()`. */
export interface ListEventsQuery extends RequestOptions {
  /** Opaque cursor returned as `nextPageToken` by a previous page. */
  pageToken?: string;
  /** Maximum number of events to return in this page. */
  limit?: number;
  /** Lower bound for event end times. */
  timeMin?: Date | string;
  /** Upper bound for event start times. */
  timeMax?: Date | string;
  /** Expand recurring events into instances, where supported. */
  singleEvents?: boolean;
  /** Sort order; `startTime` requires `singleEvents` on Google. */
  orderBy?: 'startTime' | 'updated';
  /** Free-text search query. */
  q?: string;
  /** Include cancelled events. */
  showDeleted?: boolean;
  /** IANA time zone used to format returned times, where supported. */
  timeZone?: string;
}

/** Controls for automatically following pagination while iterating. */
export interface IterateOptions {
  /** Stop after yielding this many items. */
  maxItems?: number;
  /** Stop after fetching this many pages. */
  maxPages?: number;
  /** Abort iteration before the next request or yield. */
  signal?: AbortSignal;
}

/** Options for event writes that affect side effects such as notifications. */
export interface EventOptions extends RequestOptions {
  /** Who receives update emails. Google: `all`, `externalOnly` or `none`. */
  sendUpdates?: 'all' | 'externalOnly' | 'none';
  /** Provider conference-data version; defaults to 1 when `conference` is supplied. */
  conferenceDataVersion?: number;
}
