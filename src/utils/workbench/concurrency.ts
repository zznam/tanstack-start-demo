import { control, trace } from './model.ts'
import type { Experiment } from './types.ts'

const conditions: Experiment = {
  id: 'condition-variable-wakeups', title: 'Condition variable wakeups',
  question: 'A producer inserts a batch under a mutex. Which waiting consumers can take one item after a single signal or a broadcast?',
  controls: [control('waiters', 'Waiting consumers', 1, 6, 4), control('items', 'Items added together', 1, 5, 2), control('all', 'Broadcast (0 signal one, 1 wake all)', 0, 1, 1)],
  run({ waiters, items, all }) {
    const t = trace()
    const woken = all ? waiters : 1
    let queued = items
    let sleptAgain = 0
    t.record('Publish batch', `Producer adds ${items} items and notifies ${woken} waiting consumers before unlocking.`)
    for (let i = 1; i <= woken; i++) {
      if (queued) {
        queued--
        t.record('Consumer ' + i + ' takes an item', `Reacquired the mutex and observed a nonempty queue. ${queued} items remain.`)
      } else {
        sleptAgain++
        t.record('Consumer ' + i + ' waits again', 'The predicate is false after reacquiring the mutex.')
      }
    }
    return t.finish({ Consumed: items - queued, 'Items left': queued, 'Woke to empty queue': sleptAgain, 'Still waiting': waiters - (items - queued) },
      'A notification makes a waiter eligible to reacquire the mutex. Each consumer rechecks the queue in a loop and exits after one item. There are no later notifications or spurious wakeups in this batch.')
  },
}

const barrier: Experiment = {
  id: 'cyclic-worker-barrier', title: 'Reusable worker barriers',
  question: 'How much worker time is spent waiting when three workers must finish each phase before any begins the next?',
  controls: [control('phases', 'Number of phases', 2, 6, 3), control('extra', 'Extra work on the rotating slow worker (ticks)', 0, 6, 3)],
  run({ phases, extra }) {
    const t = trace()
    let release = 0
    let wait = 0
    const freeRunning = [0, 0, 0]
    for (let phase = 0; phase < phases; phase++) {
      const slow = phase % 3
      const arrivals = freeRunning.map((_, worker) => {
        const duration = 2 + (worker === slow ? extra : 0)
        freeRunning[worker] += duration
        return release + duration
      })
      release = Math.max(...arrivals)
      const delays = arrivals.map(at => release - at)
      wait += delays.reduce((sum, d) => sum + d, 0)
      t.record('Complete phase ' + (phase + 1), `Workers arrive at ticks ${arrivals.join(', ')}. Barrier generation advances at ${release}, after waits of ${delays.join(', ')} ticks.`)
    }
    return t.finish({ 'Finish with barriers (ticks)': release, 'Finish independently (ticks)': Math.max(...freeRunning), 'Total worker wait (ticks)': wait },
      'Every phase starts all three workers together. Independent workers provide a timing comparison for a workload without cross-phase dependencies. Barrier operations themselves take zero time.')
  },
}

