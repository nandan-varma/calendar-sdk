import type {
  Attendee,
  AttendeeStatus,
  Calendar,
  Event,
  EventDateTime,
  EventDateTimeValue,
  EventStatus,
  EventVisibility,
} from '@calendar-sdk/core';
import { ProviderError } from '@calendar-sdk/core';
import type {
  GraphAttendee,
  GraphCalendar,
  GraphDateTime,
  GraphEvent,
  GraphRecurrence,
  GraphRecurrencePattern,
  GraphRecurrenceRange,
} from './types.js';

/** Maps a Graph calendar resource into the canonical Calendar model. */
export function mapMicrosoftCalendar(calendar: GraphCalendar): Calendar {
  const mapped: Calendar = {
    id: calendar.id,
    name: typeof calendar.name === 'string' ? calendar.name : '',
    primary: calendar.isDefaultCalendar === true,
    accessRole: calendar.canEdit === false ? 'reader' : 'owner',
    hidden: false,
    readOnly: calendar.canEdit === false,
    raw: calendar,
  };
  const color = calendar.hexColor ?? calendar.color;
  if (typeof color === 'string') mapped.color = color;
  return mapped;
}

/** Maps a Graph event resource into the canonical Event model. */
export function mapMicrosoftEvent(evt: GraphEvent, calendarId: string): Event {
  if (!evt || typeof evt !== 'object' || typeof evt.id !== 'string') {
    throw new ProviderError('Microsoft Graph returned an event without an id', {
      provider: 'microsoft',
      retryable: false,
      raw: evt,
    });
  }
  if (!evt.start?.dateTime || !evt.end?.dateTime) {
    throw new ProviderError(`Microsoft Graph event ${evt.id} is missing start or end`, {
      provider: 'microsoft',
      retryable: false,
      raw: evt,
    });
  }

  const allDay = evt.isAllDay === true;
  const start = allDay ? { date: evt.start.dateTime.slice(0, 10) } : mapGraphDateTime(evt.start);
  const end = allDay ? { date: evt.end.dateTime.slice(0, 10) } : mapGraphDateTime(evt.end);
  const recurrence = evt.recurrence
    ? [outlookRecurrenceToRRule(evt.recurrence)].filter((rule) => rule.length > 0)
    : undefined;
  const organizerEmail = evt.organizer?.emailAddress?.address;
  const mapped: Event = {
    id: evt.id,
    calendarId,
    iCalUid: evt.iCalUId,
    title: typeof evt.subject === 'string' ? evt.subject : '',
    description: evt.body?.content,
    location: evt.location?.displayName,
    start,
    end,
    allDay,
    status: mapStatus(evt),
    transparency: evt.showAs === 'free' ? 'transparent' : 'opaque',
    visibility: mapVisibility(evt.sensitivity),
    attendees: mapAttendees(evt.attendees),
    organizer:
      typeof organizerEmail === 'string' && organizerEmail.length > 0
        ? {
            email: organizerEmail,
            ...(evt.organizer?.emailAddress?.name !== undefined
              ? { displayName: evt.organizer.emailAddress.name }
              : {}),
          }
        : undefined,
    htmlLink: evt.webLink,
    recurringEventId: evt.seriesMasterId,
    recurrenceMaster: !evt.seriesMasterId,
    recurrence: recurrence && recurrence.length > 0 ? recurrence : undefined,
    attachments: [],
    etag: evt['@odata.etag'],
    createdAt: parseDate(evt.createdDateTime),
    updatedAt: parseDate(evt.lastModifiedDateTime),
    raw: evt,
  };
  for (const key of Object.keys(mapped) as Array<keyof Event>) {
    if (mapped[key] === undefined) delete mapped[key];
  }
  return mapped;
}

/**
 * Maps a Graph dateTime + timeZone pair into a canonical timed value with an RFC 3339
 * timestamp that carries an explicit offset.
 */
export function mapGraphDateTime(value: GraphDateTime): EventDateTimeValue {
  const raw = value.dateTime;
  const timeZone = value.timeZone;
  let iso: string;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    iso = new Date(raw).toISOString();
  } else {
    const normalized = raw.replace(/\.\d+$/, '');
    iso =
      !timeZone || timeZone.toUpperCase() === 'UTC'
        ? new Date(`${normalized}Z`).toISOString()
        : wallTimeInZoneToIso(normalized, timeZone);
  }
  return timeZone ? { dateTime: iso, timeZone } : { dateTime: iso };
}

