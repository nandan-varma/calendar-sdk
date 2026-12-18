import { describe, expect, it, vi } from 'vitest';
import { AbortError, paginate } from '@calendar-sdk/core';
import type { Page } from '@calendar-sdk/core';

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

describe('paginate', () => {
  it('follows nextPageToken until exhausted', async () => {
    const pages: Record<string, Page<number>> = {
      start: { items: [1, 2], nextPageToken: 'p2' },
      p2: { items: [3], nextPageToken: 'p3' },
      p3: { items: [4, 5] },
    };
    const fetchPage = vi.fn(async (token: string | undefined) => pages[token ?? 'start']!);
    const items = await collect(paginate(fetchPage));
    expect(items).toEqual([1, 2, 3, 4, 5]);
    expect(fetchPage.mock.calls.map(([token]) => token)).toEqual([undefined, 'p2', 'p3']);
  });

  it('starts from the provided pageToken and honours maxItems without fetching extra pages', async () => {
    const fetchPage = vi.fn(async (token?: string) => {
      if (token === 'p3') return { items: [5], nextPageToken: 'p4' };
      if (token === 'p2') return { items: [3, 4], nextPageToken: 'p3' };
      return { items: [1, 2], nextPageToken: 'p2' } as Page<number>;
    });
    const items = await collect(paginate(fetchPage, { pageToken: 'p2', maxItems: 3 }));
    expect(items).toEqual([3, 4, 5]);
    expect(fetchPage.mock.calls.map(([token]) => token)).toEqual(['p2', 'p3']);

    fetchPage.mockClear();
    const exact = await collect(paginate(fetchPage, { pageToken: 'p2', maxItems: 2 }));
    expect(exact).toEqual([3, 4]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenLastCalledWith('p2');
  });

  it('stops before fetching when maxItems or maxPages is zero', async () => {
    const fetchPage = vi.fn(async () => ({ items: [1] }));
    expect(await collect(paginate(fetchPage, { maxItems: 0 }))).toEqual([]);
    expect(await collect(paginate(fetchPage, { maxPages: 0 }))).toEqual([]);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('honours maxPages', async () => {
    const fetchPage = vi.fn(async (token?: string) => ({
      items: token === 'p2' ? [3] : [1, 2],
      nextPageToken: token === 'p2' ? 'p3' : 'p2',
    }));
    expect(await collect(paginate(fetchPage, { maxPages: 2 }))).toEqual([1, 2, 3]);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('throws AbortError when aborted before or during iteration', async () => {
    const controller = new AbortController();
    controller.abort('stop');
    const fetchPage = vi.fn(async () => ({ items: [1] }));
    await expect(collect(paginate(fetchPage, { signal: controller.signal }))).rejects.toMatchObject(
      {
        name: 'AbortError',
        code: 'ABORTED',
        retryable: false,
      }
    );
    expect(fetchPage).not.toHaveBeenCalled();

    const mid = new AbortController();
    const iterator = paginate(async () => ({ items: [1, 2], nextPageToken: 'p2' }), {
      signal: mid.signal,
    });
    expect((await iterator.next()).value).toBe(1);
    mid.abort();
    await expect(iterator.next()).rejects.toBeInstanceOf(AbortError);
  });

  it('throws when a provider repeats a pagination token', async () => {
    let first = true;
    const fetchPage = async () => {
      if (first) {
        first = false;
        return { items: [1], nextPageToken: 'same' };
      }
      return { items: [], nextPageToken: 'same' };
    };
    const iterator = paginate(fetchPage);
    await iterator.next();
    await expect(iterator.next()).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      retryable: false,
    });
  });
});