const readerWriter: Experiment = {
  id: 'reader-writer-lock-admission', title: 'Reader–writer lock admission',
  question: 'How long does a writer wait when arriving readers may join an active reading group ahead of it?',
  controls: [control('readers', 'Readers arriving at consecutive ticks', 3, 8, 6), control('prefer', 'Give waiting writer priority (0 off, 1 on)', 0, 1, 1)],
  run({ readers, prefer }) {
    const t = trace()
    let departures: number[] = []
    let pending = 0
    let writerStart = -1
    let peak = 0
    let tick = 0
    while (tick < readers || pending || departures.length || writerStart < 0 || tick < writerStart + 2) {
      departures = departures.filter(end => end > tick)
      if (tick < readers) pending++
      const waitingWriter = tick >= 2 && writerStart < 0
      const writing = writerStart >= 0 && tick < writerStart + 2
      if (waitingWriter && !departures.length && (prefer || !pending)) {
        writerStart = tick
        t.record('Grant writer at tick ' + tick, 'Writer takes the lock exclusively for two ticks.')
      } else if (!writing && pending && (!waitingWriter || !prefer)) {
        const count = pending
        while (pending > 0) { departures.push(tick + 3); pending-- }
        peak = Math.max(peak, departures.length)
        t.record('Grant readers at tick ' + tick, `${count} readers enter for three ticks. ${departures.length} readers now hold the lock.`)
      } else {
        t.record('Observe tick ' + tick, `${departures.length} active readers, ${pending} queued readers. Writer ${writing ? 'holds the lock' : waitingWriter ? 'is waiting' : 'is inactive'}.`)
      }
      tick++
    }
    return t.finish({ 'Writer starts at tick': writerStart, 'Writer wait (ticks)': writerStart - 2, 'Peak simultaneous readers': peak },
      'The writer arrives at tick 2. Departures occur before admissions each tick. Reader preference grants the waiting group first, while writer preference holds new readers after a writer queues. The reader burst is finite.')
  },
}

const falseSharing: Experiment = {
  id: 'cache-line-false-sharing', title: 'False sharing between counters',
  question: 'How often does cache-line ownership move when workers increment distinct counters in round-robin order?',
  controls: [control('cores', 'Workers on separate cores', 2, 5, 3), control('stride', 'Distance between counters (8-byte words)', 1, 8, 1)],
  run({ cores, stride }) {
    const t = trace()
    const owner = new Map<number, number>()
    let transfers = 0
    for (let round = 1; round <= 3; round++) {
      const changes: string[] = []
      for (let core = 0; core < cores; core++) {
        const line = Math.floor(core * stride * 8 / 64)
        const previous = owner.get(line)
        if (previous !== undefined && previous !== core) {
          transfers++
          changes.push(`line ${line}: core ${previous} → ${core}`)
        }
        owner.set(line, core)
      }
      t.record('Write round ' + round, changes.length ? changes.join(', ') : 'Each line stays local or is acquired for the first time.')
    }
    return t.finish({ 'Cache lines touched': owner.size, 'Ownership transfers': transfers, 'Counter increments': cores * 3 },
      'Counter zero starts at a 64-byte line boundary. Each write obtains exclusive ownership of its line. Initial acquisitions are excluded from transfers. Evictions, prefetching and buffered writes are outside this model.')
  },
}

const channel: Experiment = {
  id: 'bounded-channel-rendezvous', title: 'Buffered channels and rendezvous',
  question: 'How quickly can a producer finish sending six messages to a consumer that reads only on periodic ticks?',
  controls: [control('capacity', 'Channel buffer slots (0 rendezvous)', 0, 5, 2), control('period', 'Consumer reads every N ticks', 1, 5, 3)],
  run({ capacity, period }) {
    const t = trace()
    const queue: number[] = []
    const received: number[] = []
    let next = 1
    let lastSend = 0
    let blocked = 0
    let tick = 0
    while (received.length < 6) {
      tick++
      const ready = tick % period === 0
      let read: number | undefined
      let action = 'Producer has finished'
      if (ready && queue.length) read = queue.shift()
      if (next <= 6) {
        if (ready && read === undefined) {
          read = next++
          lastSend = tick
          action = 'Direct handoff'
        } else if (queue.length < capacity) {
          queue.push(next++)
          lastSend = tick
          action = 'Send to buffer'
        } else {
          blocked++
          action = 'Producer waits'
        }
      }
      if (read !== undefined) received.push(read)
      t.record('Tick ' + tick + ': ' + action, `${read === undefined ? 'No message consumed' : 'Consumer receives ' + read}. Buffer [${queue.join(', ')}].`)
    }
    return t.finish({ 'Producer finishes at tick': lastSend, 'Consumer finishes at tick': tick, 'Blocked producer ticks': blocked, 'Delivery order': received.join(', ') },
      'Ticks start at one. A ready consumer reads one queued message first. If the queue was empty, it can rendezvous directly with that tick’s sender. Otherwise the producer can refill one available slot.')
  },
}

