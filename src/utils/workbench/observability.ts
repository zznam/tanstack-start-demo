import { control, trace } from './model.ts'
import type { Experiment } from './types.ts'

const latencyHistogram: Experiment = {
  id: 'histogram-tail-latency',
  title: 'Histogram tail latency',
  question: 'How closely can bucket counts recover a percentile from twelve measured request durations?',
  controls: [
    control('percentile', 'Requested percentile', 50, 99, 95),
    control('width', 'Bucket width (ms)', 5, 50, 25),
  ],
  run({ percentile, width }) {
    const t = trace()
    const durations = [12, 14, 18, 20, 22, 26, 29, 35, 42, 55, 85, 180]
    const counts = Array<number>(Math.ceil(durations.at(-1)! / width)).fill(0)
    for (const ms of durations) counts[Math.ceil(ms / width) - 1]++
    const rank = (durations.length * percentile) / 100
    let cumulative = 0
    let estimate = 0
    for (const [i, count] of counts.entries()) {
      if (!count) continue
      const lower = i * width
      const upper = lower + width
      t.record(
        'Read bucket (' + lower + ', ' + upper + '] ms',
        count + ' requests bring the cumulative count to ' + (cumulative + count) + '. Target rank is ' + rank + '.',
      )
      if (cumulative + count >= rank) {
        estimate = lower + (width * (rank - cumulative)) / count
        break
      }
      cumulative += count
    }
    return t.finish(
      { 'Bucket estimate (ms)': +estimate.toFixed(2), 'Nearest-rank sample (ms)': durations[Math.ceil(rank) - 1] },
      'The histogram interpolates uniformly within the selected bucket. The sample column uses the nearest-rank definition on the sorted raw observations.',
    )
  },
}

const burnAlert: Experiment = {
  id: 'multiwindow-slo-burn',
  title: 'Multi-window error budget alerts',
  question: 'How long must an error burst persist before both the short and long burn windows trigger a page?',
  controls: [
    control('errors', 'Failed requests per burst minute', 0, 80, 50),
    control('duration', 'Burst duration (minutes)', 1, 6, 3),
  ],
  run({ errors, duration }) {
    const t = trace()
    const series = Array.from({ length: 12 }, (_, i) => (i < 12 - duration ? 2 : errors))
    let firstPage = 0
    let short = 0
    let long = 0
    for (let end = 6; end <= series.length; end++) {
      const burn = (minutes: number) => series.slice(end - minutes, end).reduce((n, v) => n + v, 0) / (minutes * 10)
      short = burn(2)
      long = burn(6)
      const fire = short >= 3 && long >= 3
      if (fire && !firstPage) firstPage = end
      t.record(
        fire ? 'Page at minute ' + end : 'Observe minute ' + end,
        'Two-minute burn ' + short.toFixed(2) + '×. Six-minute burn ' + long.toFixed(2) + '×. Both gates are 3×.',
      )
    }
    return t.finish(
      {
        'First page (minute)': firstPage || 'None',
        'Two-minute burn': +short.toFixed(2),
        'Six-minute burn': +long.toFixed(2),
      },
      'With 1,000 requests per minute and a 99% success objective, ten errors per minute consume budget at 1×. Evaluation starts when both windows are full.',
    )
  },
}

const traceSampling: Experiment = {
  id: 'trace-retention-priority',
  title: 'Trace retention under a fixed budget',
  question: 'Which failures and slow requests remain available under hash sampling or outcome-aware tail sampling?',
  controls: [
    control('slots', 'Traces to retain', 1, 8, 3),
    control('policy', 'Sampling (0 hash, 1 errors then latency)', 0, 1, 1),
  ],
  run({ slots, policy }) {
    const t = trace()
    const traces = [
      { id: 'A', ms: 14, error: false, hash: 4 },
      { id: 'B', ms: 260, error: false, hash: 8 },
      { id: 'C', ms: 46, error: true, hash: 7 },
      { id: 'D', ms: 31, error: false, hash: 1 },
      { id: 'E', ms: 52, error: false, hash: 2 },
      { id: 'F', ms: 320, error: true, hash: 6 },
      { id: 'G', ms: 162, error: false, hash: 5 },
      { id: 'H', ms: 24, error: false, hash: 3 },
    ]
    const ranked = [...traces].sort((a, b) =>
      policy ? Number(b.error) - Number(a.error) || b.ms - a.ms : a.hash - b.hash,
    )
    for (const [i, r] of ranked.entries())
      t.record(
        (i < slots ? 'Retain ' : 'Discard ') + r.id,
        'Priority ' +
          (i + 1) +
          ', fixed hash ' +
          r.hash +
          ', duration ' +
          r.ms +
          ' ms, outcome ' +
          (r.error ? 'error.' : 'success.'),
      )
    const kept = ranked.slice(0, slots)
    return t.finish(
      {
        'Errors retained (of 2)': kept.filter((r) => r.error).length,
        'Slow traces retained (of 3)': kept.filter((r) => r.ms >= 100).length,
        'Retained IDs': kept.map((r) => r.id).join(', '),
      },
      'This fixed-size batch compares the smallest independent hashes with a policy that sees completed traces. The outcome-aware sample favors diagnostics and biases raw error-rate estimates.',
    )
  },
}

