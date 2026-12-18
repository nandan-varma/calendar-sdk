import type {
  Attendee,
  AttendeeInput,
  AttendeeStatus,
  CreateEventInput,
  Event,
  EventDateTime,
  FreeBusyBlock,
  FreeBusyStatus,
} from '@calendar-sdk/core';
import { ValidationError, isAllDay, toDate } from '@calendar-sdk/core';

/** Parses one iCalendar property line. */
interface IcsProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

/** Splits a content line into property name, parameters and value. */
function parseProperty(line: string): IcsProperty | null {
  let colon = -1;
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '"') quoted = !quoted;
    else if (char === ':' && !quoted) {
      colon = index;
      break;
    }
  }
  if (colon <= 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const segments: string[] = [];
  let current = '';
  quoted = false;
  for (const char of head) {
    if (char === '"') quoted = !quoted;
    if (char === ';' && !quoted) {
      segments.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  segments.push(current);
  const name = (segments[0] ?? '').toUpperCase();
  const params: Record<string, string> = {};
  for (const segment of segments.slice(1)) {
    const equals = segment.indexOf('=');
    if (equals <= 0) continue;
    const key = segment.slice(0, equals).toUpperCase();
    let paramValue = segment.slice(equals + 1);
    if (paramValue.startsWith('"') && paramValue.endsWith('"')) {
      paramValue = paramValue.slice(1, -1).replace(/\\"/g, '"');
    }
    params[key] = paramValue;
  }
  return { name, params, value };
}

/** Unfolds RFC 5545 folded lines (CRLF followed by a space or tab). */
function unfold(icsText: string): string[] {
  return icsText.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, char: string) =>
    char === 'n' || char === 'N' ? '\n' : char
  );
}

function sanitizeStructured(value: string): string {
  return value.replace(/[\r\n]/g, '');
}

function quoteParam(value: string): string {
  const clean = sanitizeStructured(value).replace(/"/g, "'");
  return /[;:,]/.test(clean) ? `"${clean}"` : clean;
}

function compactDate(date: string): string {
  return date.replace(/-/g, '');
}

function expandCompactDate(value: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (!match) throw new ValidationError(`Invalid iCalendar date: ${value}`, { provider: 'caldav' });
  return `${match[1]}-${match[2]}-${match[3]}`;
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

function wallTimeToIso(localWall: string, timeZone: string): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(localWall);
  if (!match) return undefined;
  const [, year, month, day, hour, minute, second] = match;
  const wallAsUtc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second)
  );
  try {
    let offset = zoneOffsetMs(wallAsUtc, timeZone);
    let utc = wallAsUtc - offset;
    const refined = zoneOffsetMs(utc, timeZone);
    if (refined !== offset) {
      offset = refined;
      utc = wallAsUtc - offset;
    }
    return new Date(utc).toISOString();
  } catch {
    return undefined;
  }
}

function formatWallInZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `${get('year')}${get('month')}${get('day')}T${get('hour')}${get('minute')}${get('second')}`;
}

function formatUtcCompact(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
}

function parseIcsDateTime(value: string, params: Record<string, string>): EventDateTime {
  const trimmed = value.trim();
  if (params.VALUE === 'DATE' || /^\d{8}$/.test(trimmed)) {
    return { date: expandCompactDate(trimmed.slice(0, 8)) };
  }
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(trimmed);
  if (!match) {
    throw new ValidationError(`Unsupported iCalendar date value: ${value}`, {
      provider: 'caldav',
    });
  }
  const [, year, month, day, hour, minute, second = '00', zulu] = match;
  const wall = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  if (zulu) return { dateTime: `${wall}Z`, timeZone: 'UTC' };
  const tzid = params.TZID;
  if (tzid) {
    const iso = wallTimeToIso(wall, tzid);
    if (iso) return { dateTime: iso, timeZone: tzid };
  }
  // Floating local time (or an unknown TZID) is interpreted as UTC.
  return { dateTime: `${wall}Z` };
}

