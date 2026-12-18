import { describe, expect, it } from 'vitest';
import {
  AbortError,
  AuthenticationError,
  CalendarSdkError,
  ConflictError,
  NetworkError,
  NotFoundError,
  PermissionDeniedError,
  ProviderError,
  RateLimitError,
  UnsupportedError,
  ValidationError,
  isCalendarSdkError,
  isRetryableError,
  mapHttpError,
  parseRetryAfter,
} from '@calendar-sdk/core';

describe('mapHttpError', () => {
  it('maps 401 to AuthenticationError with status, requestId and raw body', () => {
    const body = {
      error: { code: 401, message: 'Invalid credentials', status: 'UNAUTHENTICATED' },
    };
    const error = mapHttpError(401, 'google', body, { headers: { 'x-request-id': 'req-1' } });
    expect(error).toBeInstanceOf(AuthenticationError);
    expect(error).toBeInstanceOf(CalendarSdkError);
    expect(error.code).toBe('AUTH_REQUIRED');
    expect(error.status).toBe(401);
    expect(error.retryable).toBe(false);
    expect(error.requestId).toBe('req-1');
    expect(error.raw).toBe(body);
    expect(error.provider).toBe('google');
    expect(error.message).toBe('Invalid credentials');
    expect(isCalendarSdkError(error)).toBe(true);
    expect(isRetryableError(error)).toBe(false);
  });

  it('maps invalid_grant OAuth errors to AUTH_EXPIRED', () => {
    const error = mapHttpError(400, 'google', {
      error: 'invalid_grant',
      error_description: 'Token has been expired or revoked.',
    });
    expect(error).toBeInstanceOf(AuthenticationError);
    expect(error.code).toBe('AUTH_EXPIRED');
    expect(error.providerErrorCode).toBe('invalid_grant');
    expect(error.message).toBe('Token has been expired or revoked.');
  });

  it('maps 403 permission and rate-limit errors differently', () => {
    const denied = mapHttpError(403, 'google', {
      error: { code: 403, message: 'Forbidden', errors: [{ reason: 'insufficientPermissions' }] },
    });
    expect(denied).toBeInstanceOf(PermissionDeniedError);
    expect(denied.code).toBe('PERMISSION_DENIED');
    expect(denied.retryable).toBe(false);

    const limited = mapHttpError(403, 'google', {
      error: {
        code: 403,
        message: 'Rate Limit Exceeded',
        errors: [{ reason: 'rateLimitExceeded' }],
      },
    });
    expect(limited).toBeInstanceOf(RateLimitError);
    expect(limited.code).toBe('RATE_LIMITED');
    expect(limited.retryable).toBe(true);
  });

  it('maps 404, 410, 409, 429, 400, 408 and 5xx', () => {
    expect(mapHttpError(404, 'google', { error: { message: 'Not Found' } })).toBeInstanceOf(
      NotFoundError
    );
    const gone = mapHttpError(410, 'google', { error: { message: 'Resource has been deleted' } });
    expect(gone).toBeInstanceOf(NotFoundError);
    expect(gone.status).toBe(410);
    expect(gone.code).toBe('NOT_FOUND');
    expect(mapHttpError(409, 'google', { error: { message: 'Duplicate' } })).toBeInstanceOf(
      ConflictError
    );
    const limited = mapHttpError(429, 'google', { error: { message: 'Too Many Requests' } });
    expect(limited).toBeInstanceOf(RateLimitError);
    expect(limited.retryable).toBe(true);
    expect(mapHttpError(400, 'google', { error: { message: 'Bad request' } })).toBeInstanceOf(
      ValidationError
    );
    expect(mapHttpError(422, 'google', { error: { message: 'Unprocessable' } })).toBeInstanceOf(
      ValidationError
    );
    const timeout = mapHttpError(408, 'google', null);
    expect(timeout).toBeInstanceOf(NetworkError);
    expect(timeout.retryable).toBe(true);
    const server = mapHttpError(500, 'google', { error: { message: 'Backend Error' } });
    expect(server).toBeInstanceOf(ProviderError);
    expect(server.retryable).toBe(true);
    expect(server.status).toBe(500);
  });

  it('parses Retry-After seconds and HTTP dates', () => {
    const limited = mapHttpError(
      429,
      'google',
      { error: { message: 'slow down' } },
      { headers: { 'retry-after': '2' } }
    );
    expect(limited.retryAfterMs).toBe(2000);
    const now = Date.UTC(2026, 7, 1, 10, 0, 0);
    const dateLimited = mapHttpError(
      503,
      'microsoft',
      { error: { message: 'Unavailable' } },
      { headers: { 'retry-after': new Date(now + 5000).toUTCString() }, now }
    );
    expect(dateLimited.retryAfterMs).toBe(5000);
    expect(parseRetryAfter(undefined)).toBeUndefined();
    expect(parseRetryAfter('not-a-date')).toBeUndefined();
    expect(parseRetryAfter('0')).toBe(0);
  });

  it('reads Microsoft and plain-text provider bodies', () => {
    const ms = mapHttpError(401, 'microsoft', {
      error: { code: 'InvalidAuthenticationToken', message: 'Access token has expired.' },
    });
    expect(ms).toBeInstanceOf(AuthenticationError);
    expect(ms.providerErrorCode).toBe('InvalidAuthenticationToken');
    expect(ms.message).toBe('Access token has expired.');

    const plain = mapHttpError(404, 'caldav', 'Not found on this server');
    expect(plain.message).toBe('Not found on this server');

    const empty = mapHttpError(502, 'google', null);
    expect(empty.message).toMatch(/server error/i);
  });

  it('serialises errors without leaking raw bodies', () => {
    const error = new RateLimitError('Slow down', {
      provider: 'google',
      status: 429,
      retryAfterMs: 1500,
      requestId: 'req-9',
      retryable: true,
    });
    expect(error.toJSON()).toMatchObject({
      name: 'RateLimitError',
      code: 'RATE_LIMITED',
      message: 'Slow down',
      provider: 'google',
      status: 429,
      retryable: true,
      retryAfterMs: 1500,
      requestId: 'req-9',
    });
  });

  it('constructs typed errors with sensible defaults', () => {
    expect(new AbortError().code).toBe('ABORTED');
    expect(new AbortError().retryable).toBe(false);
    expect(new UnsupportedError('nope').code).toBe('CAPABILITY_UNSUPPORTED');
    expect(new NetworkError('offline').retryable).toBe(true);
    expect(new ValidationError('bad').retryable).toBe(false);
    expect(isRetryableError(new Error('plain'))).toBe(false);
    expect(isCalendarSdkError(new Error('plain'))).toBe(false);
    expect(new AuthenticationError('expired', { code: 'AUTH_EXPIRED' }).code).toBe('AUTH_EXPIRED');
    const wrapped = new NetworkError('failed', { cause: new TypeError('fetch failed') });
    expect(wrapped.cause).toBeInstanceOf(TypeError);
    expect(String(wrapped.toJSON().cause)).toBe('fetch failed');
  });
});
