import assert from 'node:assert/strict'
import test from 'node:test'
import { dataSystems } from '../src/utils/workbench/dataSystems.ts'

function run(id: string, config: Record<string, number>) {
  const experiment = dataSystems.find(item => item.id === id)
  assert.ok(experiment, 'Expected experiment ' + id)
  const defaults = Object.fromEntries(experiment.controls.map(control => [control.key, control.initial]))
  return experiment.run({ ...defaults, ...config })
}

function metrics(id: string, config: Record<string, number>) {
  return Object.fromEntries(run(id, config).metrics.map(metric => [metric.label, metric.value]))
}

test('snapshot visibility handles an absent key, exact commit boundaries, and deletion', () => {
  const prices = [0, 1, 3, 4, 6, 7, 8, 9, 10].map(snapshot =>
    metrics('mvcc-snapshot', { snapshot })['Visible price'])
  assert.deepEqual(prices, ['Absent', 20, 20, 28, 28, 34, 34, 'Deleted', 'Deleted'])
})

test('all crash prefixes recover committed balances regardless of checkpoint strategy', () => {
  for (const [crash, balance] of [100, 100, 100, 111, 111, 111, 105].entries()) {
    for (const checkpoint of [0, 1]) {
      const report = metrics('wal-recovery', { crash, checkpoint })
      assert.equal(report['Recovered balance'], balance)
      assert.equal(report['Records scanned'], crash - (checkpoint && crash >= 3 ? 3 : 0))
      assert.equal(report['Uncommitted transactions'], crash % 3 === 0 ? 0 : 1)
    }
  }
})

test('overlap with disjoint snapshot writes violates the roster constraint until read validation aborts B', () => {
  for (const overlap of [0, 1]) {
    for (const validate of [0, 1]) {
      const report = metrics('snapshot-write-skew', { overlap, validate })
      assert.equal(report['Doctors on call'], overlap && !validate ? 0 : 1)
      assert.equal(report['Aborted transactions'], overlap * validate)
    }
  }
})

test('partial compaction preserves a deletion, full compaction removes all copies', () => {
  assert.equal(run('lsm-compaction', { depth: 2 }).steps.at(-1)?.detail, 'A=deleted, B=3, C=8')
  assert.equal(run('lsm-compaction', { depth: 3 }).steps.at(-1)?.detail, 'B=3, C=8, D=4')
})

test('B+ tree reads adjacent leaves, handles equality at a separator, stops at end of tree', () => {
  assert.deepEqual(metrics('btree-range-scan', { low: 3, length: 2 }), { 'Rows returned': 2, 'Leaf pages': 2, 'Total page reads': 3 })
  assert.equal(metrics('btree-range-scan', { low: 4, length: 4 })['Leaf pages'], 1)
  assert.equal(metrics('btree-range-scan', { low: 31, length: 16 })['Rows returned'], 1)
})

test('partitioning and chunk size affect probe cost while duplicate matching orders survive', () => {
  for (const partitions of [1, 3, 6]) {
    for (const capacity of [1, 3, 8]) {
      assert.equal(metrics('partitioned-hash-join', { partitions, capacity })['Joined rows'], 12)
    }
  }
  assert.equal(metrics('partitioned-hash-join', { partitions: 1, capacity: 1 })['Order probes'], 12 * 14)
  assert.equal(metrics('partitioned-hash-join', { partitions: 3, capacity: 4 })['Order probes'], 14)
})

test('rendezvous movement accounts for every key when a fourth shard joins', () => {
  const report = metrics('rendezvous-sharding', { shards: 3, keys: 48 })
  assert.deepEqual(report, { 'Rendezvous moves': 17, 'Modulo moves': 36, 'Rendezvous keys retained': 31 })
})

test('Bloom filter retains inserted keys while a tiny bit array produces false positives', () => {
  const small = metrics('bloom-membership', { bits: 8, hashes: 3 })
  const large = metrics('bloom-membership', { bits: 128, hashes: 3 })
  assert.equal(small['Inserted keys found'], 20)
  assert.equal(large['Inserted keys found'], 20)
  assert.ok(Number(large['False positives']) < Number(small['False positives']))
})

test('merge passes emit the complete sorted sequence for uneven runs and varied fan-in', () => {
  const sorted = Array.from({ length: 24 }, (_, i) => i).join(', ')
  for (const buffer of [2, 5, 12]) {
    for (const fanIn of [2, 3, 4]) {
      const options = { buffer, fanIn }
      const initial = Math.ceil(24 / buffer)
      let passes = 0
      for (let runs = initial; runs > 1; runs = Math.ceil(runs / fanIn)) passes++
      assert.equal(run('external-merge-sort', options).steps.at(-1)?.detail, sorted)
      assert.equal(metrics('external-merge-sort', options)['Records written'], (passes + 1) * 24)
    }
  }
})

test('zone-map pruning is lossless for ranges spanning two blocks and unclustered layouts', () => {
  for (let low = 0; low <= 28; low++) {
    for (const clustered of [0, 1]) assert.equal(metrics('zone-map-pruning', { low, clustered })['Matching rows'], 4)
    assert.equal(metrics('zone-map-pruning', { low, clustered: 1 })['Blocks read'], low % 4 === 0 ? 1 : 2)
  }
  assert.ok(Number(metrics('zone-map-pruning', { low: 8, clustered: 0 })['Blocks read']) > 1)
})

test('wait-for cycles roll back exactly one participant and ordered locking lets everyone commit', () => {
  for (const count of [2, 3, 4]) {
    for (const ordered of [0, 1]) {
      const report = metrics('wait-for-deadlock', { count, ordered })
      assert.equal(report['Deadlock victims'], ordered ? 0 : 1)
      assert.equal(report['Committed transactions'], ordered ? count : count - 1)
    }
  }
})

test('column runs compress or expand with streak length and seek correctly at all boundaries', () => {
  for (const streak of [1, 4, 7, 12]) {
    for (let row = 0; row < 32; row++) {
      const report = metrics('column-run-encoding', { streak, row })
      assert.equal(report['Decoded status'], Math.floor(row / streak) % 3)
      assert.equal(report['Runs inspected'], 1 + Math.floor(row / streak))
      assert.equal(report['Encoded bytes'], 2 * Math.ceil(32 / streak))
    }
  }
})

test('range frames include later peers on the same day while row frames follow physical order', () => {
  assert.deepEqual(metrics('sql-window-frames', { row: 4, back: 0 }), { 'ROWS sum': 6, 'RANGE sum': 11, 'Current day': 4 })
  assert.deepEqual(metrics('sql-window-frames', { row: 4, back: 1 }), { 'ROWS sum': 14, 'RANGE sum': 11, 'Current day': 4 })
  assert.equal(metrics('sql-window-frames', { row: 4, back: 2 })['RANGE sum'], 19)
})

test('count-min never undercounts positive updates, including the unseen probe key', () => {
  for (const width of [2, 8, 32]) {
    for (let key = 0; key <= 16; key++) {
      const report = metrics('count-min-sketch', { width, key })
      const exact = key === 16 ? 0 : Math.floor(20 / (key + 1))
      assert.equal(report['Exact count'], exact)
      assert.ok(Number(report['Estimated count']) >= exact)
      assert.equal(report['Counter cells'], width * 3)
    }
  }
  assert.equal(metrics('count-min-sketch', { width: 2, key: 0 })['Overcount'], 9)
})