const scan: Experiment = {
  id: 'parallel-exclusive-scan', title: 'Parallel exclusive prefix scan',
  question: 'How can workers construct every prefix sum with two passes over a balanced tree?',
  controls: [control('length', 'Input elements', 2, 12, 6), control('alternate', 'Alternate signs (0 off, 1 on)', 0, 1, 0)],
  run({ length, alternate }) {
    const t = trace()
    const size = 2 ** Math.ceil(Math.log2(length))
    const values = Array.from({ length: size }, (_, i) => i >= length ? 0 : (i + 1) * (alternate && i % 2 ? -1 : 1))
    t.record('Pad to a full tree', 'Input and zero padding: [' + values.join(', ') + '].')
    let additions = 0
    for (let span = 2; span <= size; span *= 2) {
      for (let end = span - 1; end < size; end += span) {
        values[end] += values[end - span / 2]
        additions++
      }
      t.record('Upsweep span ' + span, 'Subtree sums: [' + values.join(', ') + '].')
    }
    const total = values[size - 1]
    values[size - 1] = 0
    for (let span = size; span >= 2; span /= 2) {
      for (let end = span - 1; end < size; end += span) {
        const left = end - span / 2
        const subtotal = values[left]
        values[left] = values[end]
        values[end] += subtotal
        additions++
      }
      t.record('Downsweep span ' + span, 'Prefix offsets: [' + values.join(', ') + '].')
    }
    return t.finish({ 'Exclusive prefixes': values.slice(0, length).join(', '), 'Input sum': total, 'Tree additions': additions, 'Parallel passes': 2 * Math.log2(size) },
      'Blelloch scan reduces pairs in the upsweep, then seeds the root with the addition identity. Each downsweep propagates the prefix before a subtree to its children. Padding contributes zero.')
  },
}

const reduction: Experiment = {
  id: 'floating-reduction-order', title: 'Floating-point reduction order',
  question: 'Can changing the size of parallel chunks change a floating-point sum even when each chunk is combined in source order?',
  controls: [control('exponent', 'Power of two in the large terms', 50, 55, 53), control('chunk', 'Contiguous elements per worker', 1, 8, 3)],
  run({ exponent, chunk }) {
    const t = trace()
    const big = 2 ** exponent
    const input = [big, 1, 1, 1, -big, 1, 1, 1]
    const exact = input.reduce((total, n) => total + BigInt(n), 0n)
    const partials: number[] = []
    for (let i = 0; i < input.length; i += chunk) {
      const items = input.slice(i, i + chunk)
      const partial = items.reduce((sum, x) => sum + x, 0)
      partials.push(partial)
      t.record('Reduce chunk ' + partials.length, `[${items.join(', ')}] produces binary64 subtotal ${partial}.`)
    }
    const total = partials.reduce((sum, x) => sum + x, 0)
    t.record('Combine chunk results', `Add [${partials.join(', ')}] from left to right. The exact integer sum is ${exact}.`)
    return t.finish({ 'Computed sum': total, 'Exact integer sum': Number(exact), 'Signed error': total - Number(exact), 'Worker chunks': partials.length },
      'All input integers are representable. An intermediate addition can still round away a unit. Parallel partitioning changes the grouping of additions in IEEE 754 binary64.')
  },
}

