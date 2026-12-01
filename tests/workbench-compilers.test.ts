import assert from 'node:assert/strict'
import test from 'node:test'
import { compilers } from '../src/utils/workbench/compilers.ts'

function run(id: string, settings: Record<string, number> = {}) {
  const experiment = compilers.find(item => item.id === id)
  assert.ok(experiment, id)
  const defaults = Object.fromEntries(experiment.controls.map(control => [control.key, control.initial]))
  const { metrics, steps } = experiment.run({ ...defaults, ...settings })
  return { metrics: Object.fromEntries(metrics.map(({ label, value }) => [label, value])), steps }
}

test('lexer chooses the longest operator and keeps identifiers with keyword prefixes intact', () => {
  const modern = run('maximal-munch-lexer')
  assert.equal(modern.metrics.Tokens, 'if · ifx · === · == · value')
  assert.deepEqual(modern.steps.slice(0, 2).map(step => step.action), ['Keyword if', 'Identifier ifx'])
  const legacy = run('maximal-munch-lexer', { strict: 0 })
  assert.equal(legacy.metrics.Tokens, 'if · ifx · == · == · = · value')
  for (let length = 1; length <= 7; length++) {
    assert.equal(run('maximal-munch-lexer', { length }).metrics['Operator tokens'], Math.ceil(length / 3))
  }
})

test('precedence parser respects multiplication, parentheses and left association at equal precedence', () => {
  const normal = run('precedence-climbing-parser')
  assert.equal(normal.metrics['Syntax tree'], '((2 + (3 * 4)) - 1)')
  assert.equal(normal.metrics.Value, 13)
  const grouped = run('precedence-climbing-parser', { group: 1 })
  assert.equal(grouped.metrics['Syntax tree'], '(((2 + 3) * 4) - 1)')
  assert.equal(grouped.metrics.Value, 19)
})

test('a closure follows the nearest lexical slot and observes its post-capture write', () => {
  const block = run('lexical-closure-binding')
  assert.equal(block.metrics['Captured scope'], 'block')
  assert.equal(block.metrics['Closure result'], 6)
  const outer = run('lexical-closure-binding', { shadow: 0, change: 7 })
  assert.equal(outer.metrics['Value when captured'], 10)
  assert.equal(outer.metrics['Closure result'], 17)
  assert.match(outer.steps[0].detail, /Continue to the enclosing scope/)
})

test('specialization propagates constants to downstream expressions without changing any result', () => {
  for (let arg = 1; arg <= 9; arg++) {
    const dynamic = run('constant-propagation', { arg })
    const known = run('constant-propagation', { arg, known: 1 })
    assert.equal(dynamic.metrics['Runtime operations'], 2)
    assert.equal(known.metrics['Folded operations'], 3)
    assert.equal(known.metrics['Runtime operations'], 0)
    assert.equal(known.metrics['Returned value'], 3 * arg + 1)
    assert.equal(known.metrics['Returned value'], dynamic.metrics['Returned value'])
  }
})

test('dead-code pass removes overwritten assignments but preserves diagnostic effects and dependencies', () => {
  const normal = run('liveness-dead-code')
  assert.equal(normal.metrics['Remaining program'], 'a = input + 1 → answer = a + 3 → return answer')
  const diagnostic = run('liveness-dead-code', { diagnostic: 1 })
  assert.equal(diagnostic.metrics['Removed instructions'], 1)
  assert.match(String(diagnostic.metrics['Remaining program']), /scratch = a \* 2.*emit\(scratch\)/)
  const alternate = run('liveness-dead-code', { alternate: 1 })
  assert.equal(alternate.metrics['Remaining program'], 'a = input + 1 → scratch = a * 2 → return scratch')
})

test('linear scan evicts the longest live value and reuses registers exactly at interval ends', () => {
  const pressure = run('linear-scan-registers')
  assert.equal(pressure.metrics['Spill order'], 'A')
  assert.match(pressure.steps.find(step => step.action === 'Allocate C')!.detail, /Evict A/)
  const shortA = run('linear-scan-registers', { end: 3 })
  assert.equal(shortA.metrics['Spill order'], 'B')
  const roomy = run('linear-scan-registers', { registers: 4 })
  assert.equal(roomy.metrics['Spilled values'], 0)
  assert.match(roomy.steps.find(step => step.action === 'Allocate D')!.detail, /Use register R3/)
})

