import type { Experiment, Result } from './types.ts'
import { control, recordStep, report } from './model.ts'

const bm25: Experiment = {
  id: 'bm25-length-normalization',
  title: 'BM25 document ranking',
  question: 'When does a short note with two mentions of “router” outrank a long manual with seven?',
  controls: [control('saturation', 'Term saturation k1 (tenths)', 1, 30, 12), control('length', 'Length normalization b (tenths)', 0, 10, 8)],
  run({ saturation, length }) {
    const docs = [
      { name: 'Note', words: 12, tf: 2 }, { name: 'Manual', words: 90, tf: 7 },
      { name: 'Guide', words: 30, tf: 3 }, { name: 'Glossary', words: 28, tf: 0 },
    ]
    const avg = docs.reduce((total, doc) => total + doc.words, 0) / docs.length
    const df = docs.filter((doc) => doc.tf > 0).length
    const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5))
    const k1 = saturation / 10
    const b = length / 10
    const steps: Result['steps'] = []
    recordStep(steps, 'Measure the corpus', 'The term appears in ' + df + ' of 4 documents. Mean length is ' + avg + ' words.')
    const scored = docs.map((doc) => {
      const norm = 1 - b + b * doc.words / avg
      const score = idf * doc.tf * (k1 + 1) / (doc.tf + k1 * norm)
      recordStep(steps, 'Score ' + doc.name, doc.tf + ' occurrences in ' + doc.words + ' words give BM25 score ' + score.toFixed(4) + '.')
      return { name: doc.name, score }
    }).filter((doc) => doc.score > 0).sort((a, b) => b.score - a.score)
    return report({ 'Top document': scored[0].name, 'Top BM25 score': scored[0].score.toFixed(4), 'Rank order': scored.map((d) => d.name).join(' → ') }, steps,
      'BM25 saturates repeated terms and can discount long documents. Here one query term uses smoothed positive inverse document frequency.')
  },
}

const fusion: Experiment = {
  id: 'reciprocal-rank-fusion',
  title: 'Reciprocal rank fusion',
  question: 'How does a document appearing on two retrieval lists compete with each list’s first result?',
  controls: [control('depth', 'Results used from each list', 1, 4, 4), control('offset', 'Rank constant k', 1, 60, 10)],
  run({ depth, offset }) {
    const lists = [
      { name: 'Lexical', ids: ['API', 'Guide', 'Examples', 'Notes'] },
      { name: 'Semantic', ids: ['Tutorial', 'Guide', 'API', 'Examples'] },
    ]
    const scores = new Map<string, number>()
    const steps: Result['steps'] = []
    for (const list of lists) {
      list.ids.slice(0, depth).forEach((id, i) => {
        const contribution = 1 / (offset + i + 1)
        scores.set(id, (scores.get(id) ?? 0) + contribution)
        recordStep(steps, list.name + ' rank ' + (i + 1), id + ' gains ' + contribution.toFixed(4) + ' from its rank.')
      })
    }
    const ordered = [...scores].sort(([a, sa], [b, sb]) => sb - sa || a.localeCompare(b, 'en'))
    return report({ 'Top document': ordered[0][0], 'Fused score': ordered[0][1].toFixed(4), 'Rank order': ordered.map(([id]) => id).join(' → ') }, steps,
      'Add 1/(k + rank) once for every retrieved occurrence across lists. A document outside the selected depth gets no contribution from that list. Alphabetical order breaks ties.')
  },
}