const spanCoverage: Experiment = {
  id: 'overlapping-child-spans',
  title: 'Exclusive span wall time',
  question:
    'How much of a 100 ms parent span lies outside its direct children when child operations execute concurrently?',
  controls: [
    control('duration', 'First child duration (ms)', 10, 65, 45),
    control('start', 'Second child start (ms)', 10, 65, 30),
  ],
  run({ duration, start }) {
    const t = trace()
    const children = [
      [10, 10 + duration],
      [start, start + 30],
      [72, 90],
    ].sort((a, b) => a[0] - b[0])
    let covered = 0
    let end = 0
    let sum = 0
    for (const [a, b] of children) {
      const extra = Math.max(0, b - Math.max(a, end))
      covered += extra
      sum += b - a
      end = Math.max(end, b)
      t.record(
        'Account for [' + a + ', ' + b + ') ms',
        'This child adds ' + extra + ' ms of new coverage. The union now spans ' + covered + ' ms.',
      )
    }
    return t.finish(
      {
        'Exclusive wall time (ms)': 100 - covered,
        'Child coverage (ms)': covered,
        'Double-counted by summing (ms)': sum - covered,
      },
      'Subtract the union of child intervals from the parent duration. The remainder may include waiting or uninstrumented work.',
    )
  },
}

const cardinality: Experiment = {
  id: 'metric-label-cardinality',
  title: 'Metric label cardinality budgets',
  question: 'How many time series does a request counter create when a label records a raw path or a route template?',
  controls: [
    control('raw', 'Path label (0 template, 1 raw ID)', 0, 1, 1),
    control('limit', 'Named series budget', 2, 18, 7),
  ],
  run({ raw, limit }) {
    const t = trace()
    const seen = new Set<string>()
    const allocated = new Set<string>()
    let overflow = 0
    for (let i = 0; i < 24; i++) {
      const status = i % 5 === 0 ? '404' : '200'
      const path = '/orders/' + (raw ? String(1 + (i % 8)) : ':id')
      const key = (i % 3 === 0 ? 'west' : 'east') + ' ' + status + ' ' + path
      seen.add(key)
      if (allocated.has(key)) continue
      if (allocated.size < limit) {
        allocated.add(key)
        t.record('Allocate series', key + '. Named slots used: ' + allocated.size + '.')
      } else {
        overflow++
        t.record('Use overflow aggregate', key + ' contributes one request to the shared overflow counter.')
      }
    }
    return t.finish(
      { 'Distinct label sets': seen.size, 'Named series': allocated.size, 'Requests in overflow': overflow },
      'Only the first distinct label sets receive named slots. Overflow retains the request count but loses the route, region and status breakdown.',
    )
  },
}

