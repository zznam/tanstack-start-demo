import type { Control, Experiment, Result } from './types'

function control(key: string, label: string, min: number, max: number, initial: number): Control {
  return { key, label, min, max, initial }
}

// Each position in a trace is one algorithm step, independent of wall-clock time.
function trace() {
  const steps: Result['steps'] = []
  return {
    log(action: string, detail: string) {
      steps.push({ at: steps.length + 1, action, detail })
    },
    finish(metrics: Record<string, string | number>, takeaway: string): Result {
      return { metrics: Object.entries(metrics).map(([label, value]) => ({ label, value })), steps, takeaway }
    },
  }
}

const mvcc: Experiment = {
  id: 'mvcc-snapshot', title: 'MVCC snapshot reads',
  question: 'A price changes twice and is later deleted. Which version can a reader see at its chosen snapshot?',
  controls: [control('snapshot', 'Snapshot timestamp', 0, 10, 5)],
  run({ snapshot }) {
    const t = trace()
    const versions = [
      { time: 9, price: null }, { time: 7, price: 34 }, { time: 4, price: 28 }, { time: 1, price: 20 },
    ]
    for (const version of versions) {
      if (version.time > snapshot) {
        t.log('Skip newer version', `Version ${version.time} committed after snapshot ${snapshot}.`)
        continue
      }
      t.log('Resolve snapshot', version.price === null ? 'A deletion marker is visible.' : `Read price ${version.price} from version ${version.time}.`)
      return t.finish({ 'Visible price': version.price ?? 'Deleted', 'Version timestamp': version.time }, 'A snapshot uses the newest committed version at or before its timestamp. A visible deletion ends the search.')
    }
    t.log('No visible row', 'The first insert has yet to commit at this snapshot.')
    return t.finish({ 'Visible price': 'Absent', 'Version timestamp': 'None' }, 'A snapshot taken before insertion cannot see any version of this row.')
  },
}

const wal: Experiment = {
  id: 'wal-recovery', title: 'Write-ahead log recovery',
  question: 'A balance starts at 100. Move the crash through two transactions, then recover from the latest available checkpoint.',
  controls: [control('crash', 'Last durable log sequence number', 0, 6, 4), control('checkpoint', 'Enable checkpoint at record 3 (0 off, 1 on)', 0, 1, 1)],
  run({ crash, checkpoint }) {
    const t = trace()
    // Committed-only checkpoint. Recovery first accumulates redo by transaction.
    const records = [
      { tx: 'A', delta: 15 }, { tx: 'A', delta: -4 }, { tx: 'A', delta: null },
      { tx: 'B', delta: -8 }, { tx: 'B', delta: 2 }, { tx: 'B', delta: null },
    ]
    const start = checkpoint && crash >= 3 ? 3 : 0
    let balance = start === 3 ? 111 : 100
    const pending = new Map<string, number>()
    t.log('Load checkpoint', `Balance ${balance} includes commits through record ${start}.`)
    for (let i = start; i < crash; i++) {
      const { tx, delta } = records[i]
      if (delta === null) {
        balance += pending.get(tx) ?? 0
        pending.delete(tx)
        t.log('Apply committed changes', `Record ${i + 1} commits transaction ${tx}. Balance is ${balance}.`)
      } else {
        pending.set(tx, (pending.get(tx) ?? 0) + delta)
        t.log('Buffer transaction change', `Record ${i + 1} adds ${delta} to pending transaction ${tx}.`)
      }
    }
    if (pending.size) t.log('Discard uncommitted changes', `No commit record survived for ${Array.from(pending.keys()).join(', ')}.`)
    return t.finish({ 'Recovered balance': balance, 'Records scanned': crash - start, 'Uncommitted transactions': pending.size }, 'In this redo-only model the checkpoint contains committed balances. Recovery applies a transaction only when its commit record survives.')
  },
}

const writeSkew: Experiment = {
  id: 'snapshot-write-skew', title: 'Snapshot write skew',
  question: 'Two on-call doctors each leave when a colleague is available. Can both transactions commit and leave the roster empty?',
  controls: [control('overlap', 'Overlapping reads (0 sequential, 1 concurrent)', 0, 1, 1), control('validate', 'Validate read set at commit (0 off, 1 on)', 0, 1, 0)],
  run({ overlap, validate }) {
    const t = trace()
    const roster = { a: true, b: true }
    const observedA = roster.a
    t.log('Doctor A reads B', 'B is available, so A stages a change to their own row.')
    if (overlap) t.log('Doctor B reads A', 'A is still available in B’s snapshot.')
    roster.a = false
    t.log('Doctor A commits', 'A leaves. Only B remains on call.')
    const canLeave = overlap ? observedA : roster.a
    const conflict = Boolean(canLeave && validate && observedA !== roster.a)
    if (conflict) t.log('Abort doctor B', 'A changed after B read the roster. Read-set validation rejects B’s write.')
    else if (canLeave) {
      roster.b = false
      t.log('Doctor B commits', 'The two doctors wrote different rows, allowing both snapshot writes to commit.')
    } else t.log('Doctor B stays', 'The later read observes that A is already off call.')
    return t.finish({ 'Doctors on call': Number(roster.a) + Number(roster.b), 'Aborted transactions': Number(conflict) }, 'Disjoint writes can violate a shared constraint under snapshot isolation. Validating the read dependency detects this two-transaction conflict.')
  },
}

