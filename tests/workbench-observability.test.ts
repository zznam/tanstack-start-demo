import assert from 'node:assert/strict'
import test from 'node:test'
import { observability } from '../src/utils/workbench/observability.ts'

function run(id: string, values: Record<string, number>) {
  const model = observability.find(item => item.id === id)
  assert.ok(model, id)
  const result = model.run(values)
  return { steps: result.steps, metrics: Object.fromEntries(result.metrics.map(m => [m.label, m.value])) }
}

test('histogram interpolation uses cumulative counts and the requested rank within a nonempty bucket', () => {
  const durations = [12, 14, 18, 20, 22, 26, 29, 35, 42, 55, 85, 180]
  for (const percentile of [50, 75, 90, 95, 99]) {
    for (const width of [5, 10, 25, 50]) {
      const { metrics } = run('histogram-tail-latency', { percentile, width })
      const rank = percentile * durations.length / 100
      const nearest = durations[Math.ceil(rank) - 1]
      const upper = Math.ceil(nearest / width) * width
      const lower = upper - width
      const before = durations.filter(x => x <= lower).length
      const inside = durations.filter(x => lower < x && x <= upper).length
      assert.equal(metrics['Nearest-rank sample (ms)'], nearest)
      assert.equal(metrics['Bucket estimate (ms)'], Number((lower + width * (rank - before) / inside).toFixed(2)))
    }
  }
})

test('a burn page needs both windows and includes the three-times-budget threshold', () => {
  const burst = (errors: number, duration: number) => run('multiwindow-slo-burn', { errors, duration }).metrics
  // Three burst minutes and three quiet minutes give (3 × 58 + 3 × 2) / 60 exactly 3×.
  assert.deepEqual(burst(58, 3), { 'First page (minute)': 12, 'Two-minute burn': 5.8, 'Six-minute burn': 3 })
  assert.equal(burst(57, 3)['First page (minute)'], 'None')
  assert.deepEqual(burst(80, 1), { 'First page (minute)': 'None', 'Two-minute burn': 4.1, 'Six-minute burn': 1.5 })
  assert.equal(burst(80, 6)['First page (minute)'], 9)
})

test('hash and tail sampling retain exactly the requested budget in priority order', () => {
  for (const policy of [0, 1]) {
    const ordered = policy ? ['F', 'C', 'B', 'G', 'E', 'D', 'H', 'A'] : ['D', 'E', 'H', 'A', 'G', 'F', 'C', 'B']
    for (let slots = 1; slots <= 8; slots++) {
      const retained = ordered.slice(0, slots)
      const { metrics } = run('trace-retention-priority', { slots, policy })
      assert.equal(metrics['Retained IDs'], retained.join(', '))
      assert.equal(metrics['Errors retained (of 2)'], retained.filter(id => ['C', 'F'].includes(id)).length)
      assert.equal(metrics['Slow traces retained (of 3)'], retained.filter(id => ['B', 'F', 'G'].includes(id)).length)
    }
  }
})

test('exclusive span time subtracts the union of overlapping, adjacent or nested children', () => {
  for (const duration of [10, 20, 45, 62, 65]) {
    for (const start of [10, 20, 30, 42, 60, 65]) {
      const covered = Array.from({ length: 100 }, (_, t) =>
        (t >= 10 && t < 10 + duration) || (t >= start && t < start + 30) || (t >= 72 && t < 90),
      ).filter(Boolean).length
      const { metrics } = run('overlapping-child-spans', { duration, start })
      assert.deepEqual(metrics, {
        'Exclusive wall time (ms)': 100 - covered, 'Child coverage (ms)': covered,
        'Double-counted by summing (ms)': duration + 30 + 18 - covered,
      })
    }
  }
})

test('label budgets count repeated overflows as requests while counting each label combination once', () => {
  for (const raw of [0, 1]) {
    const keys = Array.from({ length: 24 }, (_, i) =>
      [i % 3 === 0 ? 'west' : 'east', i % 5 === 0 ? '404' : '200', raw ? i % 8 : 'template'].join('/'),
    )
    const distinct = [...new Set(keys)]
    for (const limit of [2, 4, 7, 18]) {
      const named = distinct.slice(0, limit)
      const { metrics } = run('metric-label-cardinality', { raw, limit })
      assert.equal(metrics['Distinct label sets'], raw ? 19 : 4)
      assert.equal(metrics['Named series'], named.length)
      assert.equal(metrics['Requests in overflow'], keys.filter(key => !named.includes(key)).length)
    }
  }
})

test('counter deltas count post-reset requests even when the first new snapshot is zero', () => {
  for (const reboot of [0, 1]) {
    for (const newCount of [0, 1, 12, 25]) {
      const increase = 25 + 25 + newCount + 18
      const { metrics } = run('counter-reset-rate', { reboot, newCount })
      assert.deepEqual(metrics, {
        'Reset-aware increase': increase, 'Requests per second': increase / 40,
        'Endpoint subtraction': increase - 150 * reboot, 'Detected resets': reboot,
      })
    }
  }
})

