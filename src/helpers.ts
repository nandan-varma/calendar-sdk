import { validationFailed } from './errors.js';
import type { Attendee, ConferenceRequest, DateTimeValue, RecurrenceSet } from './types.js';

export const createAllDayDate = (value: string): DateTimeValue => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw validationFailed('All-day dates must use YYYY-MM-DD.');
  return { kind: 'date', value };
};

export const createDateTime = (value: string, timezone?: string): DateTimeValue => {
  if (Number.isNaN(Date.parse(value))) throw validationFailed('Date-time values must be valid ISO-8601 timestamps.');
  return timezone ? { kind: 'date-time', value, timezone } : { kind: 'date-time', value };
};

export const createRecurringRule = (rrule: string): RecurrenceSet => {
  if (!rrule.startsWith('RRULE:') && !rrule.includes('FREQ=')) throw validationFailed('Recurrence rules must be iCalendar RRULE values.');
  return { rrule: [rrule.startsWith('RRULE:') ? rrule.slice(6) : rrule] };
};

export const createAttendee = (email: string, options: Omit<Attendee, 'email'> = {}): Attendee => {
  if (!/^\S+@\S+\.\S+$/.test(email)) throw validationFailed('Attendee email is invalid.');
  return { email, ...options };
};

export const createConferenceRequest = (requestId = crypto.randomUUID(), type = 'video'): ConferenceRequest => ({ requestId, type });

export const collectAsync = async <T>(iterable: AsyncIterable<T>): Promise<T[]> => {
  const values: T[] = [];
  for await (const value of iterable) values.push(value);
  return values;
};

export const providerScopedId = (provider: string, accountId: string, kind: string, providerId: string): string =>
  `${provider}:${accountId}:${kind}:${encodeURIComponent(providerId)}`;

export const nowIso = (): string => new Date().toISOString();

export const assertValidEventInput = (input: { title?: string; start?: DateTimeValue; end?: DateTimeValue }): void => {
  if ('title' in input && input.title !== undefined && input.title.trim().length === 0) throw validationFailed('Event title cannot be empty.');
  if (input.start) assertDateTime(input.start, 'start');
  if (input.end) assertDateTime(input.end, 'end');
};

const assertDateTime = (value: DateTimeValue, field: string): void => {
  if (value.kind === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value.value)) throw validationFailed(`${field} date must use YYYY-MM-DD.`);
    return;
  }
  if (Number.isNaN(Date.parse(value.value))) throw validationFailed(`${field} date-time must be a valid ISO-8601 timestamp.`);
};
