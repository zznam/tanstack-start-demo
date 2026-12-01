import assert from 'node:assert/strict'
import test from 'node:test'
import { memory } from '../src/utils/workbench/memory.ts'

function simulate(id: string, options: Record<string, number> = {}) {
  const experiment = memory.find(item => item.id === id)
  assert.ok(experiment, id)
  const defaults = Object.fromEntries(experiment.controls.map(control => [control.key, control.initial]))
  const { metrics, steps } = experiment.run({ ...defaults, ...options })
  return { metrics: Object.fromEntries(metrics.map(metric => [metric.label, metric.value])), steps }
}

test('page walks preserve offsets and distinguish directory faults, leaf faults and write protection', () => {
  const walk = (address: number, write = 0) => simulate('two-level-page-walk', { address, write }).metrics
  assert.equal(walk(15)['Physical address'], 47)
  assert.equal(walk(16)['Physical address'], 0)
  assert.equal(walk(16, 1).Fault, 'Write protection')
  assert.equal(walk(32).Fault, 'Absent page')
  assert.deepEqual(walk(191), { 'Physical address': 'Unavailable', Fault: 'Absent directory', 'Page-table reads': 1 })
  assert.equal(walk(255, 1)['Physical address'], 111)
})

test('TLB tags isolate frame mappings and preserve translations only while capacity allows', () => {
  const tagged = simulate('address-space-tlb', { tagged: 1, capacity: 4 })
  assert.deepEqual(tagged.metrics, { 'TLB hits': 4, 'Page walks': 4, 'Context-switch flushes': 0 })
  assert.match(tagged.steps[4].detail, /Process A page 0 maps to frame 2/)
  assert.match(tagged.steps[6].detail, /Process B page 0 maps to frame 8/)
  assert.equal(simulate('address-space-tlb', { tagged: 1, capacity: 3 }).metrics['TLB hits'], 0)
  assert.deepEqual(simulate('address-space-tlb', { tagged: 0, capacity: 6 }).metrics, { 'TLB hits': 0, 'Page walks': 8, 'Context-switch flushes': 3 })
})

test('CLOCK clears reference bits before evicting and avoids eviction when the five-page loop fits', () => {
  const tight = simulate('clock-page-replacement', { frames: 2, hot: 0 })
  assert.deepEqual(tight.steps.slice(2, 5).map(step => step.action), ['Grant second chance', 'Grant second chance', 'Resolve fault'])
  assert.match(tight.steps[4].detail, /evicting page 0/)
  assert.deepEqual(tight.metrics, { 'Page faults': 11, Hits: 0, 'Bits cleared': 10 })
  assert.deepEqual(simulate('clock-page-replacement', { frames: 5, hot: 2 }).metrics, { 'Page faults': 5, Hits: 8, 'Bits cleared': 0 })
})

test('working-set demand counts distinct pages and forgets references outside the trailing window', () => {
  assert.equal(simulate('working-set-demand', { window: 1, budget: 1 }).metrics['Over-budget references'], 0)
  const { metrics, steps } = simulate('working-set-demand', { window: 5, budget: 3 })
  assert.deepEqual(metrics, { 'Peak demand (frames)': 5, 'Over-budget references': 7, 'References observed': 15 })
  assert.equal(steps[4].action, 'Demand fits budget')
  assert.equal(steps[7].action, 'Demand exceeds budget')
  assert.equal(steps.at(-1)?.action, 'Demand fits budget')
})

test('fork copies shared pages exactly once and preserves independent post-write values', () => {
  for (let writes = 0; writes <= 4; writes++) {
    for (let parentPage = 0; parentPage < 4; parentPage++) {
      const { metrics } = simulate('fork-copy-on-write', { writes, parentPage })
      const copies = writes + Number(parentPage >= writes)
      assert.deepEqual(metrics, {
        'Copies made': copies, 'Physical frames': 4 + copies, 'Parent value': 2,
        'Child value at same page': Number(parentPage < writes),
      })
    }
  }
})

test('buddy allocation rounds requests upward and reconstitutes the arena after both owners release', () => {
  const buddy = (first: number, release: number, next: number) => simulate('buddy-block-allocation', { first, release, next }).metrics
  assert.deepEqual(buddy(7, 0, 18), { 'Final block size': 0, 'Final internal waste': 0, 'Free pages': 24 })
  assert.deepEqual(buddy(7, 1, 18), { 'Final block size': 32, 'Final internal waste': 14, 'Free pages': 0 })
  for (let first = 1; first <= 16; first++) {
    for (let next = 1; next <= 32; next++) {
      for (const release of [0, 1]) {
        const report = buddy(first, release, next)
        const occupied = release ? 0 : 8
        assert.equal(Number(report['Free pages']) + Number(report['Final block size']) + occupied, 32)
        if (release) assert.equal(report['Final block size'], 2 ** Math.ceil(Math.log2(next)))
      }
    }
  }
})

