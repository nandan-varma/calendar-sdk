import { describe, it, expect, beforeEach } from 'vitest';
import { createCalendarSdk } from '../src/sdk.js';
import { createMemoryStorage } from '../src/storage.js';
import { googleProvider } from '../src/google.js';
import { microsoftProvider } from '../src/microsoft.js';
import { caldavProvider } from '../src/caldav.js';
import { createAllDayDate, createAttendee, createDateTime, createConferenceRequest, createRecurringRule } from '../src/helpers.js';
import { CalendarSdkException, capabilityUnsupported, sdkError } from '../src/errors.js';

describe('Memory Storage', () => {
  it('stores and retrieves accounts', async () => {
    const storage = createMemoryStorage();
    const account = { 
      id: 'google:test', 
      provider: 'google', 
      status: 'active' as const,
      capabilities: {
        calendars: { list: true, create: true, update: true, delete: true, share: true },
        events: { list: true, create: true, update: true, delete: true, move: true, duplicate: true, attachments: true, conferenceData: true },
        sync: { incremental: true, webhook: true, polling: true },
        availability: { freeBusy: true, suggestedTimes: false }
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    await storage.accounts.put(account);
    const retrieved = await storage.accounts.get('google:test');
    expect(retrieved).toEqual(account);
  });

  it('stores sync cursors atomically', async () => {
    const storage = createMemoryStorage();
    const cursor = {
      id: 'test-cursor',
      provider: 'google',
      accountId: 'test',
      scope: { type: 'account' as const },
      token: 'token1',
      lastSyncedAt: new Date().toISOString(),
      status: 'active' as const
    };
    await storage.sync.put(cursor);
    
    // Should succeed when previous matches
    const updated = { ...cursor, token: 'token2' };
    await expect(storage.sync.putAtomic(cursor, updated)).resolves.toEqual(updated);
    
    // Should fail when previous doesn't match (concurrent update detected)
    const stale = { ...cursor, token: 'token1' };
    const err = await storage.sync.putAtomic(stale, cursor).catch(e => e);
    expect(err).toBeInstanceOf(CalendarSdkException);
    expect(err.code).toBe('CONFLICT');
  });
});

describe('Helpers', () => {
  it('creates all-day dates', () => {
    const date = createAllDayDate('2024-12-25');
    expect(date).toEqual({ kind: 'date', value: '2024-12-25' });
  });

  it('rejects invalid all-day dates', () => {
    try {
      createAllDayDate('12/25/2024');
      throw new Error('Should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(CalendarSdkException);
      expect((e as CalendarSdkException).code).toBe('VALIDATION_FAILED');
    }
  });

  it('creates date-time values', () => {
    const dt = createDateTime('2024-12-25T10:00:00Z', 'America/New_York');
    expect(dt.kind).toBe('date-time');
    if (dt.kind === 'date-time') {
      expect(dt.timezone).toBe('America/New_York');
    }
  });

  it('creates attendees', () => {
    const attendee = createAttendee('test@example.com', { name: 'Test User' });
    expect(attendee.email).toBe('test@example.com');
    expect(attendee.name).toBe('Test User');
  });

  it('rejects invalid attendee emails', () => {
    try {
      createAttendee('invalid');
      throw new Error('Should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(CalendarSdkException);
      expect((e as CalendarSdkException).code).toBe('VALIDATION_FAILED');
    }
  });

  it('creates conference requests', () => {
    const conf = createConferenceRequest('550e8400-e29b-41d4-a716-446655440000');
    expect(conf.requestId).toBe('550e8400-e29b-41d4-a716-446655440000');
    expect(conf.type).toBe('video');
  });

  it('creates recurrence rules', () => {
    const rr = createRecurringRule('FREQ=WEEKLY;BYDAY=MO,WE,FR');
    expect(rr.rrule).toEqual(['FREQ=WEEKLY;BYDAY=MO,WE,FR']);
  });
});

describe('Errors', () => {
  it('creates capability unsupported errors', () => {
    const err = capabilityUnsupported('events.create', 'caldav');
    expect(err.code).toBe('CAPABILITY_UNSUPPORTED');
    expect(err.provider).toBe('caldav');
    expect(err.remediation).toContain('Check account');
  });

  it('creates SDK errors with all fields', () => {
    const err = sdkError({
      code: 'RATE_LIMITED',
      message: 'Too many requests',
      provider: 'google',
      httpStatus: 429,
      retryable: true,
      remediation: 'Wait and retry with exponential backoff'
    });
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.retryable).toBe(true);
  });
});

describe('SDK with Memory Storage', () => {
  let sdk: ReturnType<typeof createCalendarSdk>;

  beforeEach(() => {
    sdk = createCalendarSdk({
      storage: createMemoryStorage(),
      providers: [googleProvider(), microsoftProvider(), caldavProvider()]
    });
  });

  it('stores connected accounts with provider metadata', async () => {
    const account = await sdk.accounts.connect('google', {
      accessToken: 'fake-token',
      refreshToken: 'fake-refresh',
      subject: 'user@example.com',
      scopes: ['https://www.googleapis.com/auth/calendar']
    });
    
    expect(account.provider).toBe('google');
    expect(account.status).toBe('active');
    expect(account.capabilities.calendars.list).toBe(true);
    expect(account.extensions?.subject).toBe('user@example.com');
    
    // Verify storage
    const retrieved = await sdk.accounts.get(account.id);
    expect(retrieved.id).toBe(account.id);
  });

  it('lists all accounts', async () => {
    await sdk.accounts.connect('google', {
      accessToken: 'token1',
      subject: 'user1@example.com',
      scopes: ['calendar']
    });
    await sdk.accounts.connect('microsoft', {
      accessToken: 'token2',
      subject: 'user2@example.com',
      scopes: ['Calendars.ReadWrite']
    });
    
    const accounts = await sdk.accounts.list();
    expect(accounts.length).toBe(2);
    expect(accounts.map(a => a.provider)).toContain('google');
    expect(accounts.map(a => a.provider)).toContain('microsoft');
  });

  it('disconnects accounts', async () => {
    const account = await sdk.accounts.connect('google', {
      accessToken: 'token',
      subject: 'user@example.com',
      scopes: ['calendar']
    });
    
    await sdk.accounts.disconnect(account.id);
    const retrieved = await sdk.accounts.get(account.id);
    expect(retrieved.status).toBe('disabled');
  });
});

describe('Provider Adapters', () => {
  it('Google provider exposes correct capabilities', () => {
    const provider = googleProvider();
    const caps = provider.capabilities({} as any);
    expect(caps.calendars.create).toBe(true);
    expect(caps.calendars.share).toBe(true);
    expect(caps.sync.webhook).toBe(true);
    expect(caps.sync.incremental).toBe(true);
    expect(caps.availability.freeBusy).toBe(true);
  });

  it('Microsoft provider exposes correct capabilities', () => {
    const provider = microsoftProvider();
    const caps = provider.capabilities({} as any);
    expect(caps.calendars.create).toBe(true);
    expect(caps.availability.suggestedTimes).toBe(true);
  });

  it('CalDAV provider exposes conservative capabilities', () => {
    const provider = caldavProvider();
    const caps = provider.capabilities({} as any);
    expect(caps.calendars.create).toBe(false); // Most servers
    expect(caps.availability.suggestedTimes).toBe(false);
    expect(caps.sync.incremental).toBe(true);
    expect(caps.availability.freeBusy).toBe(true);
  });
});

describe('OAuth Helpers', () => {
  it('generates Google OAuth URL with required parameters', async () => {
    const { googleOAuthUrl } = await import('../src/google.js');
    const url = googleOAuthUrl('client123', 'https://app.com/callback');
    const parsed = new URL(url);
    expect(parsed.hostname).toBe('accounts.google.com');
    expect(parsed.searchParams.get('client_id')).toBe('client123');
    expect(parsed.searchParams.get('response_type')).toBe('code');
    expect(parsed.searchParams.get('access_type')).toBe('offline');
  });

  it('generates Microsoft OAuth URL with tenant parameter', async () => {
    const { microsoftOAuthUrl } = await import('../src/microsoft.js');
    const url = microsoftOAuthUrl('client456', 'https://app.com/callback', undefined, 'tenant123');
    const parsed = new URL(url);
    expect(parsed.hostname).toBe('login.microsoftonline.com');
    expect(parsed.pathname).toContain('tenant123');
    expect(parsed.searchParams.get('client_id')).toBe('client456');
  });
});
