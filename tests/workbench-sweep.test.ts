import assert from 'node:assert/strict'
import test from 'node:test'
import { runExperiment } from '../src/utils/workbench/registry.server.ts'
import { runSearchSchema } from '../src/utils/workbench/search.ts'
import { sweepInputs } from '../src/utils/workbench/sweep.ts'
import type { Experiment, Result } from '../src/utils/workbench/types.ts'

function fixture(min: number, max: number, initial: number) {
  const control = { key: 'x', label: 'Input', min, max, initial }
  const calls: number[] = []
  const model: Experiment = {
    id: 'sweep-fixture', title: 'Sweep fixture', question: 'How does a fixed factor scale the input?',
    controls: [control, { key: 'factor', label: 'Fixed factor', min: 1, max: 5, initial: 1 }],
    run({ x, factor }) {
      calls.push(x)
      const metrics: Result['metrics'] = [{ label: 'Product', value: x * factor }]
      if (x < 0) metrics.push({ label: 'Direction', value: 'negative' })
      if (x === 0) metrics.push({ label: 'Origin', value: 0 })
      return { metrics, steps: [{ at: 1, action: 'Multiply', detail: String(x * factor) }], takeaway: 'The other input stays fixed.' }
    },
  }
  const values = Object.freeze({ x: initial, factor: 4 })
  const current = model.run(values)
  calls.length = 0
  return { model, control, values, current, calls }
}

test('long ranges sample both endpoints and evenly spaced integers while reusing the current run', () => {
  const { model, control, values, current, calls } = fixture(-5, 20, 2)
  const sweep = sweepInputs(model, control, values, current)
  const inputs = [-5, -1, 2, 3, 8, 12, 16, 20]
  assert.deepEqual(sweep.rows, inputs.map(input => ({ input, value: input * 4 })))
  assert.deepEqual(calls, inputs.filter(input => input !== 2))
  assert.deepEqual(values, { x: 2, factor: 4 })
  assert.equal(sweep.controlKey, 'x')

  const aligned = fixture(-5, 20, 8)
  const alignedSweep = sweepInputs(aligned.model, aligned.control, aligned.values, aligned.current)
  assert.deepEqual(alignedSweep.rows.map(row => row.input), [-5, -1, 3, 8, 12, 16, 20])
})

test('short ranges include every integer and a fixed control needs no extra executions', () => {
  const small = fixture(-3, 2, -3)
  assert.deepEqual(sweepInputs(small.model, small.control, small.values, small.current).rows.map(row => row.input), [-3, -2, -1, 0, 1, 2])
  const fixed = fixture(1, 1, 1)
  assert.deepEqual(sweepInputs(fixed.model, fixed.control, fixed.values, fixed.current).rows, [{ input: 1, value: 4 }])
  assert.deepEqual(fixed.calls, [])
})

test('conditional metrics can be selected outside the current run and missing rows stay distinct from zero', () => {
  const { model, control, values, current } = fixture(-1, 1, 1)
  const optional = sweepInputs(model, control, values, current, 'Origin')
  assert.deepEqual(optional.metricLabels, ['Product', 'Direction', 'Origin'])
  assert.equal(optional.metricLabel, 'Origin')
  assert.deepEqual(optional.rows, [{ input: -1, value: null }, { input: 0, value: 0 }, { input: 1, value: null }])
  const text = sweepInputs(model, control, values, current, 'Direction')
  assert.deepEqual(text.rows.map(row => row.value), ['negative', null, null])
  const fallback = sweepInputs(model, control, values, current, 'stale metric')
  assert.equal(fallback.metricLabel, 'Product')
  assert.deepEqual(fallback.rows.map(row => row.value), [-4, 0, 4])
})

test('run URL validation bounds sweep and measure independently while preserving valid settings', () => {
  const settings = { inputs: { x: 1 }, baseline: { x: 2 } }
  const valid = { ...settings, sweep: 'a'.repeat(64), measure: 'm'.repeat(120) }
  assert.deepEqual(runSearchSchema.parse(valid), valid)
  for (const invalid of [null, 5, {}, [], '', 'k'.repeat(65)]) {
    const parsed = runSearchSchema.parse({ ...settings, sweep: invalid, measure: 'Product' })
    assert.equal(parsed.sweep, undefined)
    assert.equal(parsed.measure, 'Product')
    assert.deepEqual(parsed.inputs, settings.inputs)
    assert.deepEqual(parsed.baseline, settings.baseline)
  }
  for (const invalid of [null, 5, {}, [], '', 'm'.repeat(121)]) {
    assert.deepEqual(runSearchSchema.parse({ sweep: 'x', measure: invalid }), { sweep: 'x', measure: undefined })
  }
})

test('registry sweeps resolved inputs and leaves the independent pinned baseline intact', () => {
  const id = 'contract-refinement-check'
  const inputs = { minimum: -1, tolerance: 99 }
  const baseline = { minimum: -5, tolerance: 0 }
  const run = runExperiment(id, inputs, baseline, { sweep: 'minimum', measure: 'Inherited inputs rejected' })
  assert.ok(run?.sweep)
  assert.deepEqual(run.values, { minimum: -1, tolerance: 1 })
  assert.deepEqual(run.comparison, { values: baseline, metrics: runExperiment(id, baseline)!.report.metrics })
  assert.equal(run.sweep.controlKey, 'minimum')
  assert.deepEqual(run.sweep.rows.map(row => row.value), [0, 0, 0, 1, 2, 3])
  const { metricLabel } = run.sweep
  for (const row of run.sweep.rows) {
    const single: Result = runExperiment(id, { ...run.values, minimum: row.input })!.report
    assert.equal(row.value, single.metrics.find(metric => metric.label === metricLabel)!.value)
  }
  assert.equal(runExperiment(id, inputs, baseline, { sweep: 'missing' })?.sweep, undefined)
  assert.equal(runExperiment(id, inputs, baseline, { measure: 'Verdict' })?.sweep, undefined)
  assert.equal(runExperiment('unknown-experiment', inputs, baseline, { sweep: 'minimum' }), null)
})
