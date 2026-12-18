import type { ProviderId } from './provider.js';

/** Machine-readable error category shared by every calendar-sdk error. */
export type ErrorCode =
  | 'AUTH_REQUIRED'
  | 'AUTH_EXPIRED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'VALIDATION_FAILED'
  | 'CAPABILITY_UNSUPPORTED'
  | 'NETWORK_ERROR'
  | 'ABORTED'
  | 'PROVIDER_ERROR'
  | 'INTERNAL_ERROR';

/** Metadata attached to any {@link CalendarSdkError}. */
export interface ErrorDetails {
  /** Provider that raised the error, e.g. `google`. */
  provider?: ProviderId;
  /** HTTP status returned by the provider, when there was one. */
  status?: number;
  /** Provider-specific error code or reason, e.g. `rateLimitExceeded`. */
  providerErrorCode?: string;
  /** Request id echoed by the provider, when present. */
  requestId?: string;
  /** Whether retrying the same call may succeed. Defaults by error class. */
  retryable?: boolean;
  /** Delay suggested by the provider (`Retry-After`) in milliseconds. */
  retryAfterMs?: number;
  /** Unmodified provider error body. */
  raw?: unknown;
  /** Underlying error, such as a fetch failure. */
  cause?: unknown;
}

const RETRYABLE_STATUS = (status: number | undefined): boolean =>
  status !== undefined && (status >= 500 || status === 429 || status === 408);

/**
 * Base class for every error thrown by calendar-sdk. Catch this to handle all SDK failures,
 * or check `error.retryable`, `error.status` and `error.retryAfterMs`.
 */
export class CalendarSdkError extends Error {
  /** Machine-readable error category. */
  readonly code: ErrorCode;
  /** Provider that raised the error. */
  readonly provider: ProviderId;
  /** HTTP status returned by the provider, when there was one. */
  readonly status?: number;
  /** Provider-specific error code or reason. */
  readonly providerErrorCode?: string;
  /** Request id echoed by the provider. */
  readonly requestId?: string;
  /** Whether retrying the same call may succeed. */
  readonly retryable: boolean;
  /** Delay suggested by the provider, in milliseconds. */
  readonly retryAfterMs?: number;
  /** Unmodified provider error body. */
  readonly raw?: unknown;

  constructor(code: ErrorCode, message: string, details: ErrorDetails = {}) {
    super(message);
    this.name = 'CalendarSdkError';
    this.code = code;
    this.provider = details.provider ?? 'unknown';
    this.status = details.status;
    this.providerErrorCode = details.providerErrorCode;
    this.requestId = details.requestId;
    this.retryable =
      details.retryable ??
      (RETRYABLE_STATUS(details.status) || code === 'NETWORK_ERROR' || code === 'RATE_LIMITED');
    this.retryAfterMs = details.retryAfterMs;
    this.raw = details.raw;
    if (details.cause !== undefined) this.cause = details.cause;
  }

  /** Plain-object representation suitable for logs and JSON responses. */
  toJSON(): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      name: this.name,
      code: this.code,
      message: this.message,
      provider: this.provider,
      retryable: this.retryable,
    };
    if (this.status !== undefined) payload.status = this.status;
    if (this.providerErrorCode !== undefined) payload.providerErrorCode = this.providerErrorCode;
    if (this.requestId !== undefined) payload.requestId = this.requestId;
    if (this.retryAfterMs !== undefined) payload.retryAfterMs = this.retryAfterMs;
    if (this.cause instanceof Error) payload.cause = this.cause.message;
    return payload;
  }
}

/** Error details accepted by {@link AuthenticationError}. */
export interface AuthenticationErrorDetails extends Omit<ErrorDetails, 'retryable'> {
  retryable?: boolean;
  /** `AUTH_REQUIRED` when no valid token was sent; `AUTH_EXPIRED` for expired or revoked tokens. */
  code?: 'AUTH_REQUIRED' | 'AUTH_EXPIRED';
}

/** The access token is missing, invalid, expired or revoked; the user must re-authenticate. */
export class AuthenticationError extends CalendarSdkError {
  constructor(message: string, details: AuthenticationErrorDetails = {}) {
    const { code = 'AUTH_REQUIRED', retryable = false, ...rest } = details;
    super(code, message, { ...rest, retryable });
    this.name = 'AuthenticationError';
  }
}

