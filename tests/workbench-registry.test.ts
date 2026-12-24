import assert from 'node:assert/strict'
import test from 'node:test'
import { catalog, runExperiment } from '../src/utils/workbench/registry.server.ts'
import { experimentMatches, runSearchSchema, tracks } from '../src/utils/workbench/search.ts'

test('workbench models are discoverable and replays produce the same metrics', () => {
  assert.deepEqual(catalog.map(group => group.track), tracks)
  const ids = catalog.flatMap(group => group.entries.map(entry => entry.id))
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) {
    assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    const run = runExperiment(id)
    assert.ok(run, id)
    assert.ok(run.report.steps.length && run.report.metrics.length, id)
    assert.equal(new Set(run.controls.map(c => c.key)).size, run.controls.length, id)
    assert.equal(new Set(run.report.metrics.map(m => m.label)).size, run.report.metrics.length, id)
    const varied = Object.fromEntries(run.controls.map(c => [c.key, c.initial === c.min ? c.max : c.min]))
    const comparison = runExperiment(id, varied, run.values)
    assert.deepEqual(comparison?.comparison?.metrics, run.report.metrics, id)
    assert.deepEqual(comparison?.values, varied, id)
  }
  assert.equal(runExperiment('missing'), null)
})

test('shared runs ignore unknown controls and recover bounded input and baseline values independently', () => {
  const id = 'event-time-watermarks'
  const run = runExperiment(id, { lateness: 9999, extra: 4 }, { lateness: 8 })
  assert.deepEqual(run?.values, { lateness: 3 })
  assert.deepEqual(run?.comparison?.values, { lateness: 8 })
  assert.deepEqual(runSearchSchema.parse({ inputs: { lateness: 1.5 }, baseline: { lateness: 8 } }),
    { inputs: undefined, baseline: { lateness: 8 } })
  assert.equal(runSearchSchema.parse({ inputs: Object.fromEntries(Array.from({ length: 17 }, (_, i) => ['key' + i, i])) }).inputs, undefined)
})

test('catalog matches all terms across tracks, IDs, questions and controls in any order', () => {
  const group = catalog.find(item => item.track === 'Stream processing')!
  const entry = group.entries.find(item => item.id === 'event-time-watermarks')!
  assert.equal(experimentMatches(entry, group.track, '  allowance  STREAM timestamps event-time-watermarks '), true)
  assert.equal(experimentMatches(entry, group.track, 'watermarks unrelated'), false)
  assert.equal(experimentMatches(entry, group.track, '  '), true)
})