/** Converts a canonical EventDateTime to the Graph { dateTime, timeZone } pair. */
export function toGraphDateTime(value: EventDateTime): GraphDateTime {
  if ('date' in value && typeof value.date === 'string') {
    return { dateTime: `${value.date}T00:00:00.0000000`, timeZone: 'UTC' };
  }
  const timed = value as EventDateTimeValue;
  const instant = new Date(timed.dateTime);
  if (Number.isNaN(instant.getTime())) {
    throw new ProviderError('Invalid dateTime value', { provider: 'microsoft', retryable: false });
  }
  if (timed.timeZone) {
    return { dateTime: formatWallTimeInZone(instant, timed.timeZone), timeZone: timed.timeZone };
  }
  return { dateTime: instant.toISOString().replace(/\.\d+Z$/, ''), timeZone: 'UTC' };
}

function formatWallTimeInZone(date: Date, timeZone: string): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(date);
  } catch {
    throw new ProviderError(`Unknown time zone: ${timeZone}`, {
      provider: 'microsoft',
      retryable: false,
    });
  }
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}.0000000`;
}

function wallTimeInZoneToIso(localNoZone: string, timeZone: string): string {
  const [datePart = '', timePart = '00:00:00'] = localNoZone.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour = 0, minute = 0, second = 0] = timePart.split(':').map(Number);
  const wallAsUtc = Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1, hour, minute, second);
  let offset = zoneOffsetMs(wallAsUtc, timeZone);
  let utc = wallAsUtc - offset;
  const refined = zoneOffsetMs(utc, timeZone);
  if (refined !== offset) {
    offset = refined;
    utc = wallAsUtc - offset;
  }
  return new Date(utc).toISOString();
}

function zoneOffsetMs(epochMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(epochMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second')
  );
  return asUtc - epochMs;
}

function parseDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function mapStatus(evt: GraphEvent): EventStatus {
  if (evt.isCancelled) return 'cancelled';
  if (evt.showAs === 'tentative') return 'tentative';
  return 'confirmed';
}

function mapVisibility(sensitivity: string | undefined): EventVisibility {
  if (sensitivity === 'private' || sensitivity === 'confidential' || sensitivity === 'personal') {
    return 'private';
  }
  return 'default';
}

function mapAttendees(attendees: GraphAttendee[] | undefined): Attendee[] {
  if (!Array.isArray(attendees)) return [];
  return attendees
    .filter(
      (attendee): attendee is GraphAttendee & { emailAddress: { address: string } } =>
        typeof attendee.emailAddress?.address === 'string'
    )
    .map((attendee) => {
      const mapped: Attendee = {
        email: attendee.emailAddress.address,
        responseStatus: mapResponseStatus(attendee.status?.response),
      };
      if (attendee.emailAddress.name !== undefined) {
        mapped.displayName = attendee.emailAddress.name;
      }
      if (attendee.type === 'optional') mapped.optional = true;
      return mapped;
    });
}

function mapResponseStatus(response: string | undefined): AttendeeStatus {
  if (response === 'accepted') return 'accepted';
  if (response === 'tentativelyAccepted') return 'tentative';
  if (response === 'declined') return 'declined';
  return 'needsAction';
}

const ICAL_WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const OUTLOOK_WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];
const OUTLOOK_ORDINALS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  last: -1,
};

function icalDayToOutlook(code: string): string {
  const index = ICAL_WEEKDAYS.indexOf(code);
  return index >= 0 ? (OUTLOOK_WEEKDAYS[index] ?? 'monday') : 'monday';
}

function outlookDayToIcal(day: string): string {
  const index = OUTLOOK_WEEKDAYS.indexOf(day);
  return index >= 0 ? (ICAL_WEEKDAYS[index] ?? 'MO') : 'MO';
}

function weekdayFromDateString(dateStr: string): string {
  const day = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return OUTLOOK_WEEKDAYS[day] ?? 'monday';
}

function parseByDayToken(token: string): { ordinal: string; day: string } {
  const match = /^(-?\d+)?([A-Z]{2})$/.exec(token.trim());
  const num = match?.[1] ? Number.parseInt(match[1], 10) : 1;
  const day = match?.[2] ? icalDayToOutlook(match[2]) : 'monday';
  const ordinal =
    Object.entries(OUTLOOK_ORDINALS).find(([, value]) => value === num)?.[0] ?? 'first';
  return { ordinal, day };
}

function untilToOutlookDate(until: string): string {
  const digits = until.replace(/[^0-9]/g, '');
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

/** Converts an RFC 5545 RRULE line (with or without the RRULE: prefix) to Graph recurrence. */
export function rruleToOutlookRecurrence(rruleInput: string, startDate: string): GraphRecurrence {
  const rrule = rruleInput.replace(/^RRULE:/i, '');
  const parts: Record<string, string> = {};
  for (const segment of rrule.split(';')) {
    const [key, value] = segment.split('=');
    if (key && value) parts[key.toUpperCase()] = value;
  }

  const freq = (parts.FREQ || 'DAILY').toUpperCase();
  const interval = parts.INTERVAL ? Number.parseInt(parts.INTERVAL, 10) || 1 : 1;
  const pattern: GraphRecurrencePattern = { interval };

  switch (freq) {
    case 'WEEKLY':
      pattern.type = 'weekly';
      pattern.daysOfWeek = parts.BYDAY
        ? parts.BYDAY.split(',').map((token) => icalDayToOutlook(token.replace(/^-?\d+/, '')))
        : [weekdayFromDateString(startDate)];
      break;
    case 'MONTHLY':
      if (parts.BYDAY) {
        const { ordinal, day } = parseByDayToken(parts.BYDAY.split(',')[0] ?? '');
        pattern.type = 'relativeMonthly';
        pattern.daysOfWeek = [day];
        pattern.index = ordinal;
      } else {
        pattern.type = 'absoluteMonthly';
        pattern.dayOfMonth = parts.BYMONTHDAY
          ? Number.parseInt(parts.BYMONTHDAY.split(',')[0] ?? '1', 10)
          : Number.parseInt(startDate.slice(8, 10), 10);
      }
      break;
    case 'YEARLY':
      if (parts.BYDAY) {
        const { ordinal, day } = parseByDayToken(parts.BYDAY.split(',')[0] ?? '');
        pattern.type = 'relativeYearly';
        pattern.daysOfWeek = [day];
        pattern.index = ordinal;
      } else {
        pattern.type = 'absoluteYearly';
        pattern.dayOfMonth = parts.BYMONTHDAY
          ? Number.parseInt(parts.BYMONTHDAY.split(',')[0] ?? '1', 10)
          : Number.parseInt(startDate.slice(8, 10), 10);
      }
      pattern.month = parts.BYMONTH
        ? Number.parseInt(parts.BYMONTH.split(',')[0] ?? '1', 10)
        : Number.parseInt(startDate.slice(5, 7), 10);
      break;
    default:
      pattern.type = 'daily';
  }

  const range: GraphRecurrenceRange = { type: 'noEnd', startDate };
  if (parts.COUNT) {
    range.type = 'numbered';
    range.numberOfOccurrences = Number.parseInt(parts.COUNT, 10);
  } else if (parts.UNTIL) {
    range.type = 'endDate';
    range.endDate = untilToOutlookDate(parts.UNTIL);
  }

  return { pattern, range };
}

/** Converts a Graph recurrence object into an RFC 5545 RRULE string with the RRULE: prefix. */
export function outlookRecurrenceToRRule(recurrence: GraphRecurrence): string {
  const pattern = recurrence.pattern;
  const range = recurrence.range;
  if (!pattern) return '';

  const freqByType: Record<string, string> = {
    daily: 'DAILY',
    weekly: 'WEEKLY',
    absoluteMonthly: 'MONTHLY',
    relativeMonthly: 'MONTHLY',
    absoluteYearly: 'YEARLY',
    relativeYearly: 'YEARLY',
  };

  const segments: string[] = [`FREQ=${freqByType[pattern.type ?? ''] ?? 'DAILY'}`];
  if (pattern.interval && pattern.interval !== 1) segments.push(`INTERVAL=${pattern.interval}`);

  if (Array.isArray(pattern.daysOfWeek) && pattern.daysOfWeek.length > 0) {
    const isRelative = pattern.type === 'relativeMonthly' || pattern.type === 'relativeYearly';
    const ordinalPrefix = isRelative ? String(OUTLOOK_ORDINALS[pattern.index ?? ''] ?? 1) : '';
    segments.push(
      `BYDAY=${pattern.daysOfWeek.map((day) => `${ordinalPrefix}${outlookDayToIcal(day)}`).join(',')}`
    );
  }
  if (pattern.dayOfMonth) segments.push(`BYMONTHDAY=${pattern.dayOfMonth}`);
  if (pattern.month) segments.push(`BYMONTH=${pattern.month}`);

  if (range?.type === 'numbered' && range.numberOfOccurrences) {
    segments.push(`COUNT=${range.numberOfOccurrences}`);
  } else if (range?.type === 'endDate' && range.endDate) {
    segments.push(`UNTIL=${range.endDate.replace(/-/g, '')}T235959Z`);
  }

  return `RRULE:${segments.join(';')}`;
}