/** The token is valid but lacks permission for the resource or scope. */
export class PermissionDeniedError extends CalendarSdkError {
  constructor(message: string, details: ErrorDetails = {}) {
    super('PERMISSION_DENIED', message, { ...details, retryable: details.retryable ?? false });
    this.name = 'PermissionDeniedError';
  }
}

/** The requested resource does not exist (any more). */
export class NotFoundError extends CalendarSdkError {
  constructor(message: string, details: ErrorDetails = {}) {
    super('NOT_FOUND', message, { ...details, retryable: details.retryable ?? false });
    this.name = 'NotFoundError';
  }
}

/** The write conflicted with a concurrent change. */
export class ConflictError extends CalendarSdkError {
  constructor(message: string, details: ErrorDetails = {}) {
    super('CONFLICT', message, { ...details, retryable: details.retryable ?? false });
    this.name = 'ConflictError';
  }
}

/** Input was rejected by the SDK or the provider. */
export class ValidationError extends CalendarSdkError {
  constructor(message: string, details: ErrorDetails = {}) {
    super('VALIDATION_FAILED', message, { ...details, retryable: details.retryable ?? false });
    this.name = 'ValidationError';
  }
}

/** The provider rate-limited the request. Inspect `retryAfterMs` for the suggested delay. */
export class RateLimitError extends CalendarSdkError {
  constructor(message: string, details: ErrorDetails = {}) {
    super('RATE_LIMITED', message, { ...details, retryable: details.retryable ?? true });
    this.name = 'RateLimitError';
  }
}

/** The provider returned a server error (5xx) or an otherwise unclassified failure. */
export class ProviderError extends CalendarSdkError {
  constructor(message: string, details: ErrorDetails = {}) {
    super('PROVIDER_ERROR', message, { ...details, retryable: details.retryable ?? true });
    this.name = 'ProviderError';
  }
}

/** A network-level failure (DNS, connection reset, timeout). Safe to retry for idempotent calls. */
export class NetworkError extends CalendarSdkError {
  constructor(message: string, details: ErrorDetails = {}) {
    super('NETWORK_ERROR', message, { ...details, retryable: details.retryable ?? true });
    this.name = 'NetworkError';
  }
}

/** The caller's `AbortSignal` aborted the operation. Never retried. */
export class AbortError extends CalendarSdkError {
  constructor(message = 'Request was aborted', details: ErrorDetails = {}) {
    super('ABORTED', message, { ...details, retryable: false });
    this.name = 'AbortError';
  }
}

/** The provider does not support the requested feature. */
export class UnsupportedError extends CalendarSdkError {
  constructor(message: string, details: ErrorDetails = {}) {
    super('CAPABILITY_UNSUPPORTED', message, { ...details, retryable: false });
    this.name = 'UnsupportedError';
  }
}

/** Options for {@link mapHttpError}. */
export interface HttpErrorOptions {
  /** Lower-cased response headers, used to read `Retry-After` and request ids. */
  headers?: Record<string, string>;
  /** Request id to attach instead of reading one from the headers. */
  requestId?: string;
  /** Current time in milliseconds, for parsing HTTP-date `Retry-After` values. */
  now?: number;
}

/** True when `error` is a {@link CalendarSdkError}. */
export function isCalendarSdkError(error: unknown): error is CalendarSdkError {
  return error instanceof CalendarSdkError;
}

/** True when `error` is a {@link CalendarSdkError} marked retryable. */
export function isRetryableError(error: unknown): boolean {
  return error instanceof CalendarSdkError && error.retryable;
}

/**
 * Parses an HTTP `Retry-After` header (delay-seconds or HTTP-date) into milliseconds.
 * Returns `undefined` when the header is missing or invalid.
 */
export function parseRetryAfter(
  value: string | null | undefined,
  now = Date.now()
): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const timestamp = Date.parse(trimmed);
  if (Number.isNaN(timestamp)) return undefined;
  return Math.max(0, timestamp - now);
}

interface ExtractedProviderError {
  code?: string;
  message?: string;
  reasons: string[];
}

