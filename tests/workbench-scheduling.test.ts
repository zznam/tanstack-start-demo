import assert from 'node:assert/strict'
import test from 'node:test'
import { scheduling } from '../src/utils/workbench/scheduling.ts'

function simulate(id: string, overrides: Record<string, number> = {}) {
  const experiment = scheduling.find((item) => item.id === id)
  assert.ok(experiment, id)
  const values = Object.fromEntries(experiment.controls.map((control) => [control.key, control.initial]))
  const result = experiment.run({ ...values, ...overrides })
  return { steps: result.steps, metrics: Object.fromEntries(result.metrics.map(({ label, value }) => [label, value])) }
}

test('deficit round robin carries partial packets into later rounds and conserves credit', () => {
  const first = simulate('deficit-round-robin', { weight: 1, rounds: 1 })
  assert.equal(first.metrics['A sent (KiB)'], 0)
  assert.equal(first.metrics['Unused credit (KiB)'], 4)
  const later = simulate('deficit-round-robin', { weight: 2, rounds: 4 })
  assert.deepEqual(later.metrics, { 'A sent (KiB)': 6, 'B sent (KiB)': 15, 'Unused credit (KiB)': 3 })
})

test('size ordering packs the sample workload into the three-host lower bound', () => {
  assert.equal(simulate('first-fit-packing', { sorted: 0 }).metrics.Hosts, 4)
  assert.deepEqual(simulate('first-fit-packing', { sorted: 1 }).metrics, { Hosts: 3, 'Free memory (GiB)': 0, 'Volume lower bound': 3 })
})

test('EDF preempts the batch immediately and counts an impossible deadline once', () => {
  const early = simulate('earliest-deadline-first')
  assert.equal(early.steps.find((step) => step.at === 2)?.action, 'Run Urgent')
  assert.equal(early.metrics['Missed deadlines'], 0)
  assert.equal(early.metrics['Maximum tardiness (ticks)'], 0)
  const late = simulate('earliest-deadline-first', { urgent: 6 })
  assert.equal(late.metrics['Missed deadlines'], 1)
  assert.equal(late.metrics['Maximum tardiness (ticks)'], 2)
})

test('scale-down stabilization trades fewer scaling actions for more replica intervals', () => {
  const fast = simulate('autoscaler-stabilization', { quiet: 1 })
  const slow = simulate('autoscaler-stabilization', { quiet: 5 })
  assert.equal(fast.metrics['Scaling decisions'], 8)
  assert.equal(slow.metrics['Scaling decisions'], 4)
  assert.equal(fast.metrics['Replica intervals'], 24)
  assert.equal(slow.metrics['Replica intervals'], 39)
})

test('work stealing reduces makespan and charges the transfer cost to each thief', () => {
  assert.equal(simulate('work-stealing', { enabled: 0 }).metrics['Batch finish (ticks)'], 16)
  const free = simulate('work-stealing', { delay: 0 })
  assert.equal(free.metrics['Batch finish (ticks)'], 9)
  const expensive = simulate('work-stealing', { delay: 4 })
  assert.equal(expensive.metrics['Batch finish (ticks)'], 13)
  assert.equal(expensive.metrics['Transfer ticks'], 8)
})

test('deadline admission permits an exact-budget completion and rejects impossible individual jobs', () => {
  const tight = simulate('deadline-admission', { budget: 2, cost: 2 })
  assert.deepEqual(tight.metrics, { Admitted: 3, Shed: 5, 'Worst admitted latency': 2 })
  const impossible = simulate('deadline-admission', { budget: 2, cost: 4 })
  assert.equal(impossible.metrics.Shed, 8)
  assert.equal(simulate('deadline-admission', { budget: 12 }).metrics.Shed, 0)
})

test('token buckets cap saved idle credit and conserve all arriving requests', () => {
  const shallow = simulate('token-bucket', { depth: 1 })
  assert.equal(shallow.metrics.Admitted, 4)
  assert.equal(shallow.metrics['Rate-limited'], 14)
  const deep = simulate('token-bucket', { depth: 10 })
  assert.equal(deep.metrics.Admitted, 18)
  assert.equal(deep.metrics['Ending tokens'], 2)
})

