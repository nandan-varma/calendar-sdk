/** Wire types from the Microsoft Graph calendar API, exposed for the `raw` escape hatch. */

export interface GraphDateTime {
  dateTime: string;
  timeZone?: string;
}

export interface GraphEmailAddress {
  address?: string;
  name?: string;
}

export interface GraphAttendee {
  emailAddress?: GraphEmailAddress;
  type?: string;
  status?: { response?: string; time?: string };
}

export interface GraphRecurrencePattern {
  type?: string;
  interval?: number;
  daysOfWeek?: string[];
  dayOfMonth?: number;
  month?: number;
  index?: string;
  firstDayOfWeek?: string;
}

export interface GraphRecurrenceRange {
  type?: string;
  startDate?: string;
  endDate?: string;
  numberOfOccurrences?: number;
}

export interface GraphRecurrence {
  pattern?: GraphRecurrencePattern;
  range?: GraphRecurrenceRange;
}

export interface GraphEvent {
  id: string;
  '@odata.etag'?: string;
  subject?: string;
  body?: { contentType?: string; content?: string };
  bodyPreview?: string;
  start?: GraphDateTime;
  end?: GraphDateTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: string;
  sensitivity?: string;
  location?: { displayName?: string };
  attendees?: GraphAttendee[];
  organizer?: { emailAddress?: GraphEmailAddress };
  webLink?: string;
  iCalUId?: string;
  seriesMasterId?: string;
  type?: string;
  recurrence?: GraphRecurrence;
  createdDateTime?: string;
  lastModifiedDateTime?: string;
  [key: string]: unknown;
}

export interface GraphEventsResponse {
  value?: GraphEvent[];
  '@odata.nextLink'?: string;
}

export interface GraphCalendar {
  id: string;
  name?: string;
  color?: string;
  hexColor?: string;
  isDefaultCalendar?: boolean;
  canEdit?: boolean;
  canShare?: boolean;
  [key: string]: unknown;
}

export interface GraphCalendarListResponse {
  value?: GraphCalendar[];
  '@odata.nextLink'?: string;
}

export interface GraphScheduleItem {
  start?: GraphDateTime;
  end?: GraphDateTime;
  status?: string;
}

export interface GraphFreeBusyResponse {
  value?: Array<{ scheduleId?: string; scheduleItems?: GraphScheduleItem[] }>;
}
