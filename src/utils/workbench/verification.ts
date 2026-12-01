import { control, trace } from './model.ts'
import type { Experiment } from './types.ts'

const pairwise: Experiment = {
  id: 'pairwise-test-generation',
  title: 'Pairwise test generation',
  question: 'How many two-switch interactions can a greedy suite exercise within a fixed number of configuration tests?',
  controls: [control('switches', 'Binary switches (A through E)', 3, 5, 4), control('budget', 'Test budget', 1, 12, 5)],
  run({ switches, budget }) {
    const t = trace()
    const rows = Array.from({ length: 2 ** switches }, (_, n) => n.toString(2).padStart(switches, '0'))
    const candidates = rows.map(row => {
      const pairs: string[] = []
      for (let a = 0; a < switches; a++) for (let b = a + 1; b < switches; b++) pairs.push(a + ':' + row[a] + '/' + b + ':' + row[b])
      return { row, pairs }
    })
    const remaining = new Set(candidates.flatMap(candidate => candidate.pairs))
    const total = remaining.size
    const chosen: string[] = []
    while (remaining.size && chosen.length < budget) {
      const options = candidates.map(({ row, pairs }) => ({ row, gain: pairs.filter(pair => remaining.has(pair)) }))
      const best = options.reduce((a, b) => b.gain.length > a.gain.length ? b : a)
      for (const pair of best.gain) remaining.delete(pair)
      chosen.push(best.row)
      t.record('Exercise ' + best.row, `Covers ${best.gain.length} fresh two-switch value combinations. ${remaining.size} remain uncovered.`)
    }
    return t.finish({ 'Tests selected': chosen.length, 'Pairs covered': total - remaining.size, 'Possible pairs': total, Suite: chosen.join(' · ') },
      'A row enables or disables each switch in alphabetical order. The greedy step maximizes new two-way coverage, with the lowest binary row breaking ties. All switch combinations are feasible.')
  },
}

const independence: Experiment = {
  id: 'decision-independence-coverage',
  title: 'Decision independence evidence',
  question: 'Which conditions have a pair of tests showing that changing that condition alone changes A AND (B OR C)?',
  controls: [control('start', 'First input row (binary index)', 0, 7, 0), control('count', 'Consecutive rows to run', 1, 8, 6)],
  run({ start, count }) {
    const t = trace()
    const rows = Array.from({ length: count }, (_, i) => (start + i) % 8)
    const bits = (row: number) => row.toString(2).padStart(3, '0')
    const decision = (row: number) => Boolean((row & 4) && (row & 3))
    for (const row of rows) t.record('Run ' + bits(row), 'Decision is ' + decision(row) + '.')
    const proven: string[] = []
    for (const [index, name] of ['A', 'B', 'C'].entries()) {
      const mask = 1 << (2 - index)
      const first = rows.find(row => rows.includes(row ^ mask) && decision(row) !== decision(row ^ mask))
      if (first !== undefined) {
        proven.push(name)
        t.record('Prove ' + name, `${bits(first)} and ${bits(first ^ mask)} differ only in ${name} and produce different decisions.`)
      } else t.record('Missing pair for ' + name, 'The selected rows contain no independent decision flip for this condition.')
    }
    return t.finish({ 'Independent conditions': proven.length, Evidence: proven.join(', ') || 'None', 'Distinct decisions': new Set(rows.map(decision)).size },
      'Unique-cause modified condition/decision coverage needs a separate witness pair for each condition. Inputs are complete Boolean assignments, so the two outcomes alone cannot establish independence.')
  },
}