const compaction: Experiment = {
  id: 'lsm-compaction', title: 'LSM tombstone compaction',
  question: 'Merge sorted runs from newest to oldest. When is it safe to remove a deletion marker without resurrecting an old key?',
  controls: [control('depth', 'Newest runs included', 2, 3, 2)],
  run({ depth }) {
    const t = trace()
    const runs: [string, number | null][][] = [
      [['A', null], ['C', 8]], [['B', 3], ['C', 5]], [['A', 1], ['B', 1], ['D', 4]],
    ]
    const latest = new Map<string, number | null>()
    for (const [i, run] of runs.slice(0, depth).entries()) {
      for (const [key, value] of run) if (!latest.has(key)) latest.set(key, value)
      t.log(`Merge run ${i + 1}`, `Read ${run.map(([k, v]) => k + '=' + (v ?? 'deleted')).join(', ')}. Earlier runs win ties.`)
    }
    const output = Array.from(latest.entries()).sort(([a], [b]) => a.localeCompare(b))
      .filter(([, value]) => value !== null || depth < runs.length)
    t.log('Write compacted run', output.map(([k, v]) => k + '=' + (v ?? 'deleted')).join(', '))
    return t.finish({ 'Output records': output.length, 'Tombstones retained': output.filter(([, v]) => v === null).length, 'Remaining runs': 1 + runs.length - depth }, 'This model has no active snapshots. Full-depth compaction removes A and its history. Partial compaction keeps its tombstone to mask the untouched copy.')
  },
}

const rangeScan: Experiment = {
  id: 'btree-range-scan', title: 'B+ tree range scans',
  question: 'Seek into a two-level B+ tree containing keys 0–31, then scan linked leaves for an inclusive range.',
  controls: [control('low', 'First key', 0, 31, 7), control('length', 'Requested key count', 1, 16, 6)],
  run({ low, length }) {
    const t = trace()
    const high = low + length - 1
    const leafSize = 4
    const fences = [4, 8, 12, 16, 20, 24, 28]
    const firstGreater = fences.findIndex(separator => low < separator)
    const start = firstGreater < 0 ? fences.length : firstGreater
    t.log('Read root page', `Separator keys [${fences.join(', ')}] direct the seek for ${low} to leaf ${start}.`)
    let rows = 0
    let leaves = 0
    for (let leaf = start; leaf < 8 && leaf * leafSize <= high; leaf++) {
      const first = Math.max(low, leaf * leafSize)
      const last = Math.min(high, (leaf + 1) * leafSize - 1)
      rows += last - first + 1
      leaves++
      t.log('Scan leaf ' + leaf, `Emit keys ${first} through ${last}.`)
    }
    return t.finish({ 'Rows returned': rows, 'Leaf pages': leaves, 'Total page reads': 1 + leaves }, 'The root is read once. This dense integer index stops at the upper bound or the last leaf, without fetching heap rows.')
  },
}

const partitionJoin: Experiment = {
  id: 'partitioned-hash-join', title: 'Memory-bounded hash joins',
  question: 'Join orders to customer IDs. Partition both inputs, then chunk oversized build partitions and measure their repeated probe work.',
  controls: [control('partitions', 'Hash partitions', 1, 6, 2), control('capacity', 'Build memory (customer rows)', 1, 8, 3)],
  run({ partitions, capacity }) {
    const t = trace()
    const customers = Array.from({ length: 12 }, (_, i) => i + 1)
    const orders = [1, 2, 4, 1, 12, 7, 2, 8, 11, 14, 15, 5, 1, 9]
    let probes = 0
    let matches = 0
    let builds = 0
    for (let p = 0; p < partitions; p++) {
      const build = customers.filter(key => key % partitions === p)
      const probe = orders.filter(key => key % partitions === p)
      for (let offset = 0; offset < build.length; offset += capacity) {
        const chunk = new Set(build.slice(offset, offset + capacity))
        const hits = probe.filter(key => chunk.has(key)).length
        probes += probe.length
        matches += hits
        builds++
        t.log('Probe partition ' + p, `Build keys [${Array.from(chunk).join(', ')}], scan ${probe.length} orders and emit ${hits} joined rows.`)
      }
    }
    return t.finish({ 'Joined rows': matches, 'Hash table builds': builds, 'Order probes': probes }, 'Every chunk fits in memory. Extra chunks require another scan of the matching order partition. Repeated orders preserve their multiplicity.')
  },
}

