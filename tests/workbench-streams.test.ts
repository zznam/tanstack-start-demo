import assert from 'node:assert/strict'
import test from 'node:test'
import { streams } from '../src/utils/workbench/streams.ts'

function simulate(id: string, options: Record<string, number> = {}) {
  const experiment = streams.find(item => item.id === id)
  assert.ok(experiment, id)
  const initial = Object.fromEntries(experiment.controls.map(control => [control.key, control.initial]))
  const { metrics, steps } = experiment.run({ ...initial, ...options })
  return { metrics: Object.fromEntries(metrics.map(m => [m.label, m.value])), steps }
}

test('watermarks close a window exactly at its end and admit out-of-order records in an open window', () => {
  const baseline = simulate('event-time-watermarks', { lateness: 3 })
  assert.deepEqual(baseline.metrics, { Accepted: 6, 'Late drops': 2, 'Final counts': '[0, 5): 1 · [5, 10): 2 · [10, 15): 1 · [15, 20): 2' })
  assert.equal(baseline.steps[2].action, 'Drop late reading')
  assert.equal(simulate('event-time-watermarks', { lateness: 4 }).steps[2].action, 'Count reading')
  assert.equal(simulate('event-time-watermarks', { lateness: 8 }).metrics.Accepted, 8)
})

test('a delayed visit on both gap boundaries coalesces disjoint sessions, even after another session opened', () => {
  const merged = simulate('session-window-merge', { bridge: 7, gap: 4 })
  assert.deepEqual(merged.metrics, { Sessions: 2, 'Largest session': 5 })
  assert.equal(merged.steps.at(-1)?.action, 'Merge sessions')
  assert.deepEqual(simulate('session-window-merge', { bridge: 7, gap: 3 }).metrics, { Sessions: 4, 'Largest session': 2 })
  assert.deepEqual(simulate('session-window-merge', { bridge: 3, gap: 4 }).metrics, { Sessions: 3, 'Largest session': 3 })
})

test('as-of enrichment prices the sale at a change boundary using the new version', () => {
  const exact = simulate('as-of-enrichment', { effective: 6, newPrice: 14 })
  assert.deepEqual(exact.metrics, { 'Sale proceeds': 114, 'Orders using new version': 3 })
  const after = simulate('as-of-enrichment', { effective: 7, newPrice: 14 })
  assert.deepEqual(after.metrics, { 'Sale proceeds': 102, 'Orders using new version': 2 })
  assert.equal(simulate('as-of-enrichment', { effective: 9, newPrice: 5 }).metrics['Sale proceeds'], 85)
})

test('recovery replays the non-checkpointed prefix, and only a non-atomic sink duplicates its outputs', () => {
  for (let interval = 1; interval <= 6; interval++) {
    for (let crash = 1; crash <= 9; crash++) {
      for (const atomic of [0, 1]) {
        const replayed = crash % interval
        const duplicates = atomic ? 0 : replayed
        const { metrics, steps } = simulate('checkpoint-replay', { interval, crash, atomic })
        assert.deepEqual(metrics, { 'Replayed records': replayed, 'Visible outputs': 10 + duplicates, Duplicates: duplicates })
        assert.equal(steps.length, 11 + replayed)
      }
    }
  }
})

test('sticky rebalances move only a fair share to the joining member and conserve assignments', () => {
  for (let partitions = 3; partitions <= 24; partitions++) {
    for (let members = 2; members <= 5; members++) {
      for (const sticky of [0, 1]) {
        const { metrics, steps } = simulate('consumer-partition-assignment', { partitions, members, sticky })
        const loads = String(metrics['Partitions per consumer']).split(' / ').map(Number)
        const moves = steps.filter(step => step.action === 'Transfer partition')
        assert.ok(Math.max(...loads) - Math.min(...loads) <= 1)
        assert.equal(loads.reduce((a, b) => a + b), partitions)
        assert.equal(moves.length, metrics['Moved partitions'])
        assert.equal(moves.length, sticky ? Math.floor(partitions / (members + 1)) : Array.from({ length: partitions }, (_, p) => p).filter(p => p % members !== p % (members + 1)).length)
      }
    }
  }
})

test('one fewer buffer slot leaves a gap, while capacity for the reversed suffix releases every record', () => {
  for (let burst = 2; burst <= 7; burst++) {
    const enough = simulate('bounded-resequencing', { burst, capacity: burst - 1 })
    assert.deepEqual(enough.metrics, { Delivered: burst + 2, 'Overflow drops': 0, 'Still waiting': 0 })
    const tight = simulate('bounded-resequencing', { burst, capacity: burst - 2 })
    assert.deepEqual(tight.metrics, { Delivered: 1, 'Overflow drops': 3, 'Still waiting': burst - 2 })
  }
})