const boundaries: Experiment = {
  id: 'boundary-value-probes',
  title: 'Boundary-value testing',
  question: 'Which age probes detect a senior fare threshold implemented one year earlier or later than the specified age of 65?',
  controls: [control('strategy', 'Probes (0 interiors, 1 thresholds, 2 neighbors, 3 all)', 0, 3, 1), control('shift', 'Implementation threshold shift (years)', -1, 1, 1)],
  run({ strategy, shift }) {
    const t = trace()
    const interiors = [6, 35, 80], thresholds = [12, 65], neighbors = [11, 13, 64, 66]
    const ages = [interiors, thresholds, neighbors, [...interiors, ...thresholds, ...neighbors].sort((a, b) => a - b)][strategy]
    const fare = (age: number, senior: number) => age < 12 ? 'child' : age >= senior ? 'senior' : 'adult'
    const mismatches: number[] = []
    for (const age of ages) {
      const expected = fare(age, 65)
      const actual = fare(age, 65 + shift)
      if (expected !== actual) mismatches.push(age)
      t.record('Probe age ' + age, `Specified fare ${expected}. Actual fare ${actual}.`)
    }
    return t.finish({ 'Ages tested': ages.length, Mismatches: mismatches.length, 'Failing ages': mismatches.join(', ') || 'None' },
      'The child threshold is fixed at 12. A one-year error at the senior boundary can produce a single failing integer age even when every representative interior case passes.')
  },
}

const mutation: Experiment = {
  id: 'discount-mutation-testing',
  title: 'Mutation testing a discount',
  question: 'Which deliberately altered discount implementations can the selected invoice examples distinguish from the reference?',
  controls: [control('threshold', 'Discount threshold (credits)', 5, 15, 10), control('examples', 'Number of ordered test cases', 1, 5, 3)],
  run({ threshold, examples }) {
    const t = trace()
    const discount = (x: number) => x - Math.floor(x / 3)
    const reference = (x: number) => x >= threshold ? discount(x) : x
    const mutants = [
      { name: 'strict threshold', price: (x: number) => x > threshold ? discount(x) : x },
      { name: 'round up', price: (x: number) => x >= threshold ? x - Math.ceil(x / 3) : x },
      { name: 'omit discount', price: (x: number) => x },
      { name: 'always discount', price: discount },
    ]
    const cases = [threshold - 1, threshold, threshold + 1, threshold + 4, 0].slice(0, examples)
    const survivors: string[] = []
    for (const mutant of mutants) {
      const witness = cases.find(x => mutant.price(x) !== reference(x))
      if (witness === undefined) {
        survivors.push(mutant.name)
        t.record('Survives: ' + mutant.name, 'Matches the reference on every selected subtotal: ' + cases.join(', ') + '.')
      } else t.record('Kill: ' + mutant.name, `At subtotal ${witness} the mutant returns ${mutant.price(witness)} credits. Expected ${reference(witness)}.`)
    }
    return t.finish({ 'Mutants killed': mutants.length - survivors.length, 'Surviving mutants': survivors.join(', ') || 'None', 'Invoice cases': cases.join(', ') },
      'At or above the threshold the reference subtracts one third of the subtotal, rounded down to whole credits. A surviving mutant agrees on this suite and may still disagree on other inputs.')
  },
}

const suiteCover: Experiment = {
  id: 'test-suite-set-cover',
  title: 'Coverage-preserving suite selection',
  question: 'Which tests cover every requested obligation, and how does the greedy choice compare with the least-cost subset?',
  controls: [control('obligations', 'Required obligations (first N letters)', 4, 7, 7), control('weighted', 'Cost (0 test count, 1 runtime)', 0, 1, 1)],
  run({ obligations, weighted }) {
    const t = trace()
    const tests = [
      { name: 'journey', covers: 'ABCD', time: 8 }, { name: 'import', covers: 'ABEF', time: 4 },
      { name: 'edit', covers: 'CDG', time: 3 }, { name: 'save', covers: 'AE', time: 1 },
      { name: 'export', covers: 'FG', time: 2 }, { name: 'review', covers: 'BC', time: 2 },
    ]
    const required = 'ABCDEFG'.slice(0, obligations)
    const missing = new Set(required)
    const cost = (item: typeof tests[number]) => weighted ? item.time : 1
    const selected: string[] = []
    let total = 0
    while (missing.size) {
      const choices = tests.map(item => ({ item, fresh: [...item.covers].filter(letter => missing.has(letter)) }))
      const best = choices.reduce((a, b) => b.fresh.length * cost(a.item) > a.fresh.length * cost(b.item) ? b : a)
      for (const letter of best.fresh) missing.delete(letter)
      total += cost(best.item)
      selected.push(best.item.name)
      t.record('Keep ' + best.item.name, `Covers new obligations ${best.fresh.join(', ')} for ${cost(best.item)} cost units.`)
    }
    let optimal = Infinity
    for (let mask = 1; mask < 2 ** tests.length; mask++) {
      const subset = tests.filter((_, i) => mask & (1 << i))
      const covered = new Set(subset.flatMap(item => [...item.covers]))
      if ([...required].every(letter => covered.has(letter))) optimal = Math.min(optimal, subset.reduce((sum, item) => sum + cost(item), 0))
    }
    t.record('Check all 63 nonempty subsets', 'Least cost covering ' + required + ' is ' + optimal + '.')
    return t.finish({ Suite: selected.join(', '), 'Greedy cost': total, 'Minimum cost': optimal, 'Coverage obligations': required },
      'Greedy selection maximizes new obligations per unit cost, with ties resolved in fixture order. Exact enumeration is practical here because the pool has only six tests.')
  },
}