// Integer avalanche function used for reproducible hash families and row placements.
function hash(value: number, seed: number) {
  let x = value ^ Math.imul(seed + 1, 0x9e3779b9)
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return (x ^ (x >>> 16)) >>> 0
}

const shardMigration: Experiment = {
  id: 'rendezvous-sharding', title: 'Rendezvous shard migration',
  question: 'Add one shard to a cluster. Compare key movement under highest-random-weight placement and modulo placement.',
  controls: [control('shards', 'Shards before expansion', 2, 8, 3), control('keys', 'Keys to place', 16, 128, 48)],
  run({ shards, keys }) {
    const t = trace()
    let moved = 0
    let moduloMoved = 0
    const displaced = Array<number>(shards).fill(0)
    for (let key = 0; key < keys; key++) {
      let winner = 0
      for (let shard = 1; shard < shards; shard++) {
        if (hash(key, shard) > hash(key, winner)) winner = shard
      }
      if (hash(key, shards) > hash(key, winner)) {
        displaced[winner]++
        moved++
      }
      const keyHash = hash(key, 0)
      if (keyHash % shards !== keyHash % (shards + 1)) moduloMoved++
    }
    displaced.forEach((count, shard) => t.log('Original shard ' + shard, `${count} keys now rank the new shard above their previous owner.`))
    return t.finish({ 'Rendezvous moves': moved, 'Modulo moves': moduloMoved, 'Rendezvous keys retained': keys - moved }, 'A new shard moves only keys for which it beats the previous highest score. Modulo changes the divisor for every key.')
  },
}

const bloom: Experiment = {
  id: 'bloom-membership', title: 'Bloom filter membership',
  question: 'Insert 20 keys into a bit array, then check 64 known-absent keys. How do filter size and hash count affect false alarms?',
  controls: [control('bits', 'Filter bits', 8, 128, 48), control('hashes', 'Hashes per key', 1, 5, 3)],
  run({ bits, hashes }) {
    const t = trace()
    const filter = new Set<number>()
    const positions = (key: number) => Array.from({ length: hashes }, (_, seed) => hash(key, seed) % bits)
    for (let key = 0; key < 20; key++) {
      const indexes = positions(key)
      indexes.forEach(index => filter.add(index))
      if (key < 3) t.log('Insert key ' + key, `Set bits ${indexes.join(', ')}.`)
    }
    t.log('Finish inserting', `All 20 keys occupy ${filter.size} of ${bits} bits.`)
    const maybePresent = (key: number) => positions(key).every(index => filter.has(index))
    let falseAlarms = 0
    for (let key = 20; key < 84; key++) {
      if (maybePresent(key)) falseAlarms++
    }
    const hits = Array.from({ length: 20 }, (_, key) => key).filter(maybePresent).length
    t.log('Probe absent keys', `Among 64 known misses, ${falseAlarms} have every requested bit set.`)
    return t.finish({ 'Set bits': filter.size, 'Inserted keys found': hits, 'False positives': falseAlarms }, 'An empty bit proves absence. A full set of probes can come from unrelated keys, so positive matches need an exact lookup.')
  },
}