test('versioned tombstones prevent a replayed invoice from reappearing in materialized totals', () => {
  for (const updated of [1, 10, 40]) {
    const guarded = simulate('changelog-retractions', { updated, guard: 1 })
    assert.deepEqual(guarded.metrics, { 'Final total': updated, 'Live invoices': 1 })
    assert.equal(guarded.steps.at(-1)?.action, 'Ignore stale update')
    assert.deepEqual(simulate('changelog-retractions', { updated, guard: 0 }).metrics, { 'Final total': updated + 20, 'Live invoices': 2 })
  }
})

test('mailbox credits keep excess production upstream and account for every published record', () => {
  for (let rate = 1; rate <= 6; rate++) {
    for (let drain = 1; drain <= 5; drain++) {
      const bounded = simulate('credit-based-flow', { rate, drain, credits: 1 }).metrics
      const eager = simulate('credit-based-flow', { rate, drain, credits: 0 }).metrics
      assert.equal(bounded.Dropped, 0)
      assert.equal(eager['Sender backlog'], 0)
      assert.equal(bounded['Sender backlog'], eager.Dropped)
      for (const metrics of [bounded, eager]) {
        assert.equal(metrics.Consumed, Math.min(rate, drain) * 6)
        const accounted = Object.values(metrics).reduce<number>((total, n) => total + Number(n), 0)
        assert.equal(accounted, rate * 6)
        assert.ok(Number(metrics['Receiver backlog']) <= 6 - Math.min(rate, drain))
      }
    }
  }
})

test('event patterns count independent per-cart deadlines inclusively and ignore unmatched shipments', () => {
  for (let deadline = 2; deadline <= 12; deadline++) {
    for (let delay = 1; delay <= 7; delay++) {
      const matches = Number(deadline >= 7) + Number(deadline >= 3 + delay)
      const { metrics, steps } = simulate('sequence-pattern-detection', { deadline, delay })
      assert.deepEqual(metrics, { 'Matched carts': matches, 'Expired carts': 2 - matches })
      assert.equal(steps.find(step => step.detail.startsWith('Cart C '))?.action, 'Ignore unmatched event')
    }
  }
})

test('duplicate visitor hashes never increase registers and the small-range estimate uses empty registers', () => {
  for (const precision of [4, 5, 6]) {
    const unique = 4
    const { metrics, steps } = simulate('distinct-visitor-sketch', { precision, unique })
    const m = 2 ** precision
    const seenRegisters = new Set(steps.slice(0, unique).map(step => step.detail.match(/register (\d+)/)?.[1]))
    assert.ok(!seenRegisters.has(undefined))
    assert.equal(steps.length, unique * 2)
    assert.ok(steps.slice(unique).every(step => step.action === 'Keep register'))
    assert.deepEqual(metrics, {
      'Estimated visitors': Math.round(m * Math.log(m / (m - seenRegisters.size))),
      'Actual visitors': unique, Registers: m,
    })
  }
})

test('reservoir sampling fills all slots exactly once initially and a seed reproduces the update sequence', () => {
  const full = simulate('reservoir-sampling', { size: 8, length: 8 })
  assert.deepEqual(full.metrics, { 'Sampled records': '1, 2, 3, 4, 5, 6, 7, 8', Replacements: 0, 'Slots used': 8 })
  const options = { size: 4, length: 16, seed: 11 }
  const longer = simulate('reservoir-sampling', options)
  assert.deepEqual(longer.metrics, { 'Sampled records': '9, 2, 10, 12', Replacements: 5, 'Slots used': 4 })
  assert.deepEqual(simulate('reservoir-sampling', options).steps, longer.steps)
  assert.notEqual(simulate('reservoir-sampling', { ...options, seed: 12 }).metrics['Sampled records'], longer.metrics['Sampled records'])
})

test('interval join includes both endpoints, excludes future and other-customer clicks, and emits all matches', () => {
  const narrow = simulate('interval-stream-join', { purchase: 5, lookback: 4 })
  assert.equal(narrow.steps[0].action, 'Emit matching pairs')
  assert.match(narrow.steps[0].detail, /click IDs: 1, 2\./)
  assert.deepEqual(narrow.metrics, { 'Joined pairs': 3, 'Purchases without matches': 1 })
  const wide = simulate('interval-stream-join', { purchase: 9, lookback: 10 })
  assert.deepEqual(wide.metrics, { 'Joined pairs': 6, 'Purchases without matches': 0 })
})