const phrase: Experiment = {
  id: 'positional-phrase-search',
  title: 'Positional phrase matching',
  question: 'Which indexed documents contain “red green blue” in order, and how many intervening words should be allowed?',
  controls: [control('terms', 'Leading query terms to match', 2, 3, 3), control('gap', 'Maximum total intervening words', 0, 4, 1)],
  run({ terms, gap }) {
    const docs = [
      ['Sky', 'red green blue red green'],
      ['Shade', 'red deep green pale blue'],
      ['Reversed', 'blue green red'],
      ['Paint', 'red red green blue'],
    ]
    const query = ['red', 'green', 'blue'].slice(0, terms)
    const steps: Result['steps'] = []
    const hits: string[] = []
    let spans = 0
    for (const [name, body] of docs) {
      const words = body.split(' ')
      const positions = query.map((term) => words.flatMap((word, i) => word === term ? [i] : []))
      let paths = positions[0].map((pos) => [pos])
      for (const next of positions.slice(1)) {
        paths = paths.flatMap((path) => next.filter((p) => p > path[path.length - 1] && p - path[0] - path.length <= gap).map((p) => [...path, p]))
      }
      if (paths.length) hits.push(name)
      spans += paths.length
      recordStep(steps, 'Intersect positions in ' + name, '“' + body + '” yields ' + paths.length + ' ordered match(es)' +
        (paths.length ? ' at zero-based positions ' + paths.map((p) => '[' + p.join(',') + ']').join(', ') : '') + '.')
    }
    return report({ 'Matching documents': hits.length, 'Position matches': spans, Documents: hits.join(', ') || 'None' }, steps,
      'Every term must occur after its predecessor. The gap budget covers the whole match. A zero budget requires contiguous words.')
  },
}

function editDistance(left: string, right: string) {
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i)
  for (let i = 1; i <= left.length; i++) {
    const row = [i]
    for (let j = 1; j <= right.length; j++) {
      const substitution = previous[j - 1] + Number(left[i - 1] !== right[j - 1])
      row.push(Math.min(previous[j] + 1, row[j - 1] + 1, substitution))
    }
    previous = row
  }
  return previous[right.length]
}

const spelling: Experiment = {
  id: 'edit-distance-correction',
  title: 'Edit-distance spelling correction',
  question: 'Which vocabulary terms can repair a query within a fixed budget of insertions, deletions and substitutions?',
  controls: [control('query', 'Query (1 cahe, 2 cahce, 3 queues)', 1, 3, 1), control('edits', 'Maximum edits', 0, 3, 1)],
  run({ query, edits }) {
    const typed = ['cahe', 'cahce', 'queues'][query - 1]
    const dictionary = ['cache', 'case', 'cached', 'queue', 'queued']
    const steps: Result['steps'] = []
    const scores = dictionary.map((word) => {
      const distance = editDistance(typed, word)
      recordStep(steps, 'Align “' + typed + '” with “' + word + '”', distance + ' edit(s). ' + (distance <= edits ? 'Keep this candidate.' : 'Outside the edit budget.'))
      return { word, distance }
    }).filter((item) => item.distance <= edits).sort((a, b) => a.distance - b.distance)
    return report({ Suggestions: scores.length, 'Best suggestion': scores[0]?.word ?? 'None', 'Best distance': scores[0]?.distance ?? '—' }, steps,
      'Dynamic programming finds the minimum single-character edit count. The dictionary is in descending popularity order, which breaks distance ties. An adjacent swap costs two edits.')
  },
}

const synonyms: Experiment = {
  id: 'synonym-graph-expansion',
  title: 'Synonym graph expansion',
  question: 'How far should a search for “sofa” follow related dictionary entries before another sense of a word enters the results?',
  controls: [control('hops', 'Maximum dictionary hops', 0, 3, 2), control('cutoff', 'Minimum match strength (%)', 1, 100, 30)],
  run({ hops, cutoff }) {
    const graph: Record<string, string[]> = { sofa: ['couch'], couch: ['sofa', 'lounge'], lounge: ['couch', 'waiting-room'], 'waiting-room': ['lounge'] }
    const docs = [['Sofa catalog', 'sofa'], ['Couch fabrics', 'couch'], ['Lounge seating', 'lounge'], ['Airport lounge map', 'waiting-room']]
    const visited = new Map([['sofa', 0]])
    const queue = ['sofa']
    const steps: Result['steps'] = []
    for (let i = 0; i < queue.length; i++) {
      const term = queue[i]
      const distance = visited.get(term)!
      recordStep(steps, 'Expand ' + term, 'Distance ' + distance + ' from sofa. Match strength is ' + (100 * 0.6 ** distance).toFixed(1) + '%.')
      if (distance === hops) continue
      for (const neighbor of graph[term]) {
        if (visited.has(neighbor)) continue
        visited.set(neighbor, distance + 1)
        queue.push(neighbor)
      }
    }
    const hits = docs.filter(([, term]) => {
      const distance = visited.get(term)
      return distance !== undefined && 100 * 0.6 ** distance >= cutoff
    })
    return report({ 'Terms explored': visited.size, 'Documents retrieved': hits.length, Results: hits.map(([title]) => title).join(', ') }, steps,
      'Each hop retains 60% of the previous strength. Following “lounge” into its waiting-room sense illustrates query drift in a small hand-built vocabulary.')
  },
}

