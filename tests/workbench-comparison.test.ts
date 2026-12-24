import assert from 'node:assert/strict'
import test from 'node:test'
import { compareMetrics, firstDifference } from '../src/utils/workbench/comparison.ts'
import { runExperiment } from '../src/utils/workbench/registry.server.ts'

test('compare metrics by label, preserving missing results, zeroes, text and decimal deltas', () => {
  const metrics = (values: Record<string, number | string>) =>
    Object.entries(values).map(([label, value]) => ({ label, value }))
  const result = compareMetrics(
    metrics({ new: 0, count: 0, text: '12', ratio: 0.3, state: 'ready' }),
    metrics({ count: 2, state: 'ready', ratio: 0.1, text: '10', removed: 0 }),
  )
  assert.deepEqual(result.map(m => m.change),
    ['New in this run', '-2', 'Changed', '+0.2', 'Unchanged', 'Baseline only'])
  assert.equal(result.at(-1)?.baseline, 0)
})

test('trace comparison finds changed details and handles shorter and identical traces', () => {
  const step = { at: 1, action: 'Read', detail: 'First' }
  assert.equal(firstDifference([step], [step]), null)
  assert.deepEqual(firstDifference([step], [step, step]), { step: 2, current: null, baseline: step })
  assert.equal(firstDifference([step, step], [step, { ...step, detail: 'Second' }])?.step, 2)
  const run = runExperiment('event-time-watermarks', { lateness: 12 }, { lateness: 3 })
  assert.equal(run?.comparison?.difference?.step, 1)
})
