import test from 'node:test'
import assert from 'node:assert/strict'
import { retrieval } from '../src/utils/workbench/retrieval.ts'

function metrics(id: string, settings: Record<string, number> = {}) {
  const model = retrieval.find((item) => item.id === id)
  assert.ok(model, id)
  const defaults = Object.fromEntries(model.controls.map((control) => [control.key, control.initial]))
  return Object.fromEntries(model.run({ ...defaults, ...settings }).metrics.map((m) => [m.label, m.value]))
}

test('BM25 length normalization reverses raw frequency order and respects k1', () => {
  const raw = metrics('bm25-length-normalization', { saturation: 12, length: 0 })
  assert.equal(raw['Rank order'], 'Manual → Guide → Note')
  const expected = Math.log(1 + 1.5 / 3.5) * 7 * 2.2 / (7 + 1.2)
  assert.equal(raw['Top BM25 score'], expected.toFixed(4))
  const norm = metrics('bm25-length-normalization', { saturation: 12, length: 10 })
  assert.equal(norm['Rank order'], 'Note → Guide → Manual')
  assert.notEqual(norm['Top BM25 score'], metrics('bm25-length-normalization', { saturation: 30, length: 10 })['Top BM25 score'])
})

test('reciprocal rank fusion sums ranks only inside each source cutoff', () => {
  const first = metrics('reciprocal-rank-fusion', { depth: 1, offset: 10 })
  assert.equal(first['Rank order'], 'API → Tutorial')
  assert.equal(first['Fused score'], (1 / 11).toFixed(4))
  const two = metrics('reciprocal-rank-fusion', { depth: 2, offset: 10 })
  assert.equal(two['Top document'], 'Guide')
  assert.equal(two['Fused score'], (2 / 12).toFixed(4))
  assert.equal(metrics('reciprocal-rank-fusion', { depth: 4, offset: 10 })['Fused score'], (1 / 11 + 1 / 13).toFixed(4))
})

test('positional matching preserves order and applies a single whole-span gap budget', () => {
  const run = (terms: number, gap: number) => metrics('positional-phrase-search', { terms, gap })
  assert.equal(run(3, 0)['Position matches'], 2)
  assert.equal(run(3, 1)['Position matches'], 3)
  assert.equal(run(3, 1).Documents, 'Sky, Paint')
  assert.equal(run(3, 2).Documents, 'Sky, Shade, Paint')
  assert.equal(run(2, 0)['Position matches'], 3)
  assert.doesNotMatch(String(run(3, 4).Documents), /Reversed/)
})

test('Levenshtein deletion and insertion can repair one-edit queries while transpositions cost two', () => {
  const run = (query: number, edits: number) => metrics('edit-distance-correction', { query, edits })
  assert.equal(run(1, 0)['Best suggestion'], 'None')
  assert.equal(run(1, 1)['Best suggestion'], 'cache')
  assert.equal(run(1, 1).Suggestions, 2)
  assert.equal(run(2, 1).Suggestions, 0)
  assert.equal(run(2, 2)['Best distance'], 2)
  assert.equal(run(3, 1)['Best suggestion'], 'queue')
})

test('synonym expansion visits each term once and a strength cutoff prevents multi-hop drift', () => {
  const strict = metrics('synonym-graph-expansion', { hops: 3, cutoff: 36 })
  assert.equal(strict['Terms explored'], 4)
  assert.equal(strict.Results, 'Sofa catalog, Couch fabrics, Lounge seating')
  const loose = metrics('synonym-graph-expansion', { hops: 3, cutoff: 21 })
  assert.match(String(loose.Results), /Airport lounge map/)
  assert.equal(metrics('synonym-graph-expansion', { hops: 0, cutoff: 1 })['Documents retrieved'], 1)
})

test('skip pointers retain every intersection and can reduce head comparisons at each supported stride', () => {
  const plain = metrics('posting-list-skips', { skip: 0 })
  assert.equal(plain['Matching IDs'], '16, 40, 48')
  assert.equal(plain['Skip jumps'], 0)
  for (let stride = 2; stride <= 6; stride++) {
    const fast = metrics('posting-list-skips', { skip: 1, stride })
    assert.equal(fast['Matching IDs'], plain['Matching IDs'])
    assert.ok(fast['Head comparisons'] < plain['Head comparisons'])
    assert.ok(Number(fast['Skip jumps']) > 0)
  }
})

test('MMR seeds with relevance and can favor diversity or raw relevance for later slots', () => {
  assert.equal(metrics('marginal-relevance-reranking', { relevance: 0, limit: 2 })['Rank order'], 'Cache basics → Network costs')
  assert.equal(metrics('marginal-relevance-reranking', { relevance: 100, limit: 2 })['Rank order'], 'Cache basics → Cache overview')
  assert.equal(metrics('marginal-relevance-reranking', { relevance: 0, limit: 1 })['Rank order'], 'Cache basics')
})