const histogram: Experiment = {
  id: 'private-parallel-histograms', title: 'Shared and private histograms',
  question: 'How much same-bin contention can workers avoid by accumulating private histograms and merging the counts afterward?',
  controls: [control('workers', 'Workers', 2, 5, 4), control('hot', 'Rounds targeting a single hot bin', 0, 5, 3)],
  run({ workers, hot }) {
    const t = trace()
    const local = Array.from({ length: workers }, () => [0, 0, 0, 0])
    let sharedTicks = 0
    let conflicts = 0
    for (let r = 0; r < 5; r++) {
      const count = [0, 0, 0, 0]
      for (let w = 0; w < workers; w++) {
        const bin = r < hot ? 0 : (r + w) % count.length
        count[bin]++
        local[w][bin]++
      }
      const ticks = Math.max(...count)
      sharedTicks += ticks
      conflicts += count.reduce((sum, n) => sum + Math.max(0, n - 1), 0)
      t.record('Count round ' + (r + 1), `Updates per bin [${count}]. Shared atomic updates take ${ticks} ticks. Each worker makes one private write.`)
    }
    const merged = [0, 1, 2, 3].map(bin => local.reduce((sum, bins) => sum + bins[bin], 0))
    t.record('Merge per-bin counts', 'Private rows ' + local.map(row => '[' + row.join(', ') + ']').join(' + ') + ' yield [' + merged.join(', ') + '].')
    return t.finish({ Histogram: merged.join(', '), 'Shared update ticks': sharedTicks, 'Contending updates': conflicts, 'Private update ticks': 5, 'Merge additions': 4 * (workers - 1) },
      'A round ends after all updates finish. Different bins update concurrently and one bin serializes its atomic increments. Private update ticks exclude the later merge, which adds each worker’s count for each bin.')
  },
}

const forkJoin: Experiment = {
  id: 'fork-join-grain-size', title: 'Fork–join grain size',
  question: 'When is subdividing a 16-element loop worth the overhead of forking and joining a task?',
  controls: [control('leaf', 'Maximum leaf size', 1, 16, 4), control('overhead', 'Ticks per fork and per join', 0, 3, 1)],
  run({ leaf, overhead }) {
    const t = trace()
    // The two children of each fork run concurrently with unlimited workers.
    function execute(start: number, end: number): { work: number; span: number; leaves: number } {
      const n = end - start
      if (n <= leaf) {
        t.record('Process [' + start + ', ' + end + ')', n + ' elements each need one sequential tick in this leaf.')
        return { work: n, span: n, leaves: 1 }
      }
      const middle = start + Math.floor(n / 2)
      const left = execute(start, middle)
      const right = execute(middle, end)
      const work = left.work + right.work + 2 * overhead
      const span = Math.max(left.span, right.span) + 2 * overhead
      t.record('Combine [' + start + ', ' + end + ')', `Child spans ${left.span} and ${right.span} overlap. Fork and join add ${2 * overhead} ticks. Subtree work ${work}, span ${span}.`)
      return { work, span, leaves: left.leaves + right.leaves }
    }
    const measured = execute(0, 16)
    return t.finish({ 'Total work (ticks)': measured.work, 'Parallel span (ticks)': measured.span, 'Leaf tasks': measured.leaves, 'Sequential loop (ticks)': 16 },
      'Work sums every operation. Span follows the longest dependency chain with unlimited workers. Each internal node pays one serial fork cost before its children and one join cost after them.')
  },
}

