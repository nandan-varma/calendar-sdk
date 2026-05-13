import type { CalendarSdkError, CalendarSdkErrorCode } from './types.js';

export class CalendarSdkException extends Error implements CalendarSdkError {
  code: CalendarSdkErrorCode;
  provider?: string;
  httpStatus?: number;
  providerCode?: string;
  requestId?: string;
  retryable?: boolean;
  remediation?: string;
  cause?: unknown;
  raw?: unknown;

  constructor(error: CalendarSdkError) {
    super(error.message);
    this.name = 'CalendarSdkException';
    this.code = error.code;
    Object.assign(this, error);
  }
}

export const sdkError = (error: CalendarSdkError): CalendarSdkException => new CalendarSdkException(error);

export const capabilityUnsupported = (operation: string, provider?: string): CalendarSdkException => sdkError({
  code: 'CAPABILITY_UNSUPPORTED',
  message: `Capability is not supported for operation: ${operation}`,
  provider,
  remediation: 'Check account or calendar capabilities before calling this operation.'
});

export const validationFailed = (message: string): CalendarSdkException => sdkError({
  code: 'VALIDATION_FAILED',
  message,
  remediation: 'Fix the input and retry the request.'
});

export const notFound = (resource: string): CalendarSdkException => sdkError({
  code: 'NOT_FOUND',
  message: `${resource} was not found.`
});

export const normalizeHttpError = async (response: Response, provider: string): Promise<CalendarSdkException> => {
  const raw = await safeJson(response);
  const providerCode = providerErrorCode(raw);
  const requestId = response.headers.get('x-request-id') ?? response.headers.get('request-id') ?? response.headers.get('x-ms-request-id') ?? undefined;
  return sdkError({
    code: mapStatus(response.status, providerCode),
    message: providerMessage(raw) ?? `Provider request failed with HTTP ${response.status}`,
    provider,
    httpStatus: response.status,
    providerCode,
    requestId,
    retryable: response.status === 429 || response.status >= 500,
    raw
  });
};

export const mapStatus = (status: number, providerCode?: string): CalendarSdkErrorCode => {
  const code = providerCode?.toLowerCase() ?? '';
  if (status === 401) return 'AUTH_EXPIRED';
  if (status === 403) return 'PERMISSION_DENIED';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409 || status === 412) return 'CONFLICT';
  if (status === 410 || code.includes('sync') || code.includes('deltatoken')) return 'SYNC_CURSOR_EXPIRED';
  if (status === 429) return 'RATE_LIMITED';
  return 'PROVIDER_ERROR';
};

const safeJson = async (response: Response): Promise<unknown> => {
  const text = await response.text().catch(() => '');
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

const providerMessage = (raw: unknown): string | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  const error = record.error;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const e = error as Record<string, unknown>;
    if (typeof e.message === 'string') return e.message;
  }
  return typeof record.message === 'string' ? record.message : undefined;
};

const providerErrorCode = (raw: unknown): string | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  const error = record.error;
  if (error && typeof error === 'object') {
    const e = error as Record<string, unknown>;
    return typeof e.code === 'string' ? e.code : undefined;
  }
  return typeof record.code === 'string' ? record.code : undefined;
};