test('SSA loop phis select entry once and carry old a and b simultaneously on each backedge', () => {
  const zero = run('ssa-loop-phi', { iterations: 0 })
  assert.deepEqual(zero.metrics, { 'Returned a': 0, 'Final b': 1, 'Header evaluations': 1 })
  const loop = run('ssa-loop-phi', { iterations: 5, seed: 2 })
  assert.deepEqual(loop.metrics, { 'Returned a': 10, 'Final b': 16, 'Header evaluations': 6 })
  assert.equal(loop.steps.filter(step => step.action === 'Select backedge operands').length, 5)
})

test('peephole erases only valid neutral pairs and preserves the original integer output', () => {
  for (let increment = 0; increment <= 3; increment++) {
    for (let factor = 1; factor <= 4; factor++) {
      const { metrics } = run('peephole-bytecode', { increment, factor })
      assert.equal(metrics['Rewritten instructions'], 5 - (increment === 0 ? 2 : 0) - (factor === 1 ? 2 : 0))
      assert.equal(metrics['Rewritten output'], (7 + increment) * factor)
      assert.equal(metrics['Rewritten output'], metrics['Original output (input 7)'])
    }
  }
})

test('inliner skips a hot site that does not fit and changes choices when profiles change', () => {
  assert.deepEqual(run('profiled-inlining-budget').metrics, { 'Inlined sites': 'format, validate', 'Code growth (instructions)': 5, 'Dynamic calls removed': 17 })
  const renderHot = run('profiled-inlining-budget', { renders: 20 })
  assert.equal(renderHot.metrics['Inlined sites'], 'render')
  assert.equal(renderHot.metrics['Dynamic calls removed'], 20)
  assert.equal(run('profiled-inlining-budget', { budget: 0 }).metrics['Code growth (instructions)'], 0)
})

test('loop-invariant motion hoists a chain of pure invariants and keeps all index-dependent work', () => {
  for (let iterations = 1; iterations <= 10; iterations++) {
    const fixed = run('loop-invariant-hoisting', { iterations })
    assert.equal(fixed.metrics['Hoisted expressions'], 2)
    assert.equal(fixed.metrics['Expression evaluations saved'], 2 * (iterations - 1))
    assert.equal(fixed.metrics['Loop sum'], 7 * iterations * (iterations - 1) / 2)
    const variable = run('loop-invariant-hoisting', { iterations, changing: 1 })
    assert.equal(variable.metrics['Hoisted expressions'], 0)
    assert.equal(variable.metrics['Loop sum'], Array.from({ length: iterations }, (_, i) => ((3 + i) * 2 + 1) * i).reduce((a, b) => a + b, 0))
  }
})

test('VM takes the zero branch below the discount threshold and subtracts at equality', () => {
  const skipped = run('branching-stack-vm', { subtotal: 9, threshold: 10 })
  assert.deepEqual(skipped.metrics, { 'Returned credits': 9, Dispatches: 6, 'Peak stack depth': 3 })
  assert.deepEqual(skipped.steps.map(step => step.at), [0, 1, 2, 3, 4, 7])
  const equal = run('branching-stack-vm', { subtotal: 10, threshold: 10 })
  assert.equal(equal.metrics['Returned credits'], 7)
  assert.equal(equal.metrics.Dispatches, 8)
})

test('shape cache reuses matching offsets and degrades to generic lookup without changing values', () => {
  const generic = run('polymorphic-inline-cache')
  assert.equal(generic.metrics['Final state'], 'Megamorphic')
  assert.equal(generic.metrics['Layout searches'], 9)
  const poly = run('polymorphic-inline-cache', { slots: 3 })
  assert.equal(poly.metrics['Final state'], 'Polymorphic')
  assert.equal(poly.metrics['Fast-path hits'], 6)
  assert.equal(poly.metrics['Sum of reads'], generic.metrics['Sum of reads'])
  const mono = run('polymorphic-inline-cache', { shapes: 1 })
  assert.equal(mono.metrics['Final state'], 'Monomorphic')
  assert.equal(mono.metrics['Layout searches'], 1)
})

test('profile-guided layout reduces taken branches for a matched profile but can increase them after drift', () => {
  const matched = run('profile-guided-block-layout', { live: 8 })
  assert.equal(matched.metrics['Baseline taken jumps'], 8)
  assert.equal(matched.metrics['Profile-guided taken jumps'], 2)
  const drift = run('profile-guided-block-layout', { live: 2 })
  assert.equal(drift.metrics['Profile-guided taken jumps'], 8)
  const tied = run('profile-guided-block-layout', { training: 5 })
  assert.equal(tied.metrics['Fall-through block'], 'negative')
  assert.equal(tied.metrics['Profile-guided taken jumps'], tied.metrics['Baseline taken jumps'])
})