const modelCheck: Experiment = {
  id: 'playback-invariant-check',
  title: 'Finite-state invariant checking',
  question: 'Can any sequence of playlist actions leave playback running after the queue becomes empty?',
  controls: [control('depth', 'Maximum actions in a sequence', 1, 6, 3), control('fault', 'Clear keeps playback running (0 off, 1 on)', 0, 1, 1)],
  run({ depth, fault }) {
    const t = trace()
    type State = { queued: boolean; playing: boolean }
    const key = (s: State) => Number(s.queued) + '/' + Number(s.playing)
    const transitions = (s: State) => [
      { action: 'queue', state: { ...s, queued: true } }, { action: 'play', state: { ...s, playing: s.queued } },
      { action: 'stop', state: { ...s, playing: false } }, { action: 'clear', state: { queued: false, playing: Boolean(fault && s.playing) } },
    ]
    const initial = { queued: false, playing: false }
    const queue = [{ state: initial, path: [] as string[] }]
    const seen = new Set([key(initial)])
    let witness: string[] = []
    for (const { state, path } of queue) {
      t.record('Visit ' + (path.join(' → ') || 'initial state'), `Has queued track: ${state.queued}. Playing: ${state.playing}.`)
      if (state.playing && !state.queued) { witness = path; break }
      if (path.length === depth) continue
      for (const next of transitions(state)) {
        const id = key(next.state)
        if (seen.has(id)) continue
        seen.add(id)
        queue.push({ state: next.state, path: [...path, next.action] })
      }
    }
    return t.finish({ Verdict: witness.length ? 'Violated' : 'Holds within bound', 'States discovered': seen.size, 'Shortest witness': witness.join(' → ') || 'None' },
      'Breadth-first search checks each reachable state at its shallowest depth. States merge when their queue and playback flags match. A reported witness lists actions from the empty, stopped player.')
  },
}

