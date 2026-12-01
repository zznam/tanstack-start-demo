import assert from 'node:assert/strict'
import test from 'node:test'
import { verification } from '../src/utils/workbench/verification.ts'

function run(id: string, settings: Record<string, number> = {}) {
  const experiment = verification.find(item => item.id === id)
  assert.ok(experiment, id)
  const defaults = Object.fromEntries(experiment.controls.map(c => [c.key, c.initial]))
  const { metrics, steps } = experiment.run({ ...defaults, ...settings })
  return { metrics: Object.fromEntries(metrics.map(({ label, value }) => [label, value])), steps }
}

test('pairwise suites exercise exactly their claimed interactions and reach full coverage at adequate budget', () => {
  for (let switches = 3; switches <= 5; switches++) for (let budget = 1; budget <= 12; budget++) {
    const { metrics } = run('pairwise-test-generation', { switches, budget })
    const rows = String(metrics.Suite).split(' · ')
    let interactions = 0
    for (let a = 0; a < switches; a++) for (let b = a + 1; b < switches; b++) {
      interactions += new Set(rows.map(row => row[a] + row[b])).size
    }
    assert.ok(rows.length <= budget)
    assert.equal(metrics['Pairs covered'], interactions)
    assert.equal(metrics['Possible pairs'], 2 * switches * (switches - 1))
    if (budget === 12) assert.equal(interactions, metrics['Possible pairs'])
  }
})

test('unique-cause MC/DC distinguishes covering both decisions from proving influence of every input', () => {
  const partial = run('decision-independence-coverage', { start: 0, count: 6 })
  assert.deepEqual(partial.metrics, { 'Independent conditions': 2, Evidence: 'A, C', 'Distinct decisions': 2 })
  const wrap = run('decision-independence-coverage', { start: 6, count: 8 })
  assert.equal(wrap.metrics.Evidence, 'A, B, C')
  assert.equal(run('decision-independence-coverage', { count: 1 }).metrics.Evidence, 'None')
})

test('different boundary probes distinguish early and late inclusive threshold mistakes', () => {
  const failed = (shift: number, strategy: number) => run('boundary-value-probes', { shift, strategy }).metrics['Failing ages']
  assert.equal(failed(-1, 1), 'None')
  assert.equal(failed(-1, 2), '64')
  assert.equal(failed(1, 1), '65')
  assert.equal(failed(1, 0), 'None')
  assert.equal(failed(0, 3), 'None')
})

test('mutation witnesses distinguish threshold errors, discount omission, rounding and unconditional discount', () => {
  const first = run('discount-mutation-testing', { examples: 1 })
  assert.equal(first.metrics['Mutants killed'], 1)
  assert.match(first.steps.at(-1)!.detail, /At subtotal 9/)
  const boundary = run('discount-mutation-testing', { examples: 2, threshold: 9 })
  assert.equal(boundary.metrics['Surviving mutants'], 'round up')
  const rounding = run('discount-mutation-testing', { examples: 3, threshold: 9 })
  assert.equal(rounding.metrics['Mutants killed'], 4)
})

test('greedy suite selection reports a feasible cover and compares the selected cost with the optimal subset', () => {
  const count = run('test-suite-set-cover', { weighted: 0 })
  assert.equal(count.metrics['Greedy cost'], 3)
  assert.equal(count.metrics['Minimum cost'], 2) // import + edit
  const cost = run('test-suite-set-cover')
  assert.equal(cost.metrics['Greedy cost'], 8)
  assert.equal(cost.metrics['Minimum cost'], 7) // import (4) + edit (3)
  assert.equal(run('test-suite-set-cover', { obligations: 4, weighted: 0 }).metrics.Suite, 'journey')
})

test('BFS produces a shortest invariant counterexample and accurately limits its verdict by the depth bound', () => {
  assert.equal(run('playback-invariant-check', { depth: 2 }).metrics.Verdict, 'Holds within bound')
  assert.equal(run('playback-invariant-check', { depth: 6 }).metrics['Shortest witness'], 'queue → play → clear')
  const correct = run('playback-invariant-check', { depth: 6, fault: 0 })
  assert.equal(correct.metrics.Verdict, 'Holds within bound')
  assert.equal(correct.metrics['States discovered'], 3)
})

