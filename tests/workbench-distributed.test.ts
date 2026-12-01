import test from 'node:test'
import assert from 'node:assert/strict'
import { distributed } from '../src/utils/workbench/distributed.ts'

function simulate(id: string, values: Record<string, number> = {}) {
  const experiment = distributed.find((item) => item.id === id)
  assert.ok(experiment, id)
  const defaults = Object.fromEntries(experiment.controls.map((c) => [c.key, c.initial]))
  const result = experiment.run({ ...defaults, ...values })
  return { ...result, measured: Object.fromEntries(result.metrics.map((m) => [m.label, m.value])) }
}

test('read/write set overlap reaches zero exactly when a stale quorum is possible', () => {
  for (let write = 1; write <= 5; write++) {
    for (let read = 1; read <= 5; read++) {
      const { measured } = simulate('quorum-intersection', { write, read })
      assert.equal(measured['Minimum overlap'], Math.max(0, read + write - 5))
      assert.equal(measured['Returned version'], read + write > 5 ? 2 : 1)
    }
  }
})

test('vector clock comparison distinguishes ancestry in both directions, equality and concurrency', () => {
  for (const [a, b, relation] of [[0, 0, 'Equal'], [1, 0, 'B precedes A'], [0, 1, 'A precedes B'], [2, 1, 'Concurrent']] as const) {
    const { measured } = simulate('vector-clock-order', { prefix: 3, aEdits: a, bEdits: b })
    assert.equal(measured.Relationship, relation)
    assert.equal(measured['Joined clock'], '[' + (3 + a) + ', ' + b + ']')
  }
})

test('storage fences the late token only once the newer writer reaches it', () => {
  const early = simulate('resource-fencing', { enforce: 1, arrival: 4 }).measured
  assert.equal(early['Rejected writes'], 0)
  assert.equal(early['Final value from'], 'B')
  for (const arrival of [5, 8]) {
    const fenced = simulate('resource-fencing', { enforce: 1, arrival }).measured
    assert.equal(fenced['Rejected writes'], 1)
    assert.equal(fenced['Final value from'], 'B')
    assert.equal(simulate('resource-fencing', { enforce: 0, arrival }).measured['Final value from'], 'A')
  }
})

test('causal delivery waits only when a dependency is missing', () => {
  for (const [post, reply, buffer, wait, display] of [
    [7, 3, 1, 4, 'Post → Reply'], [7, 3, 0, 0, 'Reply → Post'], [2, 3, 1, 0, 'Post → Reply'], [2, 2, 1, 0, 'Post → Reply'],
  ] as const) {
    const { measured } = simulate('causal-delivery', { post, reply, buffer })
    assert.equal(measured['Display order'], display)
    assert.equal(measured['Reply wait (ticks)'], wait)
  }
})

test('push gossip charges duplicate contacts and stops at convergence', () => {
  const partial = simulate('ring-gossip', { nodes: 8, fanout: 2, rounds: 2 }).measured
  assert.equal(partial['Informed members'], 5)
  assert.equal(partial['Messages sent'], 8)
  assert.equal(partial['Duplicate deliveries'], 4)
  const full = simulate('ring-gossip', { nodes: 4, fanout: 3, rounds: 8 }).measured
  assert.equal(full['Informed members'], 4)
  assert.equal(full['Messages sent'], 3)
  assert.equal(full['Duplicate deliveries'], 0)
})

test('consistent hashing moves exactly the split interval for a complete sample', () => {
  for (let slot = 9; slot <= 27; slot++) {
    const { measured } = simulate('consistent-hash-placement', { keys: 64, slot })
    assert.equal(measured['Ring keys moved'], slot - 8)
    assert.equal(measured['Modulo keys moved'], 46)
  }
})

test('an observed removal retains a concurrent tag and removes tags synced before it', () => {
  for (const local of [0, 1]) {
    for (const seen of [0, 1]) {
      const { measured } = simulate('observed-remove-set', { local, seen })
      assert.equal(measured['Merged membership'], local && !seen ? 'Present' : 'Absent')
      assert.equal(measured.Tombstones, 1 + local * seen)
    }
  }
})