const gracePeriod: Experiment = {
  id: 'read-copy-update-grace', title: 'Read-copy-update grace periods',
  question: 'When can a writer reclaim an old immutable version while readers keep taking snapshots of the replacement?',
  controls: [control('oldDuration', 'First reader duration (ticks)', 1, 7, 5), control('newDuration', 'New reader duration (ticks)', 1, 7, 4)],
  run({ oldDuration, newDuration }) {
    const t = trace()
    const starts = [
      { name: 'A', at: 0, duration: oldDuration }, { name: 'B', at: 1, duration: 2 },
      { name: 'C', at: 2, duration: newDuration }, { name: 'D', at: 3, duration: 2 },
    ]
    let active: { name: string; version: number; end: number }[] = []
    let version = 1
    let reclaimed = -1
    let newerAtReclaim = 0
    const finish = Math.max(...starts.map(item => item.at + item.duration))
    for (let at = 0; at <= finish; at++) {
      const exiting = active.filter(r => r.end === at)
      for (const reader of exiting) t.record('Tick ' + at + ': release ' + reader.name, 'Reader finishes using version ' + reader.version + '.')
      active = active.filter(r => r.end > at)
      if (at === 2) {
        version = 2
        t.record('Publish at tick 2', 'Future readers acquire immutable version 2. Existing readers retain their original snapshot.')
      }
      for (const arrival of starts.filter(item => item.at === at)) {
        active.push({ name: arrival.name, version, end: at + arrival.duration })
        t.record('Tick ' + at + ': acquire ' + arrival.name, `Capture version ${version} through the start of tick ${at + arrival.duration}.`)
      }
      if (version === 2 && reclaimed < 0 && active.every(reader => reader.version !== 1)) {
        reclaimed = at
        newerAtReclaim = active.length
        t.record('Reclaim version 1', 'All pre-publication readers have quiesced at tick ' + at + '.')
      }
    }
    return t.finish({ 'Old version reclaimed at tick': reclaimed, 'Grace period (ticks)': reclaimed - 2, 'New readers active at reclaim': newerAtReclaim, 'All readers finished at tick': finish },
      'This model tracks readers’ selected versions explicitly. At a tick, releases happen first, then publication, then new acquisitions. A reader acquiring after publication cannot retain the old version.')
  },
}

const atomicUpdate: Experiment = {
  id: 'compare-exchange-contention', title: 'Compare-and-exchange contention',
  question: 'How many retries occur when increments that observed the same shared counter compete to commit?',
  controls: [control('threads', 'Threads incrementing once', 2, 8, 5), control('batch', 'Simultaneous readers per round', 1, 6, 3)],
  run({ threads, batch }) {
    const t = trace()
    const waiting = Array.from({ length: threads }, (_, i) => i + 1)
    let value = 0
    let attempts = 0
    let failures = 0
    while (waiting.length) {
      const group = waiting.splice(0, batch)
      const snapshot = value
      const retrying: number[] = []
      for (const thread of group) {
        attempts++
        if (value === snapshot) value = snapshot + 1
        else { failures++; retrying.push(thread) }
      }
      waiting.push(...retrying)
      t.record('Commit round ' + value, `Threads ${group.join(', ')} all observed ${snapshot}. Thread ${group[0]} increments to ${value}. Retry queue [${waiting.join(', ')}].`)
    }
    return t.finish({ 'Final counter': value, 'Compare-exchange attempts': attempts, 'Failed attempts': failures, 'Successful increments': threads },
      'Every contender reads before any writes in its round. Attempts then commit in queue order. A mismatch puts the thread at the back of the queue to reread. This is a deterministic interleaving with no spurious failures.')
  },
}