const intersection: Experiment = {
  id: 'posting-list-skips',
  title: 'Posting-list intersection with skips',
  question: 'Which document IDs contain both terms, and how many head comparisons can fixed skip pointers avoid?',
  controls: [control('skip', 'Use skip pointers (0 off, 1 on)', 0, 1, 1), control('stride', 'Posting positions per skip', 2, 6, 4)],
  run({ skip, stride }) {
    const dense = Array.from({ length: 24 }, (_, i) => 2 + i * 2)
    const sparse = [16, 27, 40, 48, 60]
    let i = 0
    let j = 0
    let comparisons = 0
    let jumps = 0
    const hits: number[] = []
    const steps: Result['steps'] = []
    while (i < dense.length && j < sparse.length) {
      comparisons++
      const a = dense[i]
      const b = sparse[j]
      if (a === b) {
        hits.push(a)
        recordStep(steps, 'Emit document ' + a, 'Both posting heads match. Advance both lists.')
        i++
        j++
      } else if (a > b) {
        recordStep(steps, 'Advance sparse list', 'Document ' + b + ' is below dense head ' + a + '.')
        j++
      } else if (skip && i % stride === 0 && i + stride < dense.length && dense[i + stride] <= b) {
        recordStep(steps, 'Follow skip pointer', 'Jump from ' + a + ' to ' + dense[i + stride] + ' without passing sparse head ' + b + '.')
        i += stride
        jumps++
      } else {
        recordStep(steps, 'Advance dense list', 'Document ' + a + ' is below sparse head ' + b + '.')
        i++
      }
    }
    return report({ 'Matching IDs': hits.join(', '), 'Head comparisons': comparisons, 'Skip jumps': jumps }, steps,
      'A skip may land on the other head but must never pass it. Head comparisons count iterations of the merge, excluding pointer checks and index construction.')
  },
}

const diversity: Experiment = {
  id: 'marginal-relevance-reranking',
  title: 'Diversity-aware reranking',
  question: 'Should the next search result be the closest query match or cover material the first result missed?',
  controls: [control('relevance', 'Relevance weight (%)', 0, 100, 50), control('limit', 'Result slots', 1, 4, 3)],
  run({ relevance, limit }) {
    const docs = ['Cache basics', 'Cache overview', 'Eviction policy', 'Network costs']
    const quality = [0.96, 0.93, 0.78, 0.58]
    const similarity = [[1, 0.95, 0.45, 0.09], [0.95, 1, 0.48, 0.12], [0.45, 0.48, 1, 0.26], [0.09, 0.12, 0.26, 1]]
    const selected = [0]
    const steps: Result['steps'] = []
    const weight = relevance / 100
    recordStep(steps, 'Seed with ' + docs[0], 'The best query match fills the first slot with relevance ' + quality[0] + '.')
    while (selected.length < limit) {
      const candidates = docs.flatMap((_, i) => {
        if (selected.includes(i)) return []
        const overlap = Math.max(...selected.map((j) => similarity[i][j]))
        return [{ i, overlap, score: weight * quality[i] - (1 - weight) * overlap }]
      }).sort((a, b) => b.score - a.score)
      const next = candidates[0]
      selected.push(next.i)
      recordStep(steps, 'Select ' + docs[next.i], 'Relevance ' + quality[next.i] + ', highest similarity to an earlier pick ' + next.overlap + ', marginal score ' + next.score.toFixed(3) + '.')
    }
    return report({ 'Rank order': selected.map((i) => docs[i]).join(' → '), 'Mean query relevance': (selected.reduce((sum, i) => sum + quality[i], 0) / selected.length).toFixed(3) }, steps,
      'Maximal marginal relevance penalizes the most redundant pairing with any earlier choice. This example uses fixed query and pairwise similarity scores.')
  },
}