test('quantization can change the top result while the full precision ranking is independent of levels', () => {
  const coarse = metrics('quantized-vector-ranking', { levels: 3, direction: 6 })
  assert.equal(coarse['Exact winner'], 'Guide')
  assert.equal(coarse['Quantized winner'], 'Stream')
  const fine = metrics('quantized-vector-ranking', { levels: 16, direction: 6 })
  assert.equal(fine['Exact winner'], coarse['Exact winner'])
  assert.ok(Number(fine['Largest score error']) <= 1 / 30 + 0.0005)
  assert.equal(metrics('quantized-vector-ranking', { levels: 2, direction: 10 })['Quantized winner'], 'API')
})

test('corpus order breaks exact and quantized ties across all supported grid settings', () => {
  assert.equal(metrics('quantized-vector-ranking', { levels: 3, direction: 7 })['Exact winner'], 'API')
  assert.equal(metrics('quantized-vector-ranking', { levels: 7, direction: 5 })['Quantized winner'], 'Guide')
  const names = ['API', 'Guide', 'Stream', 'Queue']
  const vectors = [[76, 12], [61, 47], [32, 78], [46, 59]]
  const winner = (scores: number[]) => names[scores.indexOf(Math.max(...scores))]
  for (let levels = 2; levels <= 16; levels++) {
    const grid = Array.from({ length: levels }, (_, i) => i)
    // Select the nearest grid index by integer cross-products. Prefer the upper index on a distance tie.
    const nearest = (v: number) => grid.reduce((a, b) =>
      Math.abs(100 * b - v * (levels - 1)) <= Math.abs(100 * a - v * (levels - 1)) ? b : a)
    for (let direction = 0; direction <= 10; direction++) {
      const observed = metrics('quantized-vector-ranking', { levels, direction })
      const exact = vectors.map(([x, y]) => direction * x + (10 - direction) * y)
      const quantized = vectors.map(([x, y]) => direction * nearest(x) + (10 - direction) * nearest(y))
      assert.equal(observed['Exact winner'], winner(exact))
      assert.equal(observed['Quantized winner'], winner(quantized))
    }
  }
})

test('n-gram candidates use unpadded set Jaccard similarity including threshold equality', () => {
  // “routin” has four trigrams. Both close matches share all four and each adds one.
  assert.equal(metrics('character-ngram-candidates', { width: 3, cutoff: 80 }).Candidates, 'routing, routine')
  assert.equal(metrics('character-ngram-candidates', { width: 3, cutoff: 81 }).Candidates, 'None')
  assert.equal(metrics('character-ngram-candidates', { width: 4, cutoff: 80 }).Candidates, 'None')
  assert.equal(metrics('character-ngram-candidates', { width: 2, cutoff: 0 })['Candidate count'], 5)
})

test('trie completion ranks only reachable terminals by frequency and applies the display limit', () => {
  const wide = metrics('weighted-prefix-completion', { typed: 1, limit: 1 })
  assert.equal(wide.Suggestions, 'cloud')
  assert.equal(wide['Eligible terms'], 8)
  const narrow = metrics('weighted-prefix-completion', { typed: 5, limit: 2 })
  assert.equal(narrow.Suggestions, 'cache, cache key')
  assert.equal(narrow['Eligible terms'], 4)
  assert.ok(narrow['Subtree nodes visited'] < wide['Subtree nodes visited'])
})

test('Rocchio combines judged centroids with the original query and clips negative term weights', () => {
  assert.equal(metrics('rocchio-relevance-feedback', { positive: 0, negative: 5 })['Stream query weight'], '0.000')
  assert.equal(metrics('rocchio-relevance-feedback', { positive: 0, negative: 0 })['Top document'], 'Database manual')
  const run = metrics('rocchio-relevance-feedback', { positive: 20, negative: 5 })
  assert.equal(run['Database query weight'], '0.725')
  assert.equal(run['Stream query weight'], '1.775')
  assert.equal(run['Top document'], 'Stream handbook')
})

test('retrieval operating points use the returned set for precision and the full judged set for recall', () => {
  const top = metrics('retrieval-operating-point', { threshold: 0, limit: 2 })
  assert.equal(top.Precision, '50.0%')
  assert.equal(top.Recall, '25.0%')
  const all = metrics('retrieval-operating-point', { threshold: 0, limit: 8 })
  assert.equal(all.Precision, '50.0%')
  assert.equal(all.Recall, '100.0%')
  const empty = metrics('retrieval-operating-point', { threshold: 100, limit: 8 })
  assert.equal(empty.Precision, 'Undefined')
  assert.equal(empty.Recall, '0.0%')
})

test('drill-sideways counts exclude their own active facet and include the other restriction', () => {
  const { Results, ...counts } = metrics('drill-sideways-facets', { topic: 1, level: 2 })
  assert.equal(Results, 'Cache coherence')
  assert.deepEqual(counts, { 'Cache / routing options': '1 / 2', 'Intro / advanced options': '2 / 1' })
  assert.equal(metrics('drill-sideways-facets', { topic: 2, level: 2 })['Cache / routing options'], counts['Cache / routing options'])
  assert.equal(metrics('drill-sideways-facets', { topic: 0, level: 0 })['Intro / advanced options'], '3 / 3')
})