const externalSort: Experiment = {
  id: 'external-merge-sort', title: 'External merge sorting',
  question: 'Sort 24 records that exceed the initial sort buffer. How do run size and the number of merge inputs change disk passes?',
  controls: [control('buffer', 'Initial sort buffer (records)', 2, 12, 4), control('fanIn', 'Runs per merge', 2, 4, 2)],
  run({ buffer, fanIn }) {
    const t = trace()
    const input = Array.from({ length: 24 }, (_, i) => (i * 7 + 3) % 24)
    let runs: number[][] = []
    for (let i = 0; i < input.length; i += buffer) {
      runs.push(input.slice(i, i + buffer).sort((a, b) => a - b))
    }
    const initial = runs.length
    t.log('Generate sorted runs', runs.map(run => '[' + run.join(', ') + ']').join(' '))
    let passes = 0
    while (runs.length > 1) {
      const next: number[][] = []
      for (let i = 0; i < runs.length; i += fanIn) {
        const group = runs.slice(i, i + fanIn)
        const heads = group.map(() => 0)
        const merged: number[] = []
        while (true) {
          let winner = -1
          for (let j = 0; j < group.length; j++) {
            if (heads[j] < group[j].length && (winner < 0 || group[j][heads[j]] < group[winner][heads[winner]])) winner = j
          }
          if (winner < 0) break
          merged.push(group[winner][heads[winner]++])
        }
        next.push(merged)
      }
      passes++
      t.log('Merge pass ' + passes, `Merge ${runs.length} input runs into ${next.length} output runs of lengths ${next.map(run => run.length).join(', ')}.`)
      runs = next
    }
    t.log('Read final run', runs[0].join(', '))
    return t.finish({ 'Initial runs': initial, 'Merge passes': passes, 'Records written': input.length * (passes + 1) }, 'Run generation and each complete merge pass write every record once in this materialized model, including single leftover runs.')
  },
}

const zoneMaps: Experiment = {
  id: 'zone-map-pruning', title: 'Zone-map block pruning',
  question: 'Read an inclusive range of four keys from 32 records. Compare pruning in clustered and shuffled layouts with four rows per block.',
  controls: [control('clustered', 'Key order (0 shuffled, 1 clustered)', 0, 1, 1), control('low', 'Lowest matching key', 0, 28, 8)],
  run({ clustered, low }) {
    const t = trace()
    const rows = Array.from({ length: 32 }, (_, i) => clustered ? i : (i * 13 + 5) % 32)
    const high = low + 3
    let reads = 0
    let matches = 0
    for (let i = 0; i < rows.length; i += 4) {
      const block = rows.slice(i, i + 4)
      const min = Math.min(...block)
      const max = Math.max(...block)
      const skip = min > high || max < low
      if (!skip) {
        reads++
        matches += block.filter(value => value >= low && value <= high).length
      }
      t.log((skip ? 'Prune block ' : 'Read block ') + i / 4, `Zone map [${min}, ${max}] ${skip ? 'excludes' : 'overlaps'} query [${low}, ${high}].`)
    }
    return t.finish({ 'Blocks read': reads, 'Blocks pruned': 8 - reads, 'Matching rows': matches }, 'Block metadata can exclude entire ranges before row decoding. A range overlap still requires testing each record.')
  },
}

const deadlocks: Experiment = {
  id: 'wait-for-deadlock', title: 'Wait-for graph deadlocks',
  question: 'Each transaction needs two adjacent resources on a ring. Watch exclusive lock acquisition, cycle detection and victim rollback.',
  controls: [control('count', 'Transactions', 2, 4, 3), control('ordered', 'Acquire by resource ID (0 off, 1 on)', 0, 1, 0)],
  run({ count, ordered }) {
    const t = trace()
    const plans = Array.from({ length: count }, (_, i) => {
      const resources = [i, (i + 1) % count]
      return ordered ? resources.sort((a, b) => a - b) : resources
    })
    const active = new Set(plans.map((_, id) => id))
    const locks = new Map<number, number>()
    const index = plans.map(() => 0)
    const release = (id: number) => {
      for (const [resource, owner] of locks) if (owner === id) locks.delete(resource)
      active.delete(id)
    }
    let commits = 0
    let victims = 0
    while (active.size) {
      const waits = new Map<number, number>()
      for (const id of active) {
        const resource = plans[id][index[id]]
        const owner = locks.get(resource)
        if (owner !== undefined) {
          waits.set(id, owner)
          t.log(`T${id} waits`, `T${owner} holds resource ${resource}.`)
        } else {
          locks.set(resource, id)
          index[id]++
          t.log(`T${id} acquires`, `Lock resource ${resource}.`)
          if (index[id] === plans[id].length) {
            release(id)
            commits++
            t.log(`T${id} commits`, 'Release both resources.')
          }
        }
      }
      for (const start of waits.keys()) {
        const path: number[] = []
        let current: number | undefined = start
        while (current !== undefined && active.has(current) && !path.includes(current)) {
          path.push(current)
          current = waits.get(current)
        }
        if (current !== undefined && path.includes(current)) {
          const cycle = path.slice(path.indexOf(current))
          const victim = Math.max(...cycle)
          t.log('Roll back youngest participant', `Cycle ${[...cycle, current].map(id => 'T' + id).join(' → ')}. T${victim} releases its locks.`)
          release(victim)
          victims++
          break
        }
      }
    }
    return t.finish({ 'Committed transactions': commits, 'Deadlock victims': victims }, 'A cycle in this single-owner wait-for graph prevents progress. A common lock acquisition order prevents cycles. Rolled-back victims are excluded from the final commit count.')
  },
}

