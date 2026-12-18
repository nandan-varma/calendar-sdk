import { AbortError, CalendarSdkError } from './errors.js';
import type { ProviderId } from './provider.js';

/** A single page of results from a list call. */
export interface Page<T> {
  /** Items on this page. */
  items: T[];
  /** Opaque cursor for the next page, when more results exist. */
  nextPageToken?: string;
}

/**
 * Follows pagination for a provider list call, yielding every item.
 *
 * `fetchPage` receives the cursor for the page to load (`undefined` for the first page).
 * Honours `maxItems`, `maxPages` and `signal` from {@link IterateOptions}.
 */
export async function* paginate<T>(
  fetchPage: (pageToken: string | undefined) => Promise<Page<T>>,
  options: {
    /** Opaque cursor for the first page. */
    pageToken?: string;
    /** Stop after yielding this many items. */
    maxItems?: number;
    /** Stop after fetching this many pages. */
    maxPages?: number;
    /** Abort before the next request or yield. */
    signal?: AbortSignal;
    /** Provider id attached to abort/pagination errors. */
    provider?: ProviderId;
  } = {}
): AsyncGenerator<T, void, unknown> {
  const { maxItems, maxPages, signal, provider } = options;
  if (maxItems !== undefined && maxItems <= 0) return;
  if (maxPages !== undefined && maxPages <= 0) return;

  let pageToken = options.pageToken;
  const seenTokens = new Set<string>();
  let pages = 0;
  let yielded = 0;

  while (true) {
    if (signal?.aborted) {
      throw new AbortError('Iteration was aborted', { provider, cause: signal.reason });
    }
    if (maxPages !== undefined && pages >= maxPages) return;
    if (maxItems !== undefined && yielded >= maxItems) return;

    const page = await fetchPage(pageToken);
    pages += 1;

    for (const item of page.items) {
      if (signal?.aborted) {
        throw new AbortError('Iteration was aborted', { provider, cause: signal.reason });
      }
      if (maxItems !== undefined && yielded >= maxItems) return;
      yield item;
      yielded += 1;
    }

    if (!page.nextPageToken) return;
    if (seenTokens.has(page.nextPageToken)) {
      throw new CalendarSdkError(
        'PROVIDER_ERROR',
        'Provider returned a pagination token it had already returned',
        { provider: provider ?? 'core', retryable: false }
      );
    }
    seenTokens.add(page.nextPageToken);
    pageToken = page.nextPageToken;
  }
}