const quantize: Experiment = {
  id: 'quantized-vector-ranking',
  title: 'Quantized vector ranking',
  question: 'Does rounding stored embeddings to a low-resolution grid change the nearest result under dot-product scoring?',
  controls: [control('levels', 'Quantization levels per dimension', 2, 16, 3), control('direction', 'Query weight on first dimension (tenths)', 0, 10, 6)],
  run({ levels, direction }) {
    // Store hundredths and compare integer score numerators to preserve ties.
    const docs = [
      { name: 'API', x: 76, y: 12 }, { name: 'Guide', x: 61, y: 47 },
      { name: 'Stream', x: 32, y: 78 }, { name: 'Queue', x: 46, y: 59 },
    ]
    const intervals = levels - 1
    const numerator = (x: number, y: number) => x * direction + y * (10 - direction)
    const steps: Result['steps'] = []
    const scores = docs.map(({ name, x, y }) => {
      const gridX = Math.round(x * intervals / 100)
      const gridY = Math.round(y * intervals / 100)
      const exactNumerator = numerator(x, y)
      const quantizedNumerator = numerator(gridX, gridY)
      const exact = exactNumerator / 1000
      const quantized = quantizedNumerator / (10 * intervals)
      recordStep(steps, 'Quantize ' + name, '[' + x / 100 + ', ' + y / 100 + '] maps to [' + (gridX / intervals).toFixed(3) + ', ' + (gridY / intervals).toFixed(3) + ']. Score changes from ' + exact.toFixed(3) + ' to ' + quantized.toFixed(3) + '.')
      return { name, exactNumerator, quantizedNumerator, scoreError: Math.abs(exact - quantized) }
    })
    const exact = [...scores].sort((a, b) => b.exactNumerator - a.exactNumerator)[0]
    const quantized = [...scores].sort((a, b) => b.quantizedNumerator - a.quantizedNumerator)[0]
    return report({ 'Exact winner': exact.name, 'Quantized winner': quantized.name, 'Largest score error': Math.max(...scores.map(doc => doc.scoreError)).toFixed(3) }, steps,
      'Only document vectors are rounded to equally spaced levels between 0 and 1. Both rankings use the same unrounded query. Corpus order breaks score ties.')
  },
}

function grams(text: string, size: number) {
  return new Set(Array.from({ length: Math.max(0, text.length - size + 1) }, (_, i) => text.slice(i, i + size)))
}

const ngrams: Experiment = {
  id: 'character-ngram-candidates',
  title: 'Character n-gram candidate matching',
  question: 'Which dictionary terms share enough character fragments with the incomplete query “routin”?',
  controls: [control('width', 'Characters per gram', 2, 4, 3), control('cutoff', 'Minimum Jaccard overlap (%)', 0, 100, 45)],
  run({ width, cutoff }) {
    const docs = ['routing', 'routine', 'router', 'roaming', 'runtimes']
    const target = grams('routin', width)
    const steps: Result['steps'] = []
    recordStep(steps, 'Split query into grams', [...target].join(', ') + '. Each distinct fragment counts once.')
    const scored = docs.map((word) => {
      const candidate = grams(word, width)
      const common = [...target].filter((g) => candidate.has(g)).length
      const union = target.size + candidate.size - common
      const score = common / union
      recordStep(steps, 'Measure overlap with ' + word, common + ' shared fragments in a union of ' + union + ' produce ' + (100 * score).toFixed(1) + '% overlap.')
      return { word, score }
    }).filter((d) => d.score * 100 >= cutoff).sort((a, b) => b.score - a.score)
    return report({ 'Candidate count': scored.length, Candidates: scored.map((d) => d.word).join(', ') || 'None' }, steps,
      'Jaccard similarity divides the number of shared grams by the number of distinct grams in either string. This model uses unpadded character fragments.')
  },
}

