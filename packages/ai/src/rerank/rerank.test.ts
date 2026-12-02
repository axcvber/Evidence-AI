import { describe, expect, it } from 'vitest';
import { createCohereReranker } from './cohere-reranker.js';
import { createFakeReranker } from './fake-reranker.js';

describe('createFakeReranker', () => {
  it('ranks by the share of the query’s words, keeping input order on ties', async () => {
    const reranker = createFakeReranker();
    const result = await reranker.rerank(
      'parental leave weeks',
      ['Expenses are monthly', 'Parental leave lasts 16 weeks', 'Leave requests', 'Nothing'],
      3,
    );
    expect(result.ranking.map((item) => item.index)).toEqual([1, 2, 0]);
    expect(result.searchUnits).toBe(1);
  });

  it('fails on demand, to test fallbacks', async () => {
    const reranker = createFakeReranker();
    reranker.fail = new Error('rate limited');
    await expect(reranker.rerank('q', ['a'], 1)).rejects.toThrow('rate limited');
  });
});

describe('createCohereReranker', () => {
  it('maps Cohere’s response and billed units, and sends the request options', async () => {
    const requests: { url: string; body: Record<string, unknown> }[] = [];
    const fetchStub: typeof fetch = (input, init) => {
      const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
      const body = typeof init?.body === 'string' ? init.body : '{}';
      requests.push({ url, body: JSON.parse(body) as Record<string, unknown> });
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'test',
            results: [
              { index: 2, relevance_score: 0.9 },
              { index: 0, relevance_score: 0.4 },
            ],
            meta: { billed_units: { search_units: 2 } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    };
    const reranker = createCohereReranker({
      apiKey: 'test-key',
      usdPerSearchUnit: 0.002,
      fetch: fetchStub,
    });

    const result = await reranker.rerank('question', ['a', 'b', 'c'], 2);

    expect(result).toEqual({
      ranking: [
        { index: 2, score: 0.9 },
        { index: 0, score: 0.4 },
      ],
      searchUnits: 2,
    });
    expect(reranker).toMatchObject({ provider: 'cohere', model: 'rerank-v4.0-pro' });
    expect(requests[0]?.url).toMatch(/\/rerank$/);
    expect(requests[0]?.body).toMatchObject({
      model: 'rerank-v4.0-pro',
      query: 'question',
      documents: ['a', 'b', 'c'],
      top_n: 2,
      max_tokens_per_doc: 1024,
    });
  });

  it('makes no call for no documents', async () => {
    const reranker = createCohereReranker({
      apiKey: 'test-key',
      fetch: () => Promise.reject(new Error('should not be called')),
    });
    expect(await reranker.rerank('q', [], 5)).toEqual({ ranking: [], searchUnits: 0 });
  });
});