test('critical path gives positive slack only to the shorter branch and zero slack on a tie', () => {
  const tied = simulate('pipeline-critical-path')
  assert.deepEqual(tied.metrics, { 'Finish tick': 7, 'Test slack': 0, 'Bundle slack': 0 })
  assert.equal(simulate('pipeline-critical-path', { test: 8 }).metrics['Bundle slack'], 4)
  assert.equal(simulate('pipeline-critical-path', { bundle: 8 }).metrics['Test slack'], 5)
})

test('priority inheritance excludes medium work from the lock wait without changing total CPU work', () => {
  const inherited = simulate('priority-inheritance', { medium: 8 })
  const inverted = simulate('priority-inheritance', { medium: 8, inherit: 0 })
  assert.equal(inherited.metrics['High lock wait (ticks)'], 2)
  assert.equal(inverted.metrics['High lock wait (ticks)'], 10)
  assert.equal(inherited.metrics['CPU ticks'], inverted.metrics['CPU ticks'])
})

test('batching honors the oldest deadline and flushes expiry before an arrival at the same tick', () => {
  assert.equal(simulate('microbatch-coalescing', { size: 1 }).metrics['Downstream calls'], 8)
  const timed = simulate('microbatch-coalescing', { size: 6, window: 1 })
  assert.deepEqual(timed.steps[0], { at: 1, action: 'Flush 1 requests', detail: 'Oldest request reached its deadline. Individual waits in ticks: 1.' })
  assert.equal(timed.metrics['Maximum wait (ticks)'], 1)
  assert.equal(timed.metrics['Downstream calls'], 6)
})

test('dominant-share allocation balances symmetric demand and respects both resource limits', () => {
  assert.deepEqual(simulate('dominant-resource-fairness').metrics, { 'Compute tasks': 3, 'Cache tasks': 3, 'Free CPU cores': 0, 'Free GiB': 0 })
  assert.deepEqual(simulate('dominant-resource-fairness', { memory: 20 }).metrics, { 'Compute tasks': 2, 'Cache tasks': 6, 'Free CPU cores': 0, 'Free GiB': 0 })
})

test('backfill skips jobs that would overrun the reservation and accepts an exact fit', () => {
  const exact = simulate('reservation-backfill', { duration: 6 })
  assert.equal(exact.metrics['Recovered node-ticks'], 12)
  assert.equal(exact.metrics['Backfilled jobs'], 1)
  const overrun = simulate('reservation-backfill', { duration: 7 })
  assert.equal(overrun.steps[0].action, 'Defer Compile')
  assert.equal(overrun.metrics['Backfilled jobs'], 2)
  assert.equal(overrun.metrics['Gang starts at tick'], 6)
})

test('AIMD halves after overload and grows by the fixed increment after a healthy round', () => {
  const result = simulate('adaptive-concurrency')
  assert.deepEqual(result.steps.slice(0, 4).map((step) => step.action), [
    'Increase the window', 'Increase the window', 'Increase the window', 'Halve the window',
  ])
  assert.equal(result.metrics.Rejected, 5)
  assert.equal(simulate('adaptive-concurrency', { growth: 4 }).metrics.Rejected, 17)
})

test('rolling update respects both budgets and detects a deadlocked zero-budget rollout', () => {
  for (let surge = 0; surge <= 3; surge++) {
    for (let unavailable = 0; unavailable <= 3; unavailable++) {
      const { metrics } = simulate('rolling-update-capacity', { surge, unavailable })
      assert.equal(metrics.Outcome, surge + unavailable ? 'Complete' : 'Stalled')
      assert.ok(Number(metrics['Lowest ready replicas']) >= 4 - unavailable)
      assert.ok(Number(metrics['Peak slots']) <= 4 + surge)
    }
  }
  assert.equal(simulate('rolling-update-capacity').metrics['Final tick'], 8)
})