interface TrieNode {
  children: Map<string, TrieNode>
  completion?: { word: string; frequency: number }
}

const completion: Experiment = {
  id: 'weighted-prefix-completion',
  title: 'Frequency-ranked prefix completion',
  question: 'How does typing more of “cache” change the reachable suggestions and trie traversal work?',
  controls: [control('typed', 'Characters typed', 1, 5, 3), control('limit', 'Suggestion slots', 1, 5, 3)],
  run({ typed, limit }) {
    const history = [['cache', 50], ['cache key', 35], ['cache miss', 18], ['caching', 42], ['cached', 17], ['catalog', 67], ['capacity', 38], ['cloud', 72]] as const
    const root: TrieNode = { children: new Map() }
    for (const [word, frequency] of history) {
      let node = root
      for (const char of word) {
        if (!node.children.has(char)) node.children.set(char, { children: new Map() })
        node = node.children.get(char)!
      }
      node.completion = { word, frequency }
    }
    const prefix = 'cache'.slice(0, typed)
    const steps: Result['steps'] = []
    let node = root
    for (const char of prefix) {
      node = node.children.get(char)!
      recordStep(steps, 'Follow prefix character ' + char, 'Reached trie depth ' + (steps.length + 1) + '.')
    }
    const terminals: NonNullable<TrieNode['completion']>[] = []
    const pending = [node]
    let visited = 0
    while (pending.length) {
      const current = pending.pop()!
      visited++
      if (current.completion) terminals.push(current.completion)
      pending.push(...current.children.values())
    }
    terminals.sort((a, b) => b.frequency - a.frequency)
    const top = terminals.slice(0, limit)
    for (const item of top) recordStep(steps, 'Suggest ' + item.word, item.frequency + ' historical selections match prefix “' + prefix + '”.')
    return report({ Prefix: prefix, 'Eligible terms': terminals.length, 'Subtree nodes visited': visited, Suggestions: top.map((t) => t.word).join(', ') }, steps,
      'After following the prefix, the lookup scans only its subtree and ranks terminal terms by frequency. The traversal metric includes the prefix node and excludes index construction.')
  },
}

const feedback: Experiment = {
  id: 'rocchio-relevance-feedback',
  title: 'Rocchio relevance feedback',
  question: 'When do judged examples shift a two-topic query from database manuals toward stream-processing material?',
  controls: [control('positive', 'Relevant centroid weight (tenths)', 0, 20, 8), control('negative', 'Nonrelevant centroid weight (tenths)', 0, 5, 2)],
  run({ positive, negative }) {
    const judged = { relevant: [[0.2, 0.8], [0, 1]], nonrelevant: [[0.9, 0.1], [1, 0]] }
    const center = (docs: number[][]) => [0, 1].map((d) => docs.reduce((sum, doc) => sum + doc[d], 0) / docs.length)
    const pos = center(judged.relevant)
    const neg = center(judged.nonrelevant)
    const original = [1, 0]
    const query = original.map((v, i) => Math.max(0, v + positive / 10 * pos[i] - negative / 10 * neg[i]))
    const steps: Result['steps'] = []
    recordStep(steps, 'Average judged documents', 'Database and stream topic weights give relevant centroid [' + pos.join(', ') + '] and nonrelevant centroid [' + neg.join(', ') + '].')
    recordStep(steps, 'Move the query', 'Start at [1, 0], add the weighted relevant centroid, subtract the weighted nonrelevant centroid, and clip each coordinate at zero.')
    const docs = [{ title: 'Database manual', vector: [1, 0] }, { title: 'Data pipelines', vector: [0.8, 0.6] }, { title: 'Stream handbook', vector: [0.2, 0.98] }]
    const scored = docs.map(({ title, vector }) => {
      const dot = vector[0] * query[0] + vector[1] * query[1]
      const cosine = dot / (Math.hypot(...vector) * Math.hypot(...query))
      recordStep(steps, 'Rescore ' + title, 'Cosine similarity to the updated query is ' + cosine.toFixed(3) + '.')
      return { title, cosine }
    }).sort((a, b) => b.cosine - a.cosine)
    return report({ 'Top document': scored[0].title, 'Database query weight': query[0].toFixed(3), 'Stream query weight': query[1].toFixed(3) }, steps,
      'Rocchio adjusts the query using feedback from labeled examples. The candidate documents are held out from the examples used to compute the centroids.')
  },
}

