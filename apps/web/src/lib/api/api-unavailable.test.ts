import { afterEach, describe, expect, it, vi } from 'vitest';
import { isApiError } from './api-error';
import { API_UNAVAILABLE, fetchApi } from './api-unavailable';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchApi', () => {
  it('turns a failure to reach the server into API_UNAVAILABLE with the real reason', async () => {
    const cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed', { cause })));

    const error: unknown = await fetchApi('http://localhost:4000/api/x', {}).catch(
      (e: unknown) => e,
    );

    expect(isApiError(error, API_UNAVAILABLE)).toBe(true);
    expect(error).toMatchObject({
      status: 503,
      details: { target: 'http://localhost:4000', reason: 'ECONNREFUSED' },
    });
  });

  it('passes responses through, error statuses included', async () => {
    const response = new Response('{}', { status: 500 });
    vi.stubGlobal('fetch', () => Promise.resolve(response));
    expect(await fetchApi('/api/x', {})).toBe(response);
  });

  it('leaves an abort as it is', async () => {
    const abort = new DOMException('aborted', 'AbortError');
    vi.stubGlobal('fetch', () => Promise.reject(abort));
    await expect(fetchApi('/api/x', {})).rejects.toBe(abort);
  });
});
