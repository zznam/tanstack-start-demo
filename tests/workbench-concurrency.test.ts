import assert from 'node:assert/strict'
import test from 'node:test'
import { concurrency } from '../src/utils/workbench/concurrency.ts'

function run(id: string, inputs: Record<string, number> = {}) {
  const model = concurrency.find(e => e.id === id)
  assert.ok(model, id)
  const defaults = Object.fromEntries(model.controls.map(c => [c.key, c.initial]))
  const report = model.run({ ...defaults, ...inputs })
  return Object.fromEntries(report.metrics.map(({ label, value }) => [label, value]))
}

test('condition-variable callers recheck under the mutex and a single notification can leave work waiting', () => {
  assert.deepEqual(run('condition-variable-wakeups', { waiters: 4, items: 2, all: 1 }), {
    Consumed: 2, 'Items left': 0, 'Woke to empty queue': 2, 'Still waiting': 2,
  })
  assert.deepEqual(run('condition-variable-wakeups', { waiters: 4, items: 2, all: 0 }), {
    Consumed: 1, 'Items left': 1, 'Woke to empty queue': 0, 'Still waiting': 3,
  })
  assert.equal(run('condition-variable-wakeups', { waiters: 1, items: 5, all: 1 })['Items left'], 4)
})

test('a reusable barrier waits for the rotating straggler afresh in every generation', () => {
  for (let phases = 2; phases <= 6; phases++) for (let extra = 0; extra <= 6; extra++) {
    const m = run('cyclic-worker-barrier', { phases, extra })
    assert.equal(m['Finish with barriers (ticks)'], phases * (2 + extra))
    assert.equal(m['Finish independently (ticks)'], 2 * phases + Math.ceil(phases / 3) * extra)
    assert.equal(m['Total worker wait (ticks)'], 2 * extra * phases)
  }
})

test('reader preference permits overtaking while writer preference waits only for existing readers', () => {
  for (let readers = 3; readers <= 8; readers++) {
    assert.equal(run('reader-writer-lock-admission', { prefer: 0, readers })['Writer starts at tick'], readers + 2)
    assert.equal(run('reader-writer-lock-admission', { prefer: 1, readers })['Writer starts at tick'], 4)
  }
})

test('padding beyond a cache line removes transfers without changing the workload', () => {
  assert.equal(run('cache-line-false-sharing', { cores: 3, stride: 1 })['Ownership transfers'], 8)
  const padded = run('cache-line-false-sharing', { cores: 3, stride: 8 })
  assert.deepEqual(padded, { 'Cache lines touched': 3, 'Ownership transfers': 0, 'Counter increments': 9 })
  // Addresses 0, 32 share one line. The third counter at address 64 owns another.
  assert.equal(run('cache-line-false-sharing', { cores: 3, stride: 4 })['Ownership transfers'], 5)
})

test('rendezvous cannot complete ahead of the receiver and buffering preserves FIFO delivery', () => {
  for (let period = 1; period <= 5; period++) for (let capacity = 0; capacity <= 5; capacity++) {
    const m = run('bounded-channel-rendezvous', { capacity, period })
    assert.equal(m['Delivery order'], '1, 2, 3, 4, 5, 6')
    assert.equal(m['Consumer finishes at tick'], 6 * period)
    // Producer dispatches at most one per tick. Its sixth send also requires
    // enough earlier receive slots to leave no more than capacity messages queued.
    const sixth = Math.max(6, (6 - capacity) * period)
    assert.equal(m['Producer finishes at tick'], sixth)
    assert.equal(m['Blocked producer ticks'], sixth - 6)
  }
})

test('parallel prefix scan agrees with a sequential exclusive scan for nonpower lengths and negative values', () => {
  for (let length = 2; length <= 12; length++) for (const alternate of [0, 1]) {
    const expected = [0]
    for (let i = 0; i < length; i++) expected.push(expected[i] + (i + 1) * (alternate && i % 2 ? -1 : 1))
    const m = run('parallel-exclusive-scan', { length, alternate })
    assert.equal(m['Input sum'], expected.pop())
    assert.equal(m['Exclusive prefixes'], expected.join(', '))
    assert.equal(m['Tree additions'], 2 * (2 ** Math.ceil(Math.log2(length)) - 1))
  }
})