function extractProviderError(body: unknown): ExtractedProviderError {
  if (typeof body === 'string') {
    const message = body.trim();
    return { message: message || undefined, reasons: [] };
  }
  if (!body || typeof body !== 'object') return { reasons: [] };

  const obj = body as Record<string, unknown>;
  const nested = obj.error;

  if (typeof nested === 'string') {
    const message =
      typeof obj.error_description === 'string'
        ? obj.error_description
        : typeof obj.message === 'string'
          ? obj.message
          : undefined;
    return { code: nested, message, reasons: [] };
  }

  if (nested && typeof nested === 'object') {
    const err = nested as Record<string, unknown>;
    const rawErrors = Array.isArray(err.errors) ? err.errors : [];
    const reasons: string[] = [];
    for (const item of rawErrors) {
      if (item && typeof item === 'object') {
        const reason = (item as Record<string, unknown>).reason;
        if (typeof reason === 'string' && reason.length > 0) reasons.push(reason);
      }
    }
    const status = typeof err.status === 'string' ? err.status : undefined;
    const rawCode =
      typeof err.code === 'string' || typeof err.code === 'number' ? String(err.code) : undefined;
    return {
      code: reasons[0] ?? status ?? rawCode,
      message: typeof err.message === 'string' ? err.message : undefined,
      reasons,
    };
  }

  if (typeof obj.error_description === 'string') {
    return { message: obj.error_description, reasons: [] };
  }
  if (typeof obj.message === 'string') {
    return { message: obj.message, reasons: [] };
  }
  return { reasons: [] };
}

const RATE_LIMIT_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'quotaExceeded',
  'dailyLimitExceeded',
  'RATE_LIMIT_EXCEEDED',
  'RESOURCE_EXHAUSTED',
  'TooManyRequests',
  'ActivityLimitReached',
  'throttled',
]);

/** Provider error codes that mean the token is no longer usable rather than malformed input. */
const EXPIRED_TOKEN_CODES = new Set([
  'invalid_grant',
  'invalid_token',
  'unauthorized_client',
  'TokenExpired',
]);

function defaultMessageForStatus(status: number): string {
  if (status === 400 || status === 422) return 'The provider rejected the request as invalid.';
  if (status === 401) return 'Authentication is required or the access token is invalid.';
  if (status === 403) return 'Permission denied by the provider.';
  if (status === 404 || status === 410) return 'The requested resource was not found.';
  if (status === 409) return 'The request conflicted with a concurrent change.';
  if (status === 408) return 'The request timed out.';
  if (status === 429) return 'The provider rate-limited the request.';
  if (status >= 500) return 'The provider returned a server error.';
  return `The provider returned HTTP ${status}.`;
}

/**
 * Turns a non-2xx HTTP response into the appropriate typed {@link CalendarSdkError} subclass,
 * mapping status codes and provider error bodies to `status`, `retryable` and `retryAfterMs`.
 * Provider authors can reuse this in custom transports.
 */
export function mapHttpError(
  status: number,
  provider: ProviderId,
  body?: unknown,
  options: HttpErrorOptions = {}
): CalendarSdkError {
  const extracted = extractProviderError(body);
  const headers = options.headers;
  const retryAfterMs = parseRetryAfter(headers?.['retry-after'], options.now);
  const requestId =
    options.requestId ??
    headers?.['x-request-id'] ??
    headers?.['request-id'] ??
    headers?.['x-goog-request-id'];
  const providerErrorCode = extracted.code;
  const message = extracted.message || defaultMessageForStatus(status);
  const details: ErrorDetails = {
    provider,
    status,
    providerErrorCode,
    requestId,
    retryAfterMs,
    raw: body,
  };

  if (providerErrorCode && EXPIRED_TOKEN_CODES.has(providerErrorCode)) {
    return new AuthenticationError(message, { ...details, code: 'AUTH_EXPIRED' });
  }
  if (status === 401) {
    return new AuthenticationError(message, { ...details, code: 'AUTH_REQUIRED' });
  }
  if (status === 403) {
    const rateLimited =
      extracted.reasons.some((reason) => RATE_LIMIT_REASONS.has(reason)) ||
      (providerErrorCode !== undefined && RATE_LIMIT_REASONS.has(providerErrorCode));
    return rateLimited
      ? new RateLimitError(message, details)
      : new PermissionDeniedError(message, details);
  }
  if (status === 404 || status === 410) return new NotFoundError(message, details);
  if (status === 409) return new ConflictError(message, details);
  if (status === 429) return new RateLimitError(message, details);
  if (status === 400 || status === 422) return new ValidationError(message, details);
  if (status === 408) return new NetworkError(message, details);
  if (status >= 500) return new ProviderError(message, details);
  return new ProviderError(message, { ...details, retryable: false });
}