test('a partly occupied slab cannot service a larger size class even with enough total free bytes', () => {
  const concentrated = simulate('slab-class-reuse', { kept: 4, spread: 0, large: 6 }).metrics
  assert.deepEqual(concentrated, { 'Large objects allocated': 4, 'Large allocations denied': 2, 'Free bytes in occupied small slabs': 32 })
  assert.deepEqual(simulate('slab-class-reuse', { kept: 4, spread: 1, large: 6 }).metrics, { 'Large objects allocated': 0, 'Large allocations denied': 6, 'Free bytes in occupied small slabs': 96 })
})

test('contiguous heap holes can serve one larger allocation and preserve the free suffix', () => {
  for (const coalesce of [0, 1]) {
    const max = coalesce ? 24 : 8
    for (const bytes of [1, 8, 9, 24, 25, 32]) {
      const allocated = bytes <= max ? bytes : 0
      assert.deepEqual(simulate('first-fit-coalescing', { coalesce, bytes }).metrics, {
        'Allocated bytes': allocated, 'Largest hole before allocation': max, 'Total free bytes after': 24 - allocated,
      })
    }
  }
})

test('parallel first touch flips from fully local to fully remote when the two workers swap partitions', () => {
  for (let shift = 0; shift < 8; shift++) {
    const shiftDistance = Math.min(shift, 8 - shift)
    assert.deepEqual(simulate('numa-first-touch', { shift, parallel: 1 }).metrics, { 'Local reads': 8 - 2 * shiftDistance, 'Remote reads': 2 * shiftDistance, 'Pages on node 1': 4 })
    assert.equal(simulate('numa-first-touch', { shift, parallel: 0 }).metrics['Remote reads'], 4)
  }
})

test('the old-to-young write barrier retains the transitive closure of the recorded young reference', () => {
  for (const [target, reachable] of [1, 3, 2].entries()) {
    assert.deepEqual(simulate('generational-write-barrier', { target, barrier: 1 }).metrics, { 'Young survivors': reachable, 'Young reclaimed': 4 - reachable, 'Reachable objects lost': 0 })
    assert.deepEqual(simulate('generational-write-barrier', { target, barrier: 0 }).metrics, { 'Young survivors': 1, 'Young reclaimed': 3, 'Reachable objects lost': reachable - 1 })
  }
})

test('mark-compact handles cycles, repairs moved roots and edges, and coalesces all dead bytes', () => {
  const onlyCycle = simulate('mark-compact-forwarding', { rootE: 0, deadBytes: 5 })
  assert.deepEqual(onlyCycle.metrics, { 'Live bytes': 7, 'Free bytes': 9, 'Moved objects': 1, 'Changed heap references': 1, 'Changed roots': 0 })
  assert.equal(onlyCycle.steps.filter(step => step.action.startsWith('Mark ')).length, 2)
  const rootedE = simulate('mark-compact-forwarding', { rootE: 1, deadBytes: 8 })
  assert.deepEqual(rootedE.metrics, { 'Live bytes': 11, 'Free bytes': 8, 'Moved objects': 2, 'Changed heap references': 1, 'Changed roots': 1 })
  assert.ok(rootedE.steps.some(step => step.action === 'Repair root' && step.detail.includes('E uses its forwarded address 9')))
})

test('Cheney evacuation copies shared and cyclic objects once and retains the original space on overflow', () => {
  for (let fanout = 1; fanout <= 5; fanout++) {
    for (let capacity = 2; capacity <= 8; capacity++) {
      const report = simulate('cheney-semispace', { fanout, capacity }).metrics
      assert.equal(report['Objects copied during attempt'], Math.min(fanout + 2, capacity))
      assert.equal(report['Active space'], capacity < fanout + 2 ? 'Original' : 'Destination')
      if (capacity >= fanout + 2) assert.equal(report['Reused forwarding pointers'], fanout)
    }
  }
})

test('cache-set conflicts disappear when four lines can share one set', () => {
  const simulateStride = (ways: number, stride: number) => simulate('cache-set-associativity', { ways, stride }).metrics
  assert.deepEqual(simulateStride(1, 12), { Hits: 0, Misses: 12, Evictions: 11, 'Cache sets': 12 })
  assert.deepEqual(simulateStride(4, 12), { Hits: 8, Misses: 4, Evictions: 0, 'Cache sets': 3 })
  assert.deepEqual(simulateStride(1, 1), { Hits: 8, Misses: 4, Evictions: 0, 'Cache sets': 12 })
})

test('all memory controls are bounded integers with observable effects and repeatable traces', () => {
  assert.equal(new Set(memory.map(experiment => experiment.id)).size, 13)
  for (const experiment of memory) {
    const base = Object.fromEntries(experiment.controls.map(c => [c.key, c.initial]))
    for (const { key, min, max, initial } of experiment.controls) {
      assert.ok([min, max, initial].every(Number.isSafeInteger))
      assert.ok(max > min && max - min <= 255 && min <= initial && initial <= max)
      const low = experiment.run({ ...base, [key]: min })
      const high = experiment.run({ ...base, [key]: max })
      assert.notDeepEqual(low, high, experiment.id + '/' + key)
      for (const result of [low, high]) {
        assert.ok(result.steps.length > 0 && result.steps.length < 100)
        assert.ok(result.steps.every((step, i) => step.at === i + 1 && step.action && step.detail))
      }
      assert.deepEqual(experiment.run({ ...base, [key]: max }), high)
    }
  }
})