const rle: Experiment = {
  id: 'column-run-encoding', title: 'Run-length column encoding',
  question: 'Encode 32 one-byte status values as two-byte (value, count) runs. Then seek to a row by accumulating encoded run lengths.',
  controls: [control('streak', 'Adjacent equal values', 1, 12, 4), control('row', 'Row to decode (zero-based)', 0, 31, 15)],
  run({ streak, row }) {
    const t = trace()
    const column = Array.from({ length: 32 }, (_, i) => Math.floor(i / streak) % 3)
    const runs: { value: number; count: number }[] = []
    for (const value of column) {
      const previous = runs.at(-1)
      if (previous?.value === value) previous.count++
      else runs.push({ value, count: 1 })
    }
    t.log('Encode status column', runs.map(run => `${run.value}×${run.count}`).join(', '))
    let offset = 0
    let inspected = 0
    let decoded = 0
    for (const run of runs) {
      inspected++
      if (row < offset + run.count) {
        decoded = run.value
        t.log('Decode requested row', `Row ${row} lies inside run ${inspected}, covering rows ${offset}–${offset + run.count - 1}.`)
        break
      }
      offset += run.count
    }
    return t.finish({ 'Encoded bytes': runs.length * 2, 'Raw bytes': column.length, 'Runs inspected': inspected, 'Decoded status': decoded }, 'Long runs reduce storage. Short runs can expand the column, and seeking without a skip index may traverse many runs.')
  },
}

const windowFrames: Experiment = {
  id: 'sql-window-frames', title: 'SQL window frames',
  question: 'Compare a rolling sales total over preceding rows with a range of preceding days. Repeated days form peer groups in the range frame.',
  controls: [control('row', 'Sale to inspect (one-based)', 1, 8, 4), control('back', 'Preceding rows or days', 0, 4, 1)],
  run({ row, back }) {
    const t = trace()
    const days = [1, 1, 2, 4, 4, 4, 7, 8]
    const amounts = [5, 3, 8, 6, 1, 4, 9, 2]
    const currentDay = days[row - 1]
    let rowTotal = 0
    let rangeTotal = 0
    for (const [i, day] of days.entries()) {
      const inRows = i <= row - 1 && i >= row - 1 - back
      const inRange = day >= currentDay - back && day <= currentDay
      if (inRows) rowTotal += amounts[i]
      if (inRange) rangeTotal += amounts[i]
      t.log('Sale ' + (i + 1), `Day ${day}, amount ${amounts[i]}. ROWS ${inRows ? 'includes' : 'skips'} it. RANGE ${inRange ? 'includes' : 'skips'} it.`)
    }
    return t.finish({ 'ROWS sum': rowTotal, 'RANGE sum': rangeTotal, 'Current day': currentDay }, 'ROWS uses the displayed sale order within each day. RANGE orders only by day and includes every peer with the same day, even sales listed later.')
  },
}

const countMin: Experiment = {
  id: 'count-min-sketch', title: 'Count-min frequency sketches',
  question: 'Count a skewed stream using three hash rows. Compare the estimate for a selected key against its exact frequency.',
  controls: [control('width', 'Buckets per hash row', 2, 32, 8), control('key', 'Key to estimate', 0, 16, 6)],
  run({ width, key }) {
    const t = trace()
    const counters = Array.from({ length: 3 }, () => Array<number>(width).fill(0))
    let exact = 0
    for (let item = 0; item < 16; item++) {
      const occurrences = Math.floor(20 / (item + 1))
      if (item === key) exact += occurrences
      counters.forEach((row, seed) => { row[hash(item, seed) % width] += occurrences })
    }
    const candidates = counters.map((row, seed) => {
      const slot = hash(key, seed) % width
      t.log('Probe hash row ' + (seed + 1), `Key ${key} maps to bucket ${slot}, which totals ${row[slot]} occurrences.`)
      return row[slot]
    })
    const estimate = Math.min(...candidates)
    t.log('Take minimum counter', `Smallest candidate is ${estimate}. Exact stream count is ${exact}.`)
    return t.finish({ 'Estimated count': estimate, 'Exact count': exact, 'Overcount': estimate - exact, 'Counter cells': width * counters.length }, 'With positive updates and no counter overflow, collisions only increase a counter. The minimum across hash rows limits overestimation.')
  },
}

export const dataSystems: Experiment[] = [
  mvcc, wal, writeSkew, compaction, rangeScan, partitionJoin, shardMigration,
  bloom, externalSort, zoneMaps, deadlocks, rle, windowFrames, countMin,
]
