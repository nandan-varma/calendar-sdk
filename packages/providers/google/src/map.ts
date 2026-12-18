import type {
  Attendee,
  AttendeeStatus,
  Calendar,
  CalendarAccessRole,
  ConferenceData,
  Event,
  EventDateTime,
  EventStatus,
  EventTransparency,
  EventVisibility,
} from '@calendar-sdk/core';
import { ProviderError } from '@calendar-sdk/core';
import type { GoogleCalendarListEntry, GoogleEvent, GoogleEventDate } from './types.js';

/** Maps a raw Google calendarList entry into the canonical Calendar model. */
export function mapGoogleCalendar(entry: GoogleCalendarListEntry): Calendar {
  const accessRole = mapAccessRole(entry.accessRole);
  const calendar: Calendar = {
    id: entry.id,
    name: typeof entry.summary === 'string' ? entry.summary : '',
    primary: entry.primary === true,
    accessRole,
    hidden: entry.hidden === true,
    readOnly: accessRole === 'reader' || accessRole === 'freeBusyReader',
    raw: entry,
  };
  if (typeof entry.description === 'string') calendar.description = entry.description;
  if (typeof entry.timeZone === 'string') calendar.timeZone = entry.timeZone;
  const color = entry.backgroundColor ?? entry.color;
  if (typeof color === 'string') calendar.color = color;
  return calendar;
}

/** Maps a raw Google event resource into the canonical Event model. */
export function mapGoogleEvent(event: GoogleEvent, calendarId: string): Event {
  if (!event || typeof event !== 'object' || typeof event.id !== 'string') {
    throw new ProviderError('Google returned an event without an id', {
      provider: 'google',
      retryable: false,
      raw: event,
    });
  }
  if (!event.start || !event.end) {
    throw new ProviderError(`Google event ${event.id} is missing start or end`, {
      provider: 'google',
      retryable: false,
      raw: event,
    });
  }

  const start = mapGoogleEventDate(event.start);
  const allDay = 'date' in start;
  const mapped: Event = {
    id: event.id,
    calendarId,
    iCalUid: event.iCalUID,
    title: typeof event.summary === 'string' ? event.summary : '',
    description: event.description,
    location: event.location,
    start,
    end: mapGoogleEventDate(event.end),
    allDay,
    status: mapStatus(event.status),
    transparency: mapTransparency(event.transparency),
    visibility: mapVisibility(event.visibility),
    attendees: mapAttendees(event.attendees),
    organizer: mapOrganizer(event.organizer),
    htmlLink: event.htmlLink,
    recurringEventId: event.recurringEventId,
    recurrenceMaster: !event.recurringEventId,
    recurrence: Array.isArray(event.recurrence) ? [...event.recurrence] : undefined,
    conference: mapConference(event.conferenceData),
    attachments: (event.attachments ?? []).map((attachment) => ({
      fileId: attachment.fileId,
      fileUrl: attachment.fileUrl,
      title: typeof attachment.title === 'string' ? attachment.title : '',
      mimeType: attachment.mimeType,
      iconUrl: attachment.iconLink,
    })),
    etag: event.etag,
    createdAt: parseDate(event.created),
    updatedAt: parseDate(event.updated),
    raw: event,
  };
  // Omit undefined optional keys so JSON serialisation stays clean.
  for (const key of Object.keys(mapped) as Array<keyof Event>) {
    if (mapped[key] === undefined) delete mapped[key];
  }
  return mapped;
}

function mapGoogleEventDate(value: GoogleEventDate): EventDateTime {
  if (typeof value.date === 'string') return { date: value.date };
  if (typeof value.dateTime === 'string') {
    const mapped: EventDateTime = { dateTime: value.dateTime };
    if (typeof value.timeZone === 'string') mapped.timeZone = value.timeZone;
    return mapped;
  }
  throw new ProviderError('Google returned an event date without date or dateTime', {
    provider: 'google',
    retryable: false,
    raw: value,
  });
}

function parseDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function mapStatus(status: string | undefined): EventStatus {
  if (status === 'tentative') return 'tentative';
  if (status === 'cancelled') return 'cancelled';
  return 'confirmed';
}

function mapTransparency(value: string | undefined): EventTransparency {
  return value === 'transparent' ? 'transparent' : 'opaque';
}

function mapVisibility(value: string | undefined): EventVisibility {
  if (value === 'public') return 'public';
  if (value === 'private') return 'private';
  return 'default';
}

function mapAccessRole(role: string | undefined): CalendarAccessRole {
  if (role === 'owner' || role === 'writer' || role === 'reader' || role === 'freeBusyReader') {
    return role;
  }
  return 'none';
}

function mapAttendees(attendees: GoogleEvent['attendees']): Attendee[] {
  if (!Array.isArray(attendees)) return [];
  return attendees.map((attendee) => {
    const mapped: Attendee = {
      email: attendee.email,
      responseStatus: mapResponseStatus(attendee.responseStatus),
    };
    if (attendee.displayName !== undefined) mapped.displayName = attendee.displayName;
    if (attendee.organizer !== undefined) mapped.organizer = attendee.organizer;
    if (attendee.self !== undefined) mapped.self = attendee.self;
    if (attendee.optional !== undefined) mapped.optional = attendee.optional;
    if (attendee.resource !== undefined) mapped.resource = attendee.resource;
    if (attendee.comment !== undefined) mapped.comment = attendee.comment;
    if (attendee.additionalGuests !== undefined) {
      mapped.additionalGuests = attendee.additionalGuests;
    }
    return mapped;
  });
}

function mapResponseStatus(status: string | undefined): AttendeeStatus {
  if (status === 'accepted' || status === 'tentative' || status === 'declined') return status;
  return 'needsAction';
}

function mapOrganizer(organizer: GoogleEvent['organizer']): Event['organizer'] {
  if (!organizer || typeof organizer.email !== 'string' || organizer.email.length === 0) {
    return undefined;
  }
  const mapped: NonNullable<Event['organizer']> = { email: organizer.email };
  if (organizer.displayName !== undefined) mapped.displayName = organizer.displayName;
  if (organizer.self !== undefined) mapped.self = organizer.self;
  return mapped;
}

function mapConference(data: GoogleEvent['conferenceData']): ConferenceData | undefined {
  if (!data) return undefined;
  const solution = data.conferenceSolution?.key?.type;
  const mapped: ConferenceData = {
    entryPoints: (data.entryPoints ?? [])
      .filter((point): point is typeof point & { uri: string } => typeof point.uri === 'string')
      .map((point) => ({
        entryPointType: point.entryPointType ?? 'more',
        uri: point.uri,
        label: point.label,
        password: point.password,
        pin: point.pin,
      })),
  };
  if (data.conferenceId !== undefined) mapped.conferenceId = data.conferenceId;
  if (solution !== undefined) mapped.solution = solution;
  if (data.conferenceSolution?.name !== undefined) mapped.name = data.conferenceSolution.name;
  return mapped;
}