const interleavings: Experiment = {
  id: 'sleep-set-interleavings',
  title: 'Partial-order reduction',
  question: 'How many task schedules must a sleep-set search run to preserve final states when actions on different cells commute?',
  controls: [control('length', 'Actions per task', 1, 3, 2), control('shared', 'First B action writes A’s cell (0 off, 1 on)', 0, 1, 0)],
  run({ length, shared }) {
    const t = trace()
    type Action = { name: string; task: number; cell: number; multiply: boolean; amount: number }
    const plans: Action[][] = [0, 1].map(task => Array.from({ length }, (_, i) => ({
      name: (task ? 'B' : 'A') + (i + 1), task,
      cell: task === 1 && shared && i === 0 ? 0 : task,
      multiply: task === 1 && i % 2 === 0,
      amount: i + 2,
    })))
    const independent = (a: Action, b: Action) => a.task !== b.task && a.cell !== b.cell
    function explore(reduce: boolean) {
      let schedules = 0
      const final = new Set<string>()
      function visit(next: number[], cells: number[], sleep: Action[], path: string[]) {
        if (path.length === 2 * length) {
          schedules++
          final.add(cells.join(','))
          if (reduce) t.record('Run ' + path.join(' → '), 'Final cells [' + cells.join(', ') + '].')
          return
        }
        const skipped = [...sleep]
        for (const task of [0, 1]) {
          const action = plans[task][next[task]]
          if (!action || skipped.includes(action)) continue
          const advanced = [...next]
          advanced[task]++
          const values = [...cells]
          values[action.cell] = action.multiply ? values[action.cell] * action.amount : values[action.cell] + action.amount
          visit(advanced, values, skipped.filter(other => independent(action, other)), [...path, action.name])
          if (reduce) skipped.push(action)
        }
      }
      visit([0, 0], [1, 1], [], [])
      return { schedules, final }
    }
    const full = explore(false)
    const reduced = explore(true)
    t.record('Compare terminal states', `Full search: ${[...full.final].sort().join(' / ')}. Reduced search: ${[...reduced.final].sort().join(' / ')}.`)
    return t.finish({ 'All schedules': full.schedules, 'Reduced schedules': reduced.schedules, 'Distinct final states': reduced.final.size },
      'Both cells start at one. A adds 2, 3, 4 in order. B multiplies by 2, adds 3, then multiplies by 4, truncated to the chosen length. Independent actions can sleep across one another. Actions from one task always retain program order.')
  },
}

const delta: Experiment = {
  id: 'editor-trace-delta-debugging',
  title: 'Delta debugging an editor trace',
  question: 'Which actions are sufficient to reproduce an editor restoring the wrong saved text after later edits?',
  controls: [control('fixture', 'Starting trace (1 short, 2 extended)', 1, 2, 2), control('grain', 'Initial number of chunks', 2, 5, 2)],
  run({ fixture, grain }) {
    const t = trace()
    const initial = fixture === 1 ? ['read', 'save', 'add A', 'read', 'restore', 'read']
      : ['add B', 'read', 'save', 'read', 'add A', 'add C', 'read', 'restore', 'read']
    const replay = (events: string[], alias: boolean) => {
      let text: string[] = []
      let saved: string[] | undefined
      for (const event of events) {
        if (event.startsWith('add ')) text.push(event.slice(4))
        else if (event === 'save') saved = alias ? text : [...text]
        else if (event === 'restore' && saved) text = [...saved]
      }
      return text.join('')
    }
    const fails = (events: string[]) => replay(events, true) !== replay(events, false)
    let current = initial
    let pieces = Math.min(grain, current.length)
    let checks = 0
    while (current.length >= 2) {
      let smaller: string[] | undefined
      for (let i = 0; i < pieces; i++) {
        const start = Math.floor(i * current.length / pieces)
        const end = Math.floor((i + 1) * current.length / pieces)
        const candidate = [...current.slice(0, start), ...current.slice(end)]
        const reproduces = fails(candidate)
        checks++
        t.record(reproduces ? 'Discard chunk' : 'Keep chunk', `Removing actions ${start + 1} through ${end} ${reproduces ? 'preserves' : 'loses'} the mismatch.`)
        if (reproduces) { smaller = candidate; break }
      }
      if (smaller) {
        current = smaller
        pieces = Math.min(current.length, Math.max(2, pieces - 1))
      } else if (pieces === current.length) break
      else pieces = Math.min(current.length, pieces * 2)
    }
    return t.finish({ 'Starting actions': initial.length, 'Reduced actions': current.length, Witness: current.join(' → '), 'Candidate replays': checks },
      'The reference saves a copy. The faulty editor retains a live alias. Chunk removal preserves the original ordering. At termination every remaining single action is necessary to reproduce the final-text mismatch.')
  },
}

