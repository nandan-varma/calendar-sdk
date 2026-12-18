/** Wire types from the Google Calendar API v3, exposed for the `raw` escape hatch. */

export interface GoogleEventDate {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

export interface GoogleEventOrganizer {
  email?: string;
  displayName?: string;
  self?: boolean;
}

export interface GoogleEventAttendee {
  email: string;
  displayName?: string;
  responseStatus?: string;
  comment?: string;
  additionalGuests?: number;
  organizer?: boolean;
  self?: boolean;
  resource?: boolean;
  optional?: boolean;
}

export interface GoogleConferenceEntryPoint {
  entryPointType?: string;
  uri?: string;
  label?: string;
  password?: string;
  pin?: string;
}

export interface GoogleConferenceData {
  createRequest?: {
    requestId: string;
    conferenceSolutionKey: { type: string };
  };
  entryPoints?: GoogleConferenceEntryPoint[];
  conferenceSolution?: {
    name?: string;
    iconUri?: string;
    key?: { type?: string };
  };
  conferenceId?: string;
  notes?: string;
}

export interface GoogleAttachment {
  fileId?: string;
  fileUrl?: string;
  title?: string;
  mimeType?: string;
  iconLink?: string;
}

export interface GoogleEvent {
  kind?: string;
  etag?: string;
  id: string;
  status?: string;
  htmlLink?: string;
  created?: string;
  updated?: string;
  summary?: string;
  description?: string;
  location?: string;
  colorId?: string;
  start?: GoogleEventDate;
  end?: GoogleEventDate;
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: GoogleEventDate;
  transparency?: string;
  visibility?: string;
  iCalUID?: string;
  attendees?: GoogleEventAttendee[];
  organizer?: GoogleEventOrganizer;
  conferenceData?: GoogleConferenceData;
  attachments?: GoogleAttachment[];
  eventType?: string;
  [key: string]: unknown;
}

export interface GoogleEventsResponse {
  kind?: string;
  etag?: string;
  summary?: string;
  nextPageToken?: string;
  nextSyncToken?: string;
  items?: GoogleEvent[];
}

export interface GoogleCalendarListEntry {
  kind?: string;
  etag?: string;
  id: string;
  summary?: string;
  description?: string;
  timeZone?: string;
  color?: string;
  backgroundColor?: string;
  foregroundColor?: string;
  selected?: boolean;
  primary?: boolean;
  hidden?: boolean;
  accessRole?: string;
  [key: string]: unknown;
}

export interface GoogleCalendarListResponse {
  kind?: string;
  etag?: string;
  nextPageToken?: string;
  nextSyncToken?: string;
  items?: GoogleCalendarListEntry[];
}

export interface GoogleFreeBusyError {
  domain?: string;
  reason?: string;
  message?: string;
}

export interface GoogleFreeBusyCalendar {
  busy?: Array<{ start?: string; end?: string }>;
  errors?: GoogleFreeBusyError[];
}

export interface GoogleFreeBusyResponse {
  kind?: string;
  timeZone?: string;
  calendars?: Record<string, GoogleFreeBusyCalendar>;
}