test('a high historical outlier suppresses the mean-based latency alert while leaving the median and MAD unchanged', () => {
  const fit = (outlier: number, observed: number) => run('robust-latency-baseline', { outlier, observed }).metrics
  const tight = fit(103, 106)
  const contaminated = fit(150, 106)
  // The median is 100 ms and the MAD is 1 ms in either sample.
  assert.equal(tight['Robust score'], Number((6 / 1.4826).toFixed(2)))
  assert.equal(contaminated['Robust score'], tight['Robust score'])
  assert.equal(tight['Mean-based alert'], 'Page')
  assert.equal(contaminated['Mean-based alert'], 'Observe')
  assert.equal(fit(150, 104)['Median-based alert'], 'Observe')
  assert.equal(fit(150, 105)['Median-based alert'], 'Page')
})

test('the global SLI weights requests by volume and accepts an exactly met 98% objective', () => {
  for (const volume of [1, 9, 20]) {
    for (const eastFailures of [0, 4, 11, 12, 30]) {
      const total = 100 * (volume + 1)
      const failures = volume + eastFailures
      const { metrics } = run('request-weighted-sli', { volume, eastFailures })
      assert.equal(metrics['Request success (%)'], Number((100 * (total - failures) / total).toFixed(3)))
      assert.equal(metrics['Mean of region percentages'], (99 + 100 - eastFailures) / 2)
      assert.equal(metrics['Meets 98% request SLO'], failures * 100 <= total * 2 ? 'Yes' : 'No')
    }
  }
})

test('a missing alert observation can freeze or reset pending and firing state without emitting duplicate pages', () => {
  const evaluate = (hold: number, preserve: number) => run('alert-pending-interval', { hold, preserve }).metrics
  assert.deepEqual(evaluate(3, 0), { Pages: 0, 'First firing evaluation': 'None', 'Final state': 'Pending' })
  assert.deepEqual(evaluate(3, 1), { Pages: 1, 'First firing evaluation': 5, 'Final state': 'Pending' })
  assert.deepEqual(evaluate(2, 0), { Pages: 3, 'First firing evaluation': 3, 'Final state': 'Firing' })
  assert.deepEqual(evaluate(2, 1), { Pages: 2, 'First firing evaluation': 3, 'Final state': 'Firing' })
})

test('notification timers fire before coincident arrivals and apply the minimum repeat interval per group', () => {
  const one = run('alert-notification-grouping', { wait: 3, byService: 0 })
  const sent = one.steps.filter(step => step.action.startsWith('Notify at minute'))
  assert.deepEqual(sent.map(step => step.action), ['Notify at minute 3', 'Notify at minute 11', 'Notify at minute 19'])
  assert.match(sent[0].detail, /from minutes 0, 2\./)
  assert.match(sent[1].detail, /from minutes 3, 7, 8\./)
  assert.deepEqual(one.metrics, { Notifications: 3, 'Alert events': 7, 'Longest wait (min)': 8 })
  assert.deepEqual(run('alert-notification-grouping', { wait: 3, byService: 1 }).metrics,
    { Notifications: 6, 'Alert events': 7, 'Longest wait (min)': 6 })
})

test('clock calibration gives half the asymmetric transit difference as signed error and excludes server work', () => {
  for (const out of [1, 4, 12, 30]) {
    for (const back of [1, 4, 12, 30]) {
      const { metrics } = run('trace-clock-offset', { out, back })
      assert.deepEqual(metrics, {
        'Offset estimate (ms)': 40 + (out - back) / 2, 'Error bound (±ms)': (out + back) / 2,
        'Signed estimation error (ms)': (out - back) / 2,
      })
    }
  }
})

test('log clustering includes exact similarity ties and can normalize numeric IDs before token matching', () => {
  const cluster = (similarity: number, normalize: number) => run('log-template-discovery', { similarity, normalize }).metrics
  const raw = cluster(75, 0)
  assert.equal(raw.Templates, 4)
  assert.equal(raw['Largest template support'], 3)
  assert.match(String(raw['Learned patterns']), /^order \* state ready/)
  assert.equal(cluster(76, 0).Templates, 6)
  const normalized = cluster(100, 1)
  assert.equal(normalized.Templates, 4)
  assert.match(String(normalized['Learned patterns']), /cache <number> state cold/)
  assert.equal(cluster(50, 0)['Learned patterns'], 'order * state * / cache * state *')
})

test('retention rollups retain the raw peak and account for partial final buckets at every width', () => {
  for (let width = 1; width <= 6; width++) {
    for (const peak of [100, 180, 250]) {
      // The spike is sample 6. Every other bucket averages at most 30 ms.
      const start = Math.floor(5 / width) * width
      const samples = [22, 25, 21, 30, 24, peak, 20, 25, 21, 26, 23, 20]
      const spikeWindow = samples.slice(start, start + width)
      const mean = spikeWindow.reduce((a, b) => a + b) / spikeWindow.length
      const { metrics, steps } = run('retention-rollup-resolution', { width, peak })
      assert.equal(metrics['Retained buckets'], Math.ceil(12 / width))
      assert.equal(metrics['Peak of means (ms)'], Number(mean.toFixed(2)))
      assert.equal(metrics['Peak of maxima (ms)'], peak)
      assert.equal(metrics['Spike loss with mean (ms)'], Number((peak - mean).toFixed(2)))
      if (width === 5) assert.match(steps.at(-1)!.detail, /mean 21.50 ms/)
    }
  }
})