const shrinking: Experiment = {
  id: 'roundtrip-property-shrinking',
  title: 'Shrinking a failed round-trip property',
  question: 'How small can a counterexample become when a run-length decoder incorrectly emits one item for every run?',
  controls: [control('seed', 'Repeated input value', 2, 20, 9), control('numbers', 'Shrink integer values (0 off, 1 on)', 0, 1, 1)],
  run({ seed, numbers }) {
    const t = trace()
    let input = [seed + 7, 1, seed, seed, seed + 1, seed + 3]
    const decodeFaultily = (list: number[]) => {
      const encoded: { value: number; count: number }[] = []
      for (const value of list) {
        const last = encoded[encoded.length - 1]
        if (last?.value === value) last.count++
        else encoded.push({ value, count: 1 })
      }
      return encoded.map(run => run.value)
    }
    const fails = (list: number[]) => decodeFaultily(list).length !== list.length
    let accepted = 0
    t.record('Check round trip', `[${input}] decodes as [${decodeFaultily(input)}].`)
    for (let i = 0; i < input.length;) {
      const candidate = input.filter((_, pos) => pos !== i)
      if (fails(candidate)) {
        input = candidate
        accepted++
        i = 0
        t.record('Delete an element', `[${input}] still fails the round trip.`)
      } else i++
    }
    while (numbers && input.some(value => value > 0)) {
      const candidate = input.map(value => Math.floor(value / 2))
      if (!fails(candidate)) break
      input = candidate
      accepted++
      t.record('Halve all values', `[${input}] still decodes as [${decodeFaultily(input)}].`)
    }
    return t.finish({ Counterexample: '[' + input.join(', ') + ']', 'Decoded output': '[' + decodeFaultily(input).join(', ') + ']', 'Accepted shrinks': accepted },
      'Deletions shrink the input structure. Halving every value together can shrink repeated values while preserving equality. Here the faulty decoder only drops entries, so a length difference detects the failed round trip.')
  },
}

const refinement: Experiment = {
  id: 'contract-refinement-check',
  title: 'Contract refinement',
  question: 'Can a replacement sensor contract accept every inherited input while keeping all its permitted outputs within the original tolerance?',
  controls: [control('minimum', 'Replacement minimum input', -5, 0, -3), control('tolerance', 'Replacement output tolerance', 0, 3, 1)],
  run({ minimum, tolerance }) {
    const t = trace()
    let rejected = 0
    let unsafe = 0
    for (let input = -3; input <= 3; input++) {
      if (input < minimum) {
        rejected++
        t.record('Reject inherited input ' + input, `The base accepts [−3, 3]. The replacement accepts [${minimum}, 5].`)
        continue
      }
      const outputs = Array.from({ length: 2 * tolerance + 1 }, (_, i) => input - tolerance + i)
      const witness = outputs.find(value => Math.abs(input - value) > 1)
      if (witness !== undefined) unsafe++
      t.record('Check outputs for ' + input, witness !== undefined
        ? `Permitted replacement output ${witness} falls outside inherited interval [${input - 1}, ${input + 1}].`
        : `Every permitted replacement output [${outputs.join(', ')}] lies within one unit of the input.`)
    }
    return t.finish({ Verdict: rejected || unsafe ? 'Incompatible' : 'Refines base contract', 'Inherited inputs rejected': rejected, 'Accepted inputs with excess output': unsafe },
      'The base permits integer inputs from −3 through 3 and integer outputs within one unit of each input. Substitution requires an equally permissive or weaker precondition and an equally strong or stronger output guarantee on inherited inputs.')
  },
}