test('sleep sets retain every terminal pair while compressing schedules of independent operations', () => {
  for (let length = 1; length <= 3; length++) for (const shared of [0, 1]) {
    const { metrics, steps } = run('sleep-set-interleavings', { length, shared })
    const count = [2, 6, 20][length - 1]
    assert.equal(metrics['All schedules'], count)
    assert.equal(metrics['Reduced schedules'], shared ? length + 1 : 1)
    assert.equal(metrics['Distinct final states'], shared ? length + 1 : 1)
    const comparison = /^Full search: (.+)\. Reduced search: (.+)\.$/.exec(steps.at(-1)!.detail)!
    assert.equal(comparison[1], comparison[2])
  }
})

test('delta debugging returns a failure that needs every remaining editor action for either fixture', () => {
  for (const fixture of [1, 2]) for (let grain = 2; grain <= 5; grain++) {
    const { metrics } = run('editor-trace-delta-debugging', { fixture, grain })
    assert.equal(metrics['Reduced actions'], 3)
    assert.match(String(metrics.Witness), /^save → add [ABC] → restore$/)
    assert.ok(Number(metrics['Starting actions']) > 3)
  }
})

test('typed shrinking retains a failing adjacent repeat and optionally minimizes its values', () => {
  for (let seed = 2; seed <= 20; seed++) {
    const structured = run('roundtrip-property-shrinking', { seed, numbers: 0 })
    assert.equal(structured.metrics.Counterexample, '[' + seed + ', ' + seed + ']')
    const numeric = run('roundtrip-property-shrinking', { seed, numbers: 1 })
    assert.equal(numeric.metrics.Counterexample, '[0, 0]')
    assert.equal(numeric.metrics['Decoded output'], '[0]')
  }
})

test('bounded contract checks detect stronger preconditions and weaker output guarantees independently', () => {
  const narrower = run('contract-refinement-check', { minimum: -1, tolerance: 0 })
  assert.equal(narrower.metrics['Inherited inputs rejected'], 2)
  assert.equal(narrower.metrics['Accepted inputs with excess output'], 0)
  const looser = run('contract-refinement-check', { minimum: -5, tolerance: 2 })
  assert.equal(looser.metrics['Inherited inputs rejected'], 0)
  assert.equal(looser.metrics['Accepted inputs with excess output'], 7)
  assert.equal(run('contract-refinement-check', { minimum: -5, tolerance: 0 }).metrics.Verdict, 'Refines base contract')
})

test('state-machine walk counts unique source/action pairs including no-ops and preserves earlier prefixes', () => {
  const longer = run('seeded-state-machine-coverage', { seed: 31, length: 24 })
  const shorter = run('seeded-state-machine-coverage', { seed: 31, length: 7 })
  assert.deepEqual(longer.steps.slice(0, shorter.steps.length), shorter.steps)
  const labels = new Set(longer.steps.map(step => step.action))
  assert.equal(longer.metrics['Covered transitions'], labels.size)
  assert.equal(longer.metrics['Missing transitions'], 12 - labels.size)
  assert.match(longer.steps[0].detail, /Cursor goes to 0/)
  assert.equal(longer.metrics['Visited positions'], 4)
})

test('retry probabilities separate independent from persistent failures and handle no-retry and endpoint cases', () => {
  const independent = run('retry-failure-probability', { failure: 50, retries: 2 })
  assert.deepEqual(independent.metrics, { 'Independent red builds (%)': 12.5, 'Persistent red builds (%)': 50, 'Mean independent attempts': 1.75 })
  assert.equal(run('retry-failure-probability', { retries: 0 }).metrics['Independent red builds (%)'], 25)
  assert.equal(run('retry-failure-probability', { failure: 0 }).metrics['Mean independent attempts'], 1)
  assert.equal(run('retry-failure-probability', { failure: 100, retries: 5 }).metrics['Mean independent attempts'], 6)
})

test('metamorphic checks expose distinct faults with permutation, translation and sign reversal', () => {
  assert.equal(run('median-metamorphic-relations').metrics['Passed relations'], 3)
  assert.equal(run('median-metamorphic-relations', { variant: 1 }).metrics['Failed relations'], 'Rotation')
  assert.equal(run('median-metamorphic-relations', { variant: 2, offset: 6 }).metrics['Failed relations'], 'Translation, Sign reversal')
  assert.equal(run('median-metamorphic-relations', { variant: 2, offset: 0 }).metrics['Failed relations'], 'Sign reversal')
})