const mergePath: Experiment = {
  id: 'co-ranked-parallel-merge', title: 'Co-ranked parallel merge',
  question: 'How can workers merge two sorted arrays into disjoint output slices while preserving left-before-right tie order?',
  controls: [control('workers', 'Output slices', 1, 5, 3), control('shift', 'Offset added to right-hand keys', -2, 2, 0)],
  run({ workers, shift }) {
    const t = trace()
    const a = [1, 3, 3, 7, 9]
    const b = [2, 3, 6, 9].map(x => x + shift)
    const total = a.length + b.length
    // k output positions contain i left items and j=k-i right items.
    function cut(k: number) {
      let low = Math.max(0, k - b.length)
      let high = Math.min(k, a.length)
      while (low <= high) {
        const i = Math.floor((low + high) / 2)
        const j = k - i
        if (i > 0 && j < b.length && a[i - 1] > b[j]) high = i - 1
        else if (j > 0 && i < a.length && b[j - 1] >= a[i]) low = i + 1
        else return { i, j }
      }
      throw new Error('No stable co-rank for sorted inputs')
    }
    t.record('Read sorted input', 'Left [' + a.join(', ') + '], right [' + b.join(', ') + '].')
    const merged: string[] = []
    const loads: number[] = []
    let begin = cut(0)
    for (let w = 1; w <= workers; w++) {
      const end = cut(Math.floor(total * w / workers))
      const slice: string[] = []
      let { i, j } = begin
      while (i < end.i || j < end.j) {
        if (i < end.i && (j === end.j || a[i] <= b[j])) slice.push('L' + a[i++])
        else slice.push('R' + b[j++])
      }
      t.record('Merge slice ' + w, `Left [${begin.i}, ${end.i}), right [${begin.j}, ${end.j}). Write ${slice.join(', ')} to this output slice.`)
      merged.push(...slice)
      loads.push(slice.length)
      begin = end
    }
    return t.finish({ 'Merged tagged keys': merged.join(', '), 'Items per worker': loads.join(', '), 'Maximum slice': Math.max(...loads) },
      'Binary searches locate the two input prefixes at each output boundary. At an equal key the left input takes precedence, including across boundaries. Workers merge their slices independently.')
  },
}

const nestedPool: Experiment = {
  id: 'nested-thread-pool-waits', title: 'Nested waits in a thread pool',
  question: 'Can parents that submit child jobs to the same bounded pool finish when a waiting parent holds onto its worker?',
  controls: [control('workers', 'Pool workers', 1, 4, 2), control('parents', 'Parent jobs initially queued', 1, 5, 3), control('suspend', 'Release worker on wait (0 off, 1 on)', 0, 1, 0)],
  run({ workers, parents, suspend }) {
    const t = trace()
    type Job = { parent: number; kind: 'start' | 'child' | 'resume' }
    const queue: Job[] = Array.from({ length: parents }, (_, i) => ({ parent: i + 1, kind: 'start' }))
    const parked = new Set<number>()
    const childDone = new Set<number>()
    let completed = 0
    let ticks = 0
    while (completed < parents) {
      const resumed = [...parked].filter(id => childDone.has(id))
      const dispatched = queue.splice(0, workers - parked.size)
      if (!resumed.length && !dispatched.length) {
        t.record('No worker can progress', `${parked.size} workers are held by waiting parents. The queue contains ${queue.length} jobs.`)
        break
      }
      ticks++
      const actions: string[] = []
      for (const id of resumed) {
        parked.delete(id)
        completed++
        actions.push('finish waiting parent ' + id)
      }
      for (const job of dispatched) {
        const id = job.parent
        if (job.kind === 'start') {
          queue.push({ kind: 'child', parent: id })
          if (!suspend) parked.add(id)
          actions.push(`parent ${id} queues child and ${suspend ? 'suspends' : 'holds worker'}`)
        } else if (job.kind === 'child') {
          childDone.add(id)
          if (suspend) queue.push({ kind: 'resume', parent: id })
          actions.push('child ' + id + ' finishes')
        } else {
          completed++
          actions.push('resume and finish parent ' + id)
        }
      }
      t.record('Execute tick ' + ticks, actions.join('. ') + '.')
    }
    return t.finish({ Outcome: completed === parents ? 'Complete' : 'Starved', 'Parents completed': completed, 'Active ticks': ticks, 'Workers held at end': parked.size },
      'Each parent start, child execution and parent continuation occupies one worker for one tick. Dispatch is FIFO. A blocked parent reserves its worker, whereas a suspended parent queues its continuation after its child finishes.')
  },
}

export const concurrency: Experiment[] = [
  conditions, barrier, readerWriter, falseSharing, channel, scan, reduction, histogram,
  forkJoin, gracePeriod, atomicUpdate, mergePath, nestedPool,
]
