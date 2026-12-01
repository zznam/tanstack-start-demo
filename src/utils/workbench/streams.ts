import type { Control, Experiment, Result } from './types'

type Step = Result['steps'][number]

function control(key: string, label: string, min: number, max: number, initial: number, unit?: string): Control {
  return { key, label, min, max, initial, unit }
}

function result(metrics: Record<string, string | number>, steps: Step[], takeaway: string): Result {
  return { metrics: Object.entries(metrics).map(([label, value]) => ({ label, value })), steps, takeaway }
}

export const streams: Experiment[] = [
  {
    id: 'event-time-watermarks',
    title: 'Event-time watermarks',
    question: 'Which readings enter a five-second tumbling window when timestamps arrive out of order?',
    controls: [control('lateness', 'Out-of-order allowance', 0, 12, 3, 'seconds')],
    run({ lateness }) {
      const counts = new Map<number, number>()
      let watermark = -Infinity
      let late = 0
      const steps = [2, 8, 4, 11, 6, 17, 9, 16].map((time, arrival) => {
        const start = Math.floor(time / 5) * 5
        const closed = start + 5 <= watermark
        if (closed) late++
        else counts.set(start, (counts.get(start) ?? 0) + 1)
        const before = Number.isFinite(watermark) ? watermark + 's' : 'unset'
        watermark = Math.max(watermark, time - lateness)
        return { at: arrival + 1, action: closed ? 'Drop late reading' : 'Count reading',
          detail: `Timestamp ${time}s belongs to [${start}, ${start + 5}). Watermark ${before} → ${watermark}s.` }
      })
      const windows = [...counts.entries()].sort(([a], [b]) => a - b).map(([start, n]) => `[${start}, ${start + 5}): ${n}`)
      return result({ Accepted: 8 - late, 'Late drops': late, 'Final counts': windows.join(' · ') }, steps,
        'A window accepts late arrivals until its end reaches the watermark. A longer allowance keeps more windows open.')
    },
  },
  {
    id: 'session-window-merge',
    title: 'Session window merging',
    question: 'Can a delayed visit bridge two existing sessions when you group activity by idle time?',
    controls: [control('gap', 'Maximum idle gap', 1, 9, 4, 'minutes'), control('bridge', 'Delayed visit time', 3, 13, 7, 'minutes')],
    run({ gap, bridge }) {
      let sessions: { start: number; end: number; count: number }[] = []
      const steps = [1, 3, 11, 13, 24, bridge].map((time, i) => {
        const adjacent = sessions.filter(s => s.start <= time + gap && time <= s.end + gap)
        sessions = sessions.filter(s => !adjacent.includes(s))
        sessions.push({
          start: Math.min(time, ...adjacent.map(s => s.start)),
          end: Math.max(time, ...adjacent.map(s => s.end)),
          count: adjacent.reduce((total, s) => total + s.count, 1),
        })
        sessions.sort((a, b) => a.start - b.start)
        return { at: i + 1, action: adjacent.length > 1 ? 'Merge sessions' : adjacent.length ? 'Extend session' : 'Open session',
          detail: `Visit at minute ${time}. Active ranges: ${sessions.map(s => `${s.start}–${s.end}`).join(', ')}.` }
      })
      return result({ Sessions: sessions.length, 'Largest session': Math.max(...sessions.map(s => s.count)) }, steps,
        'The model retains every session. Bridging two ranges combines their counts, including the delayed visit once.')
    },
  },
  {
    id: 'as-of-enrichment',
    title: 'Temporal table enrichment',
    question: 'Which price version applies to each sale when prices change while orders are in flight?',
    controls: [control('effective', 'Price change effective at', 2, 9, 6, 'minutes'), control('newPrice', 'New unit price', 5, 25, 14, 'credits')],
    run({ effective, newPrice }) {
      const versions = [{ at: 0, price: 10 }, { at: effective, price: newPrice }]
      let revenue = 0
      let repriced = 0
      const steps = [1, 4, 6, 8, 10].map((time, i) => {
        const version = versions.filter(v => v.at <= time).at(-1)!
        const units = [2, 1, 3, 2, 1][i]
        revenue += units * version.price
        if (version.at === effective) repriced++
        return { at: time, action: 'Resolve price version', detail: `${units} units × ${version.price} credits using the price effective at minute ${version.at}.` }
      })
      return result({ 'Sale proceeds': revenue, 'Orders using new version': repriced }, steps,
        'An as-of join chooses the latest version effective at the event timestamp, including a change at the same instant.')
    },
  },
  {
    id: 'checkpoint-replay',
    title: 'Checkpoint replay and sink commits',
    question: 'What becomes visible when a consumer crashes between durable offset checkpoints?',
    controls: [control('interval', 'Checkpoint every', 1, 6, 4, 'records'), control('crash', 'Crash after record', 1, 9, 6), control('atomic', 'Commit output with offset (0 off, 1 on)', 0, 1, 0)],
    run({ interval, crash, atomic }) {
      let visible = 0
      let checkpoint = 0
      let pending = 0
      const steps: Step[] = []
      function consume(offset: number) {
        if (atomic) pending++
        else visible++
        const commit = offset % interval === 0 || offset === 10
        if (commit) {
          checkpoint = offset
          visible += pending
          pending = 0
        }
        steps.push({ at: steps.length + 1, action: commit ? 'Commit checkpoint' : 'Process record',
          detail: `Offset ${offset}. Durable offset ${checkpoint}, visible outputs ${visible}, staged ${pending}.` })
      }
      for (let offset = 1; offset <= crash; offset++) consume(offset)
      const replayed = crash - checkpoint
      steps.push({ at: steps.length + 1, action: 'Restore checkpoint', detail: `Discard ${pending} staged outputs and resume from offset ${checkpoint + 1}.` })
      pending = 0
      for (let offset = checkpoint + 1; offset <= 10; offset++) consume(offset)
      return result({ 'Replayed records': replayed, 'Visible outputs': visible, Duplicates: visible - 10 }, steps,
        'Recovery reprocesses records after the durable offset. A sink that commits output and offset atomically keeps a single visible copy.')
    },
  },
  {
    id: 'consumer-partition-assignment',
    title: 'Consumer partition rebalancing',
    question: 'How many partitions move when a consumer joins a group using round-robin or sticky assignment?',
    controls: [control('partitions', 'Partitions', 3, 24, 12), control('members', 'Initial consumers', 2, 5, 3), control('sticky', 'Sticky assignment (0 off, 1 on)', 0, 1, 1)],
    run({ partitions, members, sticky }) {
      const before = Array.from({ length: partitions }, (_, p) => p % members)
      const after = [...before]
      const count = members + 1
      if (sticky) {
        const loads = Array.from({ length: count }, (_, i) => before.filter(owner => owner === i).length)
        while (Math.max(...loads) - Math.min(...loads) > 1) {
          const donor = loads.indexOf(Math.max(...loads))
          const target = loads.indexOf(Math.min(...loads))
          after[after.lastIndexOf(donor)] = target
          loads[donor]--
          loads[target]++
        }
      } else {
        after.forEach((_, p) => { after[p] = p % count })
      }
      const steps = after.map((owner, p) => ({
        at: p, action: owner === before[p] ? 'Keep ownership' : 'Transfer partition',
        detail: `Partition ${p}: consumer ${before[p] + 1} → consumer ${owner + 1}.`,
      }))
      const loads = Array.from({ length: count }, (_, i) => after.filter(owner => owner === i).length)
      return result({ 'Moved partitions': after.filter((owner, p) => owner !== before[p]).length, 'Partitions per consumer': loads.join(' / ') }, steps,
        'Equal-weight partitions allow a balanced assignment with a load spread of at most one. Sticky transfers preserve existing ownership where possible.')
    },
  },
  {
    id: 'bounded-resequencing',
    title: 'Bounded sequence reordering',
    question: 'How much buffer space lets a receiver repair a burst of inverted sequence numbers?',
    controls: [control('capacity', 'Waiting buffer capacity', 0, 6, 2, 'records'), control('burst', 'Inverted prefix length', 2, 7, 4, 'records')],
    run({ capacity, burst }) {
      const arrivals = [...Array.from({ length: burst }, (_, i) => burst - i), burst + 1, burst + 2]
      const buffer = new Set<number>()
      let expected = 1
      let dropped = 0
      const steps = arrivals.map((seq, i) => {
        let action: string
        if (seq === expected) {
          action = 'Emit in sequence'
          expected++
          while (buffer.delete(expected)) expected++
        } else if (buffer.size < capacity) {
          action = 'Buffer ahead of gap'
          buffer.add(seq)
        } else {
          action = 'Reject on overflow'
          dropped++
        }
        return { at: i + 1, action, detail: `Received #${seq}. Next expected #${expected}. Waiting: ${[...buffer].sort((a,b) => a-b).join(', ') || 'none'}.` }
      })
      return result({ Delivered: expected - 1, 'Overflow drops': dropped, 'Still waiting': buffer.size }, steps,
        'The receiver emits only a contiguous prefix. Rejected records leave a gap until an upstream retransmission, which this run omits.')
    },
  },
  {
    id: 'changelog-retractions',
    title: 'Changelog materialization',
    question: 'How do updates and deletions change a running total when an older update is redelivered?',
    controls: [control('updated', 'Revised invoice A', 1, 40, 18, 'credits'), control('guard', 'Track per-key version (0 off, 1 on)', 0, 1, 1)],
    run({ updated, guard }) {
      const changes = [
        { key: 'A', version: 1, value: 10 }, { key: 'B', version: 1, value: 20 },
        { key: 'A', version: 2, value: updated }, { key: 'B', version: 2, value: 0 },
        { key: 'B', version: 1, value: 20 },
      ]
      const table = new Map<string, { version: number; value: number }>()
      let total = 0
      const steps = changes.map((event, i) => {
        const prev = table.get(event.key)
        const stale = Boolean(guard && prev && event.version <= prev.version)
        if (!stale) {
          total += event.value - (prev?.value ?? 0)
          table.set(event.key, event)
        }
        return { at: i + 1, action: stale ? 'Ignore stale update' : event.value === 0 ? 'Retract deleted invoice' : 'Apply replacement',
          detail: `Invoice ${event.key} v${event.version}, value ${event.value}. Materialized total ${total} credits.` }
      })
      return result({ 'Final total': total, 'Live invoices': [...table.values()].filter(row => row.value > 0).length }, steps,
        'A versioned tombstone retains the delete version so replaying an older update cannot resurrect the invoice.')
    },
  },
  {
    id: 'credit-based-flow',
    title: 'Credit-based flow control',
    question: 'Can feedback prevent a fast publisher from filling a bounded receiver mailbox?',
    controls: [control('rate', 'Publisher rate', 1, 6, 4, 'records/tick'), control('drain', 'Receiver capacity per tick', 1, 5, 2, 'records'), control('credits', 'Honor mailbox credits (0 off, 1 on)', 0, 1, 1)],
    run({ rate, drain, credits }) {
      let waiting = 0
      let queued = 0
      let dropped = 0
      let consumed = 0
      const steps: Step[] = []
      for (let tick = 1; tick <= 6; tick++) {
        waiting += rate
        const sent = credits ? Math.min(waiting, 6 - queued) : waiting
        waiting -= sent
        const accepted = Math.min(sent, 6 - queued)
        dropped += sent - accepted
        queued += accepted
        const served = Math.min(drain, queued)
        queued -= served
        consumed += served
        steps.push({ at: tick, action: 'Publish then drain', detail: `Sent ${sent}, admitted ${accepted}, served ${served}. Sender backlog ${waiting}, receiver backlog ${queued}.` })
      }
      return result({ Consumed: consumed, Dropped: dropped, 'Sender backlog': waiting, 'Receiver backlog': queued }, steps,
        'The receiver grants credits for free slots before each send. Sustained excess production accumulates upstream when credits are enforced.')
    },
  },
  {
    id: 'sequence-pattern-detection',
    title: 'Timed event pattern matching',
    question: 'Which carts complete an add → pay → ship sequence before their per-cart deadline?',
    controls: [control('deadline', 'Maximum sequence duration', 2, 12, 6, 'minutes'), control('delay', 'Cart B shipping delay after payment', 1, 7, 3, 'minutes')],
    run({ deadline, delay }) {
      const events: [number, string, string][] = [[0,'A','add'], [1,'B','add'], [2,'A','pay'], [4,'B','pay'], [5,'C','ship'], [7,'A','ship'], [4 + delay,'B','ship']]
      events.sort(([a],[b]) => a - b)
      const carts = new Map<string, { start: number; paid: boolean }>()
      let matches = 0
      let expired = 0
      const steps = events.map(([time, key, event]) => {
        const cart = carts.get(key)
        let action = 'Ignore unmatched event'
        if (event === 'add') {
          carts.set(key, { start: time, paid: false })
          action = 'Start pattern'
        } else if (cart && time - cart.start > deadline) {
          carts.delete(key)
          expired++
          action = 'Expire pattern'
        } else if (cart && event === 'pay') {
          cart.paid = true
          action = 'Advance to paid'
        } else if (cart?.paid && event === 'ship') {
          matches++
          carts.delete(key)
          action = 'Complete pattern'
        }
        return { at: time, action, detail: `Cart ${key} received ${event} at minute ${time}. Completed sequences: ${matches}.` }
      })
      return result({ 'Matched carts': matches, 'Expired carts': expired }, steps,
        'Each cart has independent partial-match state. A shipment on the inclusive deadline still completes its sequence.')
    },
  },
  {
    id: 'distinct-visitor-sketch',
    title: 'Distinct visitor estimation',
    question: 'How closely does a fixed-size HyperLogLog sketch estimate unique visitors in a stream with repeat visits?',
    controls: [control('precision', 'Register address bits', 4, 6, 4), control('unique', 'Distinct visitors', 4, 48, 20)],
    run({ precision, unique }) {
      const registerCount = 2 ** precision
      const registers = Array<number>(registerCount).fill(0)
      const steps: Step[] = []
      for (let visit = 0; visit < unique * 2; visit++) {
        const visitor = visit % unique
        // A deterministic 32-bit integer mixer supplies the teaching dataset's hash.
        let hash = visitor + 1
        hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
        hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
        hash = (hash ^ (hash >>> 16)) >>> 0
        const register = hash >>> (32 - precision)
        const rank = Math.min(Math.clz32(hash << precision) + 1, 33 - precision)
        const previous = registers[register]
        registers[register] = Math.max(previous, rank)
        steps.push({ at: visit + 1, action: rank > previous ? 'Raise register' : 'Keep register',
          detail: `Visitor ${visitor + 1}, register ${register}, zero-run rank ${rank}. Stored maximum ${registers[register]}.` })
      }
      const alpha = ({ 16: 0.673, 32: 0.697, 64: 0.709 } as Record<number, number>)[registerCount]
      const raw = alpha * registerCount ** 2 / registers.reduce((sum, rank) => sum + 2 ** -rank, 0)
      const empty = registers.filter(rank => rank === 0).length
      const estimate = Math.round(raw <= 2.5 * registerCount && empty ? registerCount * Math.log(registerCount / empty) : raw)
      return result({ 'Estimated visitors': estimate, 'Actual visitors': unique, Registers: registerCount }, steps,
        'Each visitor appears twice. Repeated hashes leave register maxima unchanged. The estimate uses linear counting for small ranges when empty registers remain.')
    },
  },
  {
    id: 'reservoir-sampling',
    title: 'Single-pass reservoir sampling',
    question: 'Which events survive Algorithm R when a fixed reservoir samples a longer stream?',
    controls: [control('size', 'Sample slots', 1, 8, 4), control('length', 'Stream length', 8, 32, 16), control('seed', 'Random seed', 1, 100, 11)],
    run({ size, length, seed }) {
      let state = seed
      const sample: number[] = []
      let replacements = 0
      const steps: Step[] = []
      for (let item = 1; item <= length; item++) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0
        const slot = item <= size ? item - 1 : Math.floor((state / 2 ** 32) * item)
        let action = 'Skip record'
        if (slot < size) {
          action = sample.length < size ? 'Fill empty slot' : 'Replace sample'
          if (item > size) replacements++
          sample[slot] = item
        }
        steps.push({ at: item, action, detail: `Record ${item}, candidate slot ${slot + 1}, reservoir [${sample.join(', ')}].` })
      }
      return result({ 'Sampled records': sample.join(', '), Replacements: replacements, 'Slots used': sample.length }, steps,
        'After the reservoir fills, record i enters with probability k/i under uniform random draws. The seeded generator makes this particular trace repeatable.')
    },
  },
  {
    id: 'interval-stream-join',
    title: 'Interval stream joins',
    question: 'Which same-customer clicks can be credited to a purchase inside a configurable lookback?',
    controls: [control('lookback', 'Attribution lookback', 1, 10, 4, 'minutes'), control('purchase', 'Customer A purchase time', 5, 13, 9, 'minutes')],
    run({ lookback, purchase }) {
      const clicks = [{ id: 1, time: 1, key: 'A' }, { id: 2, time: 5, key: 'A' }, { id: 3, time: 6, key: 'B' }, { id: 4, time: 8, key: 'A' }]
      const purchases = [{ time: purchase, key: 'A' }, { time: 10, key: 'B' }, { time: 14, key: 'A' }].sort((a,b) => a.time - b.time)
      let pairs = 0
      let unmatched = 0
      const steps = purchases.map(p => {
        const matches = clicks.filter(c => c.key === p.key && c.time >= p.time - lookback && c.time <= p.time)
        pairs += matches.length
        if (!matches.length) unmatched++
        return { at: p.time, action: matches.length ? 'Emit matching pairs' : 'No eligible clicks',
          detail: `Customer ${p.key}, inclusive interval [${p.time - lookback}, ${p.time}] min. Eligible click IDs: ${matches.map(c => c.id).join(', ') || 'none'}.` }
      })
      return result({ 'Joined pairs': pairs, 'Purchases without matches': unmatched }, steps,
        'An interval join emits every qualifying pair, so a single purchase can produce multiple rows. This finite example assumes the complete click stream is available.')
    },
  },
]