test('Merkle repair traverses only mismatched paths and coalesces identical changes', () => {
  assert.deepEqual(simulate('merkle-repair', { first: 1, second: 1 }).measured, { 'Subtree comparisons': 7, 'Leaves copied': 1 })
  assert.deepEqual(simulate('merkle-repair', { first: 1, second: 2 }).measured, { 'Subtree comparisons': 7, 'Leaves copied': 2 })
  assert.deepEqual(simulate('merkle-repair', { first: 1, second: 8 }).measured, { 'Subtree comparisons': 11, 'Leaves copied': 2 })
})

test('two-phase commit recovers the durable decision or presumes abort before it', () => {
  for (const veto of [0, 1]) {
    for (const crash of [0, 1, 2]) {
      const { measured } = simulate('two-phase-commit', { veto, crash })
      assert.equal(measured['Final outcome'], veto || crash === 1 ? 'Abort' : 'Commit')
      assert.equal(measured['Blocked during outage'], crash ? 2 - veto : 0)
      assert.equal(measured['Durable decision at interruption'], crash === 1 ? 'None' : veto ? 'Abort' : 'Commit')
    }
  }
})

test('Raft voters prefer log term before index and count the full membership', () => {
  assert.equal(simulate('raft-election-freshness', { term: 1, index: 9, reachable: 5 }).measured.Votes, 2)
  assert.equal(simulate('raft-election-freshness', { term: 2, index: 6, reachable: 5 }).measured.Votes, 4)
  assert.equal(simulate('raft-election-freshness', { term: 2, index: 5, reachable: 5 }).measured.Votes, 3)
  assert.equal(simulate('raft-election-freshness', { term: 3, index: 8, reachable: 2 }).measured.Election, 'No majority')
})

test('a FIFO distributed snapshot conserves all credits, including transfers between cuts', () => {
  const positions = new Set<string>()
  for (let start = 1; start <= 7; start++) {
    for (let outbound = 1; outbound <= 5; outbound++) {
      for (let reverse = 1; reverse <= 4; reverse++) {
        const { measured, steps } = simulate('channel-snapshot', { start, outbound, reverse })
        assert.equal(measured['Snapshot total'], 10)
        const a = measured['A snapshot credits']
        const b = measured['B snapshot credits']
        const wire = measured['In-flight credits']
        positions.add([a, b, wire].join('/'))
        assert.deepEqual(steps.map((s) => s.at), steps.map((s) => s.at).sort((x, y) => x - y))
      }
    }
  }
  assert.deepEqual([...positions].sort(), ['3/4/3', '3/7/0', '6/4/0'])
})

test('a session read waits for its token, routes to primary after budget exhaustion or serves immediately', () => {
  for (const [token, replica, wait, source, served, ticks] of [
    [8, 5, 3, 'Follower', 8, 3], [8, 5, 2, 'Primary', 12, 2], [5, 8, 0, 'Follower', 8, 0],
  ] as const) {
    const { measured } = simulate('monotonic-session-read', { token, replica, wait })
    assert.deepEqual(measured, { 'Read from': source, 'Returned version': served, 'Wait ticks': ticks })
  }
})

test('accrual suspicion begins at the first integer tick crossing the fitted threshold', () => {
  const probe = (silence: number) => simulate('accrual-failure-detector', { pace: 2, threshold: 2, silence }).measured
  assert.equal(probe(11)['Suspicion raised'], 'No')
  assert.equal(probe(12)['Suspicion raised'], 'Yes')
  assert.equal(probe(12)['Threshold tick'], 12)
  assert.equal(probe(12)['Peak phi'], '2.17')
})

test('barrier alignment includes both pre-barrier prefixes and drains all held records', () => {
  for (let left = 1; left <= 8; left++) {
    for (let right = 1; right <= 8; right++) {
      const { measured } = simulate('checkpoint-barrier-alignment', { left, right, rate: 3 })
      assert.equal(measured['Checkpoint records'], (left + right - 2) * 3)
      assert.equal(measured['Peak queued records'], Math.abs(left - right) * 3)
      assert.equal(measured['Total processed'], Math.max(left, right) * 6)
    }
  }
})