function parseDuration(value: string): number | undefined {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    value.trim()
  );
  if (!match) return undefined;
  const sign = match[1] === '-' ? -1 : 1;
  const weeks = Number(match[2] ?? 0);
  const days = Number(match[3] ?? 0);
  const hours = Number(match[4] ?? 0);
  const minutes = Number(match[5] ?? 0);
  const seconds = Number(match[6] ?? 0);
  const ms = ((((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
  return sign * ms;
}

function addDaysToDate(date: string, days: number): string {
  const time = toDate({ date }).getTime() + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

function statusFromIcs(value: string | undefined): Event['status'] {
  const upper = (value ?? '').toUpperCase();
  if (upper === 'CANCELLED') return 'cancelled';
  if (upper === 'TENTATIVE') return 'tentative';
  return 'confirmed';
}

function attendeeStatusFromIcs(value: string | undefined): AttendeeStatus {
  const upper = (value ?? '').toUpperCase();
  if (upper === 'ACCEPTED') return 'accepted';
  if (upper === 'TENTATIVE') return 'tentative';
  if (upper === 'DECLINED') return 'declined';
  return 'needsAction';
}

function parseDateValue(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = parseIcsDateTime(value, {});
  return toDate(date);
}

function extractVeventBlocks(icsText: string): string[][] {
  const lines = unfold(icsText);
  const blocks: string[][] = [];
  let current: string[] | null = null;
  let depth = 0;
  for (const line of lines) {
    const upper = line.trimEnd().toUpperCase();
    if (upper.startsWith('BEGIN:VEVENT')) {
      current = [];
      depth = 1;
      continue;
    }
    if (!current) continue;
    if (upper.startsWith('BEGIN:')) {
      depth += 1;
      continue;
    }
    if (upper.startsWith('END:')) {
      depth -= 1;
      if (depth === 0) {
        blocks.push(current);
        current = null;
      }
      continue;
    }
    if (depth === 1) current.push(line);
  }
  return blocks;
}

interface ParsedRawEvent {
  uid?: string;
  title: string;
  description?: string;
  location?: string;
  start: EventDateTime;
  end: EventDateTime;
  status: Event['status'];
  transparency: Event['transparency'];
  visibility: Event['visibility'];
  attendees: Attendee[];
  organizer?: Event['organizer'];
  recurrence?: string[];
  recurrenceId?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

function parseVevent(lines: string[]): ParsedRawEvent | null {
  const properties = lines
    .map((line) => parseProperty(line))
    .filter((property): property is IcsProperty => property !== null);
  const byName = (name: string) => properties.filter((property) => property.name === name);
  const first = (name: string) => byName(name)[0];

  const dtstart = first('DTSTART');
  if (!dtstart) return null;
  const start = parseIcsDateTime(dtstart.value, dtstart.params);
  const dtend = first('DTEND');
  let end: EventDateTime;
  if (dtend) {
    end = parseIcsDateTime(dtend.value, dtend.params);
  } else if (first('DURATION')) {
    const durationMs = parseDuration(first('DURATION')?.value ?? '');
    if (isAllDay(start)) {
      const days =
        durationMs && durationMs > 0 ? Math.max(1, Math.round(durationMs / 86_400_000)) : 1;
      end = { date: addDaysToDate(start.date, days) };
    } else {
      const startInstant = toDate(start).getTime();
      const endDate = new Date(startInstant + (durationMs ?? 0)).toISOString();
      end = start.timeZone
        ? { dateTime: endDate, timeZone: start.timeZone }
        : { dateTime: endDate };
    }
  } else if (isAllDay(start)) {
    end = { date: addDaysToDate(start.date, 1) };
  } else {
    end = { ...start };
  }

  const attendees: Attendee[] = byName('ATTENDEE').map((property) => {
    const raw = property.value.trim();
    const email = raw.toLowerCase().startsWith('mailto:') ? raw.slice(7) : raw;
    const attendee: Attendee = {
      email,
      responseStatus: attendeeStatusFromIcs(property.params.PARTSTAT),
    };
    if (property.params.CN) attendee.displayName = unescapeText(property.params.CN);
    if (property.params.ROLE === 'OPT-PARTICIPANT') attendee.optional = true;
    return attendee;
  });

  const organizerProperty = first('ORGANIZER');
  let organizer: Event['organizer'];
  if (organizerProperty) {
    const raw = organizerProperty.value.trim();
    const email = raw.toLowerCase().startsWith('mailto:') ? raw.slice(7) : raw;
    if (email.length > 0) {
      organizer = { email };
      if (organizerProperty.params.CN) {
        organizer.displayName = unescapeText(organizerProperty.params.CN);
      }
    }
  }

  const recurrence: string[] = [];
  for (const property of byName('RRULE')) recurrence.push(`RRULE:${property.value}`);
  for (const property of byName('RDATE')) recurrence.push(`RDATE:${property.value}`);
  for (const property of byName('EXDATE')) recurrence.push(`EXDATE:${property.value}`);

  const classValue = (first('CLASS')?.value ?? '').toUpperCase();
  const visibility: Event['visibility'] =
    classValue === 'PRIVATE' || classValue === 'CONFIDENTIAL'
      ? 'private'
      : classValue === 'PUBLIC'
        ? 'public'
        : 'default';

  const parsed: ParsedRawEvent = {
    uid: first('UID')?.value.trim(),
    title: first('SUMMARY') ? unescapeText(first('SUMMARY')?.value ?? '') : '',
    description: first('DESCRIPTION') ? unescapeText(first('DESCRIPTION')?.value ?? '') : undefined,
    location: first('LOCATION') ? unescapeText(first('LOCATION')?.value ?? '') : undefined,
    start,
    end,
    status: statusFromIcs(first('STATUS')?.value),
    transparency:
      (first('TRANSP')?.value ?? '').toUpperCase() === 'TRANSPARENT' ? 'transparent' : 'opaque',
    visibility,
    attendees,
    organizer,
    recurrence: recurrence.length > 0 ? recurrence : undefined,
    recurrenceId: first('RECURRENCE-ID')?.value,
    createdAt: parseDateValue(first('CREATED')?.value),
    updatedAt: parseDateValue(first('LAST-MODIFIED')?.value),
  };
  return parsed;
}

/** Options identifying the CalDAV resource an ICS payload came from. */
export interface IcsContext {
  /** Event id to use (the resource filename). Defaults to the iCalendar UID. */
  id?: string;
  /** Resource href. */
  href?: string;
  /** Resource etag. */
  etag?: string;
}

/** Parses every VEVENT in an iCalendar payload into canonical events. */
export function parseIcsEvents(
  icsText: string,
  calendarId: string,
  context: IcsContext = {}
): Event[] {
  const blocks = extractVeventBlocks(icsText);
  const events: Event[] = [];
  for (const block of blocks) {
    const parsed = parseVevent(block);
    if (!parsed) continue;
    const baseId = context.id ?? parsed.uid ?? 'event';
    const event: Event = {
      id: baseId,
      calendarId,
      iCalUid: parsed.uid,
      title: parsed.title,
      description: parsed.description,
      location: parsed.location,
      start: parsed.start,
      end: parsed.end,
      allDay: isAllDay(parsed.start),
      status: parsed.status,
      transparency: parsed.transparency,
      visibility: parsed.visibility,
      attendees: parsed.attendees,
      organizer: parsed.organizer,
      recurringEventId: parsed.recurrenceId ? parsed.uid : undefined,
      recurrenceMaster: !parsed.recurrenceId,
      recurrence: parsed.recurrence,
      attachments: [],
      etag: context.etag,
      createdAt: parsed.createdAt,
      updatedAt: parsed.updatedAt,
      raw: { ics: icsText, href: context.href, etag: context.etag, uid: parsed.uid },
    };
    for (const key of Object.keys(event) as Array<keyof Event>) {
      if (event[key] === undefined) delete event[key];
    }
    events.push(event);
  }
  return events;
}

/** Parses the first VEVENT in an iCalendar payload. */
export function parseIcsEvent(
  icsText: string,
  calendarId: string,
  context: IcsContext = {}
): Event {
  const events = parseIcsEvents(icsText, calendarId, context);
  if (events.length === 0) {
    throw new ValidationError('iCalendar payload contained no VEVENT', { provider: 'caldav' });
  }
  return events[0] as Event;
}

/** Reads the UID property from the first VEVENT of an iCalendar payload. */
export function extractUid(icsText: string): string | undefined {
  const block = extractVeventBlocks(icsText)[0];
  if (!block) return undefined;
  for (const line of block) {
    const property = parseProperty(line);
    if (property?.name === 'UID') return property.value.trim();
  }
  return undefined;
}

function formatDateProperty(name: string, value: EventDateTime): string {
  if (isAllDay(value)) {
    return `${name};VALUE=DATE:${compactDate(value.date)}`;
  }
  const instant = new Date(value.dateTime);
  if (Number.isNaN(instant.getTime())) {
    throw new ValidationError('Invalid dateTime value', { provider: 'caldav' });
  }
  if (value.timeZone && value.timeZone.toUpperCase() !== 'UTC') {
    let wall: string;
    try {
      wall = formatWallInZone(instant, value.timeZone);
    } catch {
      throw new ValidationError(`Unknown time zone: ${value.timeZone}`, { provider: 'caldav' });
    }
    return `${name};TZID=${quoteParam(value.timeZone)}:${wall}`;
  }
  return `${name}:${formatUtcCompact(instant)}`;
}

function mapAttendeeInput(attendee: AttendeeInput): string {
  const params: string[] = [];
  if (attendee.displayName) params.push(`CN=${quoteParam(attendee.displayName)}`);
  params.push(`ROLE=${attendee.optional ? 'OPT-PARTICIPANT' : 'REQ-PARTICIPANT'}`);
  params.push('PARTSTAT=NEEDS-ACTION');
  return `ATTENDEE;${params.join(';')}:mailto:${sanitizeStructured(attendee.email)}`;
}

/** Serialises an event input into a minimal RFC 5545 VCALENDAR/VEVENT payload. */
export function buildIcsEvent(
  uid: string,
  input: CreateEventInput,
  now = new Date(),
  organizer?: { email: string; displayName?: string }
): string {
  if (!input?.start || !input.end) {
    throw new ValidationError('CalDAV events require both start and end', { provider: 'caldav' });
  }
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//calendar-sdk//CalDAV//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${sanitizeStructured(uid)}`,
    `DTSTAMP:${formatUtcCompact(now)}`,
    formatDateProperty('DTSTART', input.start),
    formatDateProperty('DTEND', input.end),
    `SUMMARY:${escapeText(input.title)}`,
  ];
  if (input.description !== undefined) lines.push(`DESCRIPTION:${escapeText(input.description)}`);
  if (input.location !== undefined) lines.push(`LOCATION:${escapeText(input.location)}`);
  if (input.status === 'tentative') lines.push('STATUS:TENTATIVE');
  if (input.status === 'cancelled') lines.push('STATUS:CANCELLED');
  if (input.transparency !== undefined) {
    lines.push(`TRANSP:${input.transparency === 'transparent' ? 'TRANSPARENT' : 'OPAQUE'}`);
  }
  if (input.visibility === 'private') lines.push('CLASS:PRIVATE');
  if (input.visibility === 'public') lines.push('CLASS:PUBLIC');
  if (organizer) {
    const cn = organizer.displayName ? `;CN=${quoteParam(organizer.displayName)}` : '';
    lines.push(`ORGANIZER${cn}:mailto:${sanitizeStructured(organizer.email)}`);
  }
  for (const attendee of input.attendees ?? []) lines.push(mapAttendeeInput(attendee));
  for (const rule of input.recurrence ?? []) {
    const trimmed = sanitizeStructured(rule).trim();
    if (/^RRULE:/i.test(trimmed)) {
      lines.push(`RRULE:${trimmed.slice(6)}`);
    } else if (/^(RDATE|EXDATE)[;:]/i.test(trimmed)) {
      lines.push(
        trimmed.toUpperCase().startsWith('RDATE')
          ? `RDATE:${trimmed.slice(trimmed.indexOf(':') + 1)}`
          : `EXDATE:${trimmed.slice(trimmed.indexOf(':') + 1)}`
      );
    } else if (/^(FREQ|UNTIL|COUNT|INTERVAL|BY|WKST|DTSTART)/i.test(trimmed)) {
      lines.push(`RRULE:${trimmed}`);
    } else {
      throw new ValidationError(`Unsupported recurrence line: ${rule}`, { provider: 'caldav' });
    }
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

/** Parses FREEBUSY periods from a CalDAV free-busy-query VFREEBUSY payload. */
export function parseFreeBusy(icsText: string): FreeBusyBlock[] {
  const blocks: FreeBusyBlock[] = [];
  for (const line of unfold(icsText)) {
    const property = parseProperty(line);
    if (property?.name !== 'FREEBUSY') continue;
    const fbType = (property.params.FBTYPE ?? 'BUSY').toUpperCase();
    const status: FreeBusyStatus =
      fbType === 'FREE' ? 'free' : fbType === 'BUSY-TENTATIVE' ? 'tentative' : 'busy';
    for (const period of property.value.split(',')) {
      const [startRaw, endRaw] = period.split('/');
      if (!startRaw || !endRaw) continue;
      const start = parseCompactUtc(startRaw);
      const end = parseCompactUtc(endRaw);
      if (!start || !end) continue;
      blocks.push({ start, end, status, raw: { period, fbType } });
    }
  }
  return blocks;
}

function parseCompactUtc(value: string): Date | undefined {
  try {
    return toDate(parseIcsDateTime(value.trim(), {}));
  } catch {
    return undefined;
  }
}

/** Formats an instant as an iCalendar UTC timestamp (YYYYMMDDTHHMMSSZ). */
export function formatUtcIcs(date: Date): string {
  return formatUtcCompact(date);
}