const counterReset: Experiment = {
  id: 'counter-reset-rate',
  title: 'Counter rates across restarts',
  question: 'What request rate can be inferred from monotonic counter snapshots when the process restarts?',
  controls: [
    control('reboot', 'Restart after second interval (0 off, 1 on)', 0, 1, 1),
    control('newCount', 'Requests in third interval', 0, 25, 12),
  ],
  run({ reboot, newCount }) {
    const t = trace()
    const after = reboot ? newCount : 150 + newCount
    const snapshots = [100, 125, 150, after, after + 18]
    let increase = 0
    let resets = 0
    for (let i = 1; i < snapshots.length; i++) {
      const reset = snapshots[i] < snapshots[i - 1]
      const delta = reset ? snapshots[i] : snapshots[i] - snapshots[i - 1]
      increase += delta
      if (reset) resets++
      t.record(
        reset ? 'Detect reset' : 'Accumulate increment',
        'Second ' + i * 10 + ': ' + snapshots[i - 1] + ' → ' + snapshots[i] + ', add ' + delta + ' requests.',
      )
    }
    return t.finish(
      {
        'Reset-aware increase': increase,
        'Requests per second': increase / 40,
        'Endpoint subtraction': snapshots[4] - snapshots[0],
        'Detected resets': resets,
      },
      'Samples are ten seconds apart. A restart here resets to zero immediately after the preceding sample. Work lost before an unobserved restart cannot generally be recovered from counters.',
    )
  },
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const anomaly: Experiment = {
  id: 'robust-latency-baseline',
  title: 'Robust latency anomaly scores',
  question: 'Can a single slow historical sample hide a new latency spike when you estimate a baseline?',
  controls: [
    control('outlier', 'Slowest historical sample (ms)', 103, 150, 130),
    control('observed', 'New observation (ms)', 98, 120, 106),
  ],
  run({ outlier, observed }) {
    const t = trace()
    const history = [98, 99, 100, 100, 101, 102, outlier]
    const center = median(history)
    const mad = median(history.map((v) => Math.abs(v - center)))
    const mean = history.reduce((a, b) => a + b, 0) / history.length
    const standardDeviation = Math.sqrt(history.reduce((sum, v) => sum + (v - mean) ** 2, 0) / history.length)
    const robust = (observed - center) / (mad * 1.4826)
    const z = (observed - mean) / standardDeviation
    t.record(
      'Fit median baseline',
      'Samples ' + history.join(', ') + ' ms have median ' + center + ' and median absolute deviation ' + mad + ' ms.',
    )
    t.record(
      'Fit mean baseline',
      'The same window has mean ' +
        mean.toFixed(2) +
        ' and population standard deviation ' +
        standardDeviation.toFixed(2) +
        ' ms.',
    )
    t.record(
      'Score observation',
      observed +
        ' ms gives a robust score of ' +
        robust.toFixed(2) +
        ' and conventional z-score of ' +
        z.toFixed(2) +
        '.',
    )
    return t.finish(
      {
        'Median-based alert': robust >= 3 ? 'Page' : 'Observe',
        'Mean-based alert': z >= 3 ? 'Page' : 'Observe',
        'Robust score': +robust.toFixed(2),
        'Conventional z-score': +z.toFixed(2),
      },
      'Both one-sided detectors trigger at a score of three. The MAD uses the normal-consistency scale factor. This short fixed window illustrates estimator sensitivity.',
    )
  },
}

const rollup: Experiment = {
  id: 'request-weighted-sli',
  title: 'Traffic-weighted service indicators',
  question: 'Which success percentage describes all requests when two regions have different traffic and reliability?',
  controls: [
    control('volume', 'West traffic (hundreds of requests)', 1, 20, 9),
    control('eastFailures', 'East failures per 100 requests', 0, 30, 12),
  ],
  run({ volume, eastFailures }) {
    const t = trace()
    const success = volume * 99 + (100 - eastFailures)
    const total = volume * 100 + 100
    const weighted = (100 * success) / total
    const regional = (99 + 100 - eastFailures) / 2
    t.record('Read west region', volume * 99 + ' successes in ' + volume * 100 + ' requests.')
    t.record('Read east region', 100 - eastFailures + ' successes in 100 requests.')
    t.record(
      'Combine counts',
      success + ' / ' + total + ' requests succeeded. Equal region weighting gives ' + regional.toFixed(2) + '%.',
    )
    return t.finish(
      {
        'Request success (%)': +weighted.toFixed(3),
        'Mean of region percentages': regional,
        'Meets 98% request SLO': success * 100 >= total * 98 ? 'Yes' : 'No',
      },
      'A global request SLI gives each request one vote. Averaging the regional percentages gives each region one vote regardless of traffic.',
    )
  },
}

const pendingAlert: Experiment = {
  id: 'alert-pending-interval',
  title: 'Alert hold time and missing telemetry',
  question: 'How does a missing evaluation affect an alert that must stay above threshold before it fires?',
  controls: [
    control('hold', 'Breaching evaluations required', 1, 5, 3),
    control('preserve', 'Missing sample (0 reset, 1 hold state)', 0, 1, 1),
  ],
  run({ hold, preserve }) {
    const t = trace()
    const samples = [60, 88, 91, null, 90, 89, 65, 94, 96]
    let consecutive = 0
    let pages = 0
    let first = 0
    let state = 'Normal'
    for (const [i, value] of samples.entries()) {
      const previous = state
      if (value === null) {
        if (!preserve) consecutive = 0
      } else {
        consecutive = value >= 85 ? consecutive + 1 : 0
      }
      state = consecutive >= hold ? 'Firing' : consecutive ? 'Pending' : 'Normal'
      if (state === 'Firing' && previous !== 'Firing') {
        pages++
        if (!first) first = i + 1
      }
      t.record(
        'Evaluation ' + (i + 1) + ' · ' + state,
        (value === null ? 'Missing sample' : value + '% utilization') +
          '. Accumulated breaching samples: ' +
          consecutive +
          '.',
      )
    }
    return t.finish(
      { Pages: pages, 'First firing evaluation': first || 'None', 'Final state': state },
      'A healthy sample clears the hold counter. A missing sample either resets it or freezes it. A page is emitted only on transition into the firing state.',
    )
  },
}

const notifications: Experiment = {
  id: 'alert-notification-grouping',
  title: 'Alert notification coalescing',
  question:
    'How many notifications are sent when nearby alerts can share an initial wait and a minimum repeat interval?',
  controls: [
    control('wait', 'Initial group wait (minutes)', 0, 6, 3),
    control('byService', 'Group alerts by service (0 all, 1 separate)', 0, 1, 1),
  ],
  run({ wait, byService }) {
    const t = trace()
    const alerts: [number, string][] = [
      [0, 'billing'],
      [2, 'billing'],
      [3, 'search'],
      [7, 'billing'],
      [8, 'search'],
      [16, 'billing'],
      [17, 'search'],
    ]
    const last = new Map<string, number>()
    const pending = new Map<string, { due: number; arrivals: number[] }>()
    let sent = 0
    let maximumDelay = 0
    function flush(through: number) {
      const ready = [...pending.entries()]
        .filter(([, group]) => group.due <= through)
        .sort((a, b) => a[1].due - b[1].due)
      for (const [key, { due, arrivals }] of ready) {
        sent++
        maximumDelay = Math.max(maximumDelay, due - arrivals[0])
        t.record(
          'Notify at minute ' + due,
          key + ' combines ' + arrivals.length + ' alert(s) from minutes ' + arrivals.join(', ') + '.',
        )
        last.set(key, due)
        pending.delete(key)
      }
    }
    for (const [at, service] of alerts) {
      flush(at)
      const key = byService ? service : 'all services'
      const previous = last.get(key)
      const due = previous === undefined ? at + wait : Math.max(at, previous + 8)
      const group = pending.get(key) ?? { due, arrivals: [] }
      group.arrivals.push(at)
      pending.set(key, group)
      t.record(
        'Receive ' + service + ' at minute ' + at,
        'Queue in ' + key + ' for notification at minute ' + group.due + '.',
      )
    }
    flush(Infinity)
    return t.finish(
      { Notifications: sent, 'Alert events': alerts.length, 'Longest wait (min)': maximumDelay },
      'Each group waits once before its first send. Subsequent sends are at least eight minutes apart. A timer already due at an arrival time fires first.',
    )
  },
}

const clock: Experiment = {
  id: 'trace-clock-offset',
  title: 'Cross-host clock calibration',
  question: 'What clock-offset interval does a round trip support when the outbound and return network delays differ?',
  controls: [control('out', 'Outbound delay (ms)', 1, 30, 4), control('back', 'Return delay (ms)', 1, 30, 12)],
  run({ out, back }) {
    const t = trace()
    const send = 100
    const trueOffset = 40
    const receiveRemote = send + out + trueOffset
    const replyRemote = receiveRemote + 5
    const finish = send + out + 5 + back
    const lower = replyRemote - finish
    const upper = receiveRemote - send
    const midpoint = (lower + upper) / 2
    t.record(
      'Stamp request and response',
      'Client send/receive: ' +
        send +
        '/' +
        finish +
        ' ms. Server receive/send: ' +
        receiveRemote +
        '/' +
        replyRemote +
        ' ms.',
    )
    t.record(
      'Bound server minus client offset',
      'Nonnegative transit times constrain the offset to [' + lower + ', ' + upper + '] ms.',
    )
    t.record(
      'Choose midpoint estimate',
      'The midpoint is ' + midpoint + ' ms. Simulated true offset is ' + trueOffset + ' ms.',
    )
    return t.finish(
      {
        'Offset estimate (ms)': midpoint,
        'Error bound (±ms)': (upper - lower) / 2,
        'Signed estimation error (ms)': midpoint - trueOffset,
      },
      'The clocks have constant offset and no drift during the exchange. Symmetric network delays make the midpoint exact. Server processing time is excluded from the uncertainty.',
    )
  },
}

const templates: Experiment = {
  id: 'log-template-discovery',
  title: 'Online log template discovery',
  question:
    'When do events with changing IDs form one useful template, and when do distinct messages collapse together?',
  controls: [
    control('similarity', 'Minimum matching token positions (%)', 40, 100, 70),
    control('normalize', 'Normalize numeric tokens (0 off, 1 on)', 0, 1, 0),
  ],
  run({ similarity, normalize }) {
    const t = trace()
    const messages = [
      'order 12 state ready',
      'order 34 state ready',
      'order 12 state sent',
      'cache 12 state ready',
      'order 56 state sent',
      'cache 34 state cold',
      'order 12 state ready',
    ]
    const clusters: { tokens: string[]; hits: number }[] = []
    for (const message of messages) {
      const tokens = message.split(' ').map((token) => (normalize && /^\d+$/.test(token) ? '<number>' : token))
      let best = -1
      let bestMatches = -1
      for (const [i, cluster] of clusters.entries()) {
        const matches = tokens.filter((token, k) => cluster.tokens[k] === token).length
        if (matches * 100 >= similarity * tokens.length && matches > bestMatches) {
          best = i
          bestMatches = matches
        }
      }
      if (best === -1) {
        clusters.push({ tokens, hits: 1 })
        t.record('Open template ' + clusters.length, message + ' seeds “' + tokens.join(' ') + '”.')
      } else {
        const cluster = clusters[best]
        cluster.tokens = cluster.tokens.map((old, i) => (old === tokens[i] ? old : '*'))
        cluster.hits++
        t.record(
          'Update template ' + (best + 1),
          message +
            ' shares ' +
            bestMatches +
            '/4 literal positions. Template is now “' +
            cluster.tokens.join(' ') +
            '”.',
        )
      }
    }
    return t.finish(
      {
        Templates: clusters.length,
        'Largest template support': Math.max(...clusters.map((c) => c.hits)),
        'Learned patterns': clusters.map((c) => c.tokens.join(' ')).join(' / '),
      },
      'This fixed-width online miner compares literal positions, chooses the earliest highest-scoring template, and generalizes mismatches to wildcards. Wildcards contribute no literal match.',
    )
  },
}

const downsampling: Experiment = {
  id: 'retention-rollup-resolution',
  title: 'Retention rollups and hidden peaks',
  question: 'How much of a brief latency spike survives when an older time series is retained at a coarser resolution?',
  controls: [
    control('width', 'Samples per retained bucket', 1, 6, 4),
    control('peak', 'One-sample spike (ms)', 100, 250, 180),
  ],
  run({ width, peak }) {
    const t = trace()
    const samples = [22, 25, 21, 30, 24, peak, 20, 25, 21, 26, 23, 20]
    let highestMean = 0
    let highestMax = 0
    let buckets = 0
    for (let i = 0; i < samples.length; i += width) {
      const window = samples.slice(i, i + width)
      const mean = window.reduce((a, b) => a + b, 0) / window.length
      const high = Math.max(...window)
      highestMean = Math.max(highestMean, mean)
      highestMax = Math.max(highestMax, high)
      buckets++
      t.record(
        'Roll up samples ' + (i + 1) + '–' + (i + window.length),
        'Store mean ' + mean.toFixed(2) + ' ms, minimum ' + Math.min(...window) + ' ms, and maximum ' + high + ' ms.',
      )
    }
    return t.finish(
      {
        'Retained buckets': buckets,
        'Peak of means (ms)': +highestMean.toFixed(2),
        'Peak of maxima (ms)': highestMax,
        'Spike loss with mean (ms)': +(highestMax - highestMean).toFixed(2),
      },
      'Buckets start at the first sample and include a partial final bucket. Keeping the maximum preserves spike magnitude while coarsening its time location.',
    )
  },
}

export const observability: Experiment[] = [
  latencyHistogram,
  burnAlert,
  traceSampling,
  spanCoverage,
  cardinality,
  counterReset,
  anomaly,
  rollup,
  pendingAlert,
  notifications,
  clock,
  templates,
  downsampling,
]