const operatingPoint: Experiment = {
  id: 'retrieval-operating-point',
  title: 'Precision and recall operating point',
  question: 'What precision and recall does a ranked result set achieve after applying a score threshold and display limit?',
  controls: [control('threshold', 'Minimum retrieval score (out of 100)', 0, 100, 60), control('limit', 'Display limit', 1, 8, 5)],
  run({ threshold, limit }) {
    const judged = [
      { score: 97, relevant: true }, { score: 89, relevant: false }, { score: 86, relevant: true }, { score: 74, relevant: false },
      { score: 68, relevant: true }, { score: 51, relevant: true }, { score: 34, relevant: false }, { score: 18, relevant: false },
    ]
    let shown = 0
    let truePositives = 0
    const steps: Result['steps'] = []
    for (const doc of judged) {
      const eligible = doc.score >= threshold && shown < limit
      if (eligible) {
        shown++
        if (doc.relevant) truePositives++
      }
      recordStep(steps, (eligible ? 'Show' : 'Omit') + ' result scoring ' + doc.score, (doc.relevant ? 'Relevant' : 'Nonrelevant') + ' by human judgment. ' + truePositives + ' relevant results shown so far.')
    }
    const positives = judged.filter((d) => d.relevant).length
    return report({ 'Relevant returned': truePositives, 'Irrelevant returned': shown - truePositives, Precision: shown ? (100 * truePositives / shown).toFixed(1) + '%' : 'Undefined', Recall: (100 * truePositives / positives).toFixed(1) + '%' }, steps,
      'Precision uses returned documents as its denominator. Recall uses all four judged relevant documents. Precision is undefined when the retrieval set is empty.')
  },
}

const facets: Experiment = {
  id: 'drill-sideways-facets',
  title: 'Drill-sideways facet counts',
  question: 'After a learner filters a catalog by topic and level, which counts should the other filter options display?',
  controls: [control('topic', 'Topic (0 all, 1 cache, 2 routing)', 0, 2, 1), control('level', 'Level (0 all, 1 intro, 2 advanced)', 0, 2, 2)],
  run({ topic, level }) {
    const docs = [
      { name: 'Cache keys', topic: 1, level: 1 }, { name: 'Cache timeouts', topic: 1, level: 1 },
      { name: 'Cache coherence', topic: 1, level: 2 }, { name: 'First route', topic: 2, level: 1 },
      { name: 'Route preloading', topic: 2, level: 2 }, { name: 'Nested routing', topic: 2, level: 2 },
    ]
    const topics = [0, 0, 0]
    const levels = [0, 0, 0]
    const hits: string[] = []
    const steps: Result['steps'] = []
    for (const doc of docs) {
      const topicOk = !topic || doc.topic === topic
      const levelOk = !level || doc.level === level
      if (levelOk) topics[doc.topic]++
      if (topicOk) levels[doc.level]++
      if (topicOk && levelOk) hits.push(doc.name)
      recordStep(steps, 'Evaluate ' + doc.name, (topicOk && levelOk ? 'Shown. ' : 'Filtered out. ') +
        (levelOk ? 'Contributes to topic counts. ' : '') + (topicOk ? 'Contributes to level counts.' : ''))
    }
    return report({ Results: hits.join(', ') || 'None', 'Cache / routing options': topics.slice(1).join(' / '), 'Intro / advanced options': levels.slice(1).join(' / ') }, steps,
      'For each facet, count documents that satisfy all other selected facets. The displayed result list applies every filter.')
  },
}

export const retrieval: Experiment[] = [
  bm25, fusion, phrase, spelling, synonyms, intersection, diversity, quantize, ngrams,
  completion, feedback, operatingPoint, facets,
]