test('binary64 summation changes with chunk order while the exact reference stays constant', () => {
  assert.equal(run('floating-reduction-order', { exponent: 53, chunk: 1 })['Computed sum'], 3)
  assert.equal(run('floating-reduction-order', { exponent: 53, chunk: 2 })['Computed sum'], 5)
  for (let chunk = 1; chunk <= 8; chunk++) {
    const m = run('floating-reduction-order', { exponent: 50, chunk })
    assert.equal(m['Exact integer sum'], 6)
    assert.equal(m['Signed error'], 0)
  }
})

test('private histogram merge preserves bucket counts with known hot and evenly distributed rounds', () => {
  const balanced = run('private-parallel-histograms', { workers: 4, hot: 0 })
  assert.equal(balanced.Histogram, '5, 5, 5, 5')
  assert.equal(balanced['Contending updates'], 0)
  assert.equal(balanced['Shared update ticks'], 5)
  const hot = run('private-parallel-histograms', { workers: 4, hot: 5 })
  assert.equal(hot.Histogram, '20, 0, 0, 0')
  assert.equal(hot['Shared update ticks'], 20)
  assert.equal(hot['Merge additions'], 12)
})

test('fork/join work sums overhead at internal nodes and span charges it once per level', () => {
  for (let leaf = 1; leaf <= 16; leaf++) for (let overhead = 0; overhead <= 3; overhead++) {
    const depth = Math.ceil(Math.log2(16 / leaf))
    const leaves = 2 ** depth
    const m = run('fork-join-grain-size', { leaf, overhead })
    assert.equal(m['Leaf tasks'], leaves)
    assert.equal(m['Total work (ticks)'], 16 + 2 * overhead * (leaves - 1))
    assert.equal(m['Parallel span (ticks)'], 16 / leaves + 2 * overhead * depth)
  }
})

test('grace-period reclamation waits for every old reader and is independent of new-reader lifetime', () => {
  for (let oldDuration = 1; oldDuration <= 7; oldDuration++) for (let newDuration = 1; newDuration <= 7; newDuration++) {
    const m = run('read-copy-update-grace', { oldDuration, newDuration })
    const reclaim = Math.max(3, oldDuration)
    assert.equal(m['Old version reclaimed at tick'], reclaim)
    assert.equal(m['New readers active at reclaim'], Number(reclaim < 2 + newDuration) + Number(reclaim < 5))
    assert.equal(m['All readers finished at tick'], Math.max(oldDuration, 2 + newDuration, 5))
  }
})

test('compare-exchange contention increases attempts while preserving every increment exactly once', () => {
  for (let threads = 2; threads <= 8; threads++) for (let batch = 1; batch <= 6; batch++) {
    const m = run('compare-exchange-contention', { threads, batch })
    const attempts = Array.from({ length: threads }, (_, i) => Math.min(threads - i, batch)).reduce((a, b) => a + b, 0)
    assert.equal(m['Final counter'], threads)
    assert.equal(m['Compare-exchange attempts'], attempts)
    assert.equal(m['Failed attempts'], attempts - threads)
  }
})

test('co-ranked worker slices reproduce the stable tagged merge at every supported partition and offset', () => {
  for (let shift = -2; shift <= 2; shift++) for (let workers = 1; workers <= 5; workers++) {
    const left = [1, 3, 3, 7, 9].map(n => ({ n, side: 'L' }))
    const right = [2, 3, 6, 9].map(n => ({ n: n + shift, side: 'R' }))
    const ordered = [...left, ...right].sort((a, b) => a.n - b.n)
    const m = run('co-ranked-parallel-merge', { shift, workers })
    assert.equal(m['Merged tagged keys'], ordered.map(item => item.side + item.n).join(', '))
    const loads = String(m['Items per worker']).split(', ').map(Number)
    assert.equal(loads.reduce((a, b) => a + b, 0), 9)
    assert.ok(Math.max(...loads) - Math.min(...loads) <= 1)
  }
})

test('nested submits starve a saturated pool only when parents hold workers during their wait', () => {
  for (let workers = 1; workers <= 4; workers++) for (let parents = 1; parents <= 5; parents++) {
    const blocked = run('nested-thread-pool-waits', { workers, parents, suspend: 0 })
    assert.equal(blocked.Outcome, parents >= workers ? 'Starved' : 'Complete')
    assert.equal(blocked['Workers held at end'], parents >= workers ? workers : 0)
    const suspended = run('nested-thread-pool-waits', { workers, parents, suspend: 1 })
    assert.equal(suspended.Outcome, 'Complete')
    assert.equal(suspended['Parents completed'], parents)
    if (workers === 1) assert.equal(suspended['Active ticks'], 3 * parents)
  }
})