const generation: Experiment = {
  id: 'seeded-state-machine-coverage',
  title: 'Generated state-machine coverage',
  question: 'How many labeled cursor transitions does a reproducible generated action sequence exercise, including boundary no-ops?',
  controls: [control('seed', 'Generator seed', 1, 31, 7), control('length', 'Generated actions', 1, 24, 12)],
  run({ seed, length }) {
    const t = trace()
    const visited = new Set([0])
    const edges = new Set<string>()
    let state = 0
    let random = seed
    for (let i = 0; i < length; i++) {
      random = (random * 17 + 11) % 97
      const action = ['left', 'right', 'home'][random % 3]
      const next = action === 'left' ? Math.max(0, state - 1) : action === 'right' ? Math.min(3, state + 1) : 0
      const id = state + '/' + action
      const fresh = !edges.has(id)
      edges.add(id)
      visited.add(next)
      t.record(action + ' at ' + state, `Cursor goes to ${next}. ${fresh ? 'First' : 'Repeated'} coverage of this state/action pair.`)
      state = next
    }
    return t.finish({ 'Visited positions': visited.size, 'Covered transitions': edges.size, 'Missing transitions': 12 - edges.size, 'Final position': state },
      'The four cursor positions each accept left, right, and home. Coverage distinguishes actions even when they reach the same position. Reusing a seed reproduces the action sequence.')
  },
}

const retry: Experiment = {
  id: 'retry-failure-probability',
  title: 'Flaky-test retry probability',
  question: 'How much can retrying reduce a red build when failures are independent, compared with a fault that persists for an entire build?',
  controls: [control('failure', 'Single-attempt failure probability (%)', 0, 100, 25), control('retries', 'Additional attempts allowed', 0, 5, 2)],
  run({ failure, retries }) {
    const t = trace()
    const probability = failure / 100
    let reach = 1
    let expectedRuns = 0
    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      expectedRuns += reach
      const passed = reach * (1 - probability)
      reach *= probability
      t.record('Attempt ' + attempt, `Independent failures: ${(100 * passed).toFixed(4)}% of all builds pass on this attempt, and ${(100 * reach).toFixed(4)}% have failed every attempt so far.`)
    }
    t.record('Compare persistent faults', `If the first failure persists for the entire build, all retries also fail on the same ${failure}% of builds.`)
    return t.finish({ 'Independent red builds (%)': +(100 * reach).toFixed(6), 'Persistent red builds (%)': failure, 'Mean independent attempts': +expectedRuns.toFixed(6) },
      'Both models share the same marginal first-attempt failure probability and stop on success. The independent result multiplies failure probabilities. A persistent fault is perfectly correlated across attempts. Displayed probabilities are rounded.')
  },
}

const metamorphic: Experiment = {
  id: 'median-metamorphic-relations',
  title: 'Metamorphic tests for a median',
  question: 'Which median implementations violate relationships that should hold when measurements are reordered, translated, or negated?',
  controls: [control('variant', 'Method (0 sorted median, 1 middle input, 2 median magnitude)', 0, 2, 0), control('offset', 'Translation offset', 0, 6, 3)],
  run({ variant, offset }) {
    const t = trace()
    const input = [-3, 9, 2, 6, -4]
    const middle = (list: number[]) => list[Math.floor(list.length / 2)]
    const evaluate = (list: number[]) => variant === 1 ? middle(list)
      : middle(list.map(value => variant === 2 ? Math.abs(value) : value).sort((a, b) => a - b))
    const original = evaluate(input)
    const cases = [
      { name: 'Rotation', values: [...input.slice(1), input[0]], expected: original },
      { name: 'Translation', values: input.map(value => value + offset), expected: original + offset },
      { name: 'Sign reversal', values: input.map(value => -value), expected: -original },
    ]
    const failed: string[] = []
    for (const check of cases) {
      const actual = evaluate(check.values)
      if (actual !== check.expected) failed.push(check.name)
      t.record(check.name + (actual === check.expected ? ' passes' : ' fails'), `Base output ${original}. On [${check.values}] the relation predicts ${check.expected} and the implementation returns ${actual}.`)
    }
    return t.finish({ 'Passed relations': cases.length - failed.length, 'Failed relations': failed.join(', ') || 'None', 'Base output': original },
      'For an odd-sized list the median is invariant to order, translates with its inputs, and negates under sign reversal. These checks compare related executions and passing them on one fixture does not establish correctness.')
  },
}

export const verification: Experiment[] = [
  pairwise, independence, boundaries, mutation, suiteCover, modelCheck, interleavings,
  delta, shrinking, refinement, generation, retry, metamorphic,
]
