import assert from 'node:assert/strict'
import test from 'node:test'
import { numerical } from '../src/utils/workbench/numerical.ts'

function metrics(id: string, settings: Record<string, number>) {
  const model = numerical.find(item => item.id === id)
  assert.ok(model, id)
  const values = Object.fromEntries(model.controls.map(c => [c.key, c.initial]))
  return Object.fromEntries(model.run({ ...values, ...settings }).metrics.map(m => [m.label, m.value]))
}

const close = (value: string | number, expected: number, tolerance = 1e-7) =>
  assert.ok(Math.abs(Number(value) - expected) <= tolerance, `${value} should be within ${tolerance} of ${expected}`)

test('bisection certifies the midpoint against a reference root and stops at the requested tolerance', () => {
  const knownRoot = 1.5213797068045676
  for (let budget = 1; budget <= 18; budget++) {
    for (let digits = 1; digits <= 6; digits++) {
      const m = metrics('bracketed-bisection', { budget, digits })
      const n = Number(m.Bisections)
      close(m['Certified error bound'], 2 ** (-n - 1), 5e-10)
      assert.ok(Math.abs(Number(m['Root estimate']) - knownRoot) <= Number(m['Certified error bound']))
      assert.equal(m['Target met'], Number(m['Certified error bound']) <= 10 ** -digits ? 'Yes' : 'No')
      assert.ok(n <= budget)
    }
  }
})

test('adaptive quadrature reports failed tolerance when capped and shares endpoint samples', () => {
  const capped = metrics('adaptive-simpson', { digits: 9, depth: 0 })
  assert.equal(capped['Over-tolerance leaves'], 1)
  assert.equal(capped['Function evaluations'], 5)
  const refined = metrics('adaptive-simpson', { digits: 9, depth: 4 })
  close(refined.Integral, Math.LN2, 1e-9)
  assert.ok(Number(refined['Absolute error']) < 1e-10)
  assert.equal(refined['Function evaluations'], 4 * Number(refined['Final panels']) + 1)
})

test('four-digit elimination loses the first unknown with a tiny pivot and recovers it after swapping', () => {
  const direct = metrics('rounded-pivot-elimination', { exponent: 5, pivot: 0 })
  const swapped = metrics('rounded-pivot-elimination', { exponent: 5, pivot: 1 })
  assert.deepEqual(direct, { 'Computed x': 0, 'Computed y': 1, Multiplier: 100000, 'Maximum solution error': 1 })
  assert.deepEqual(swapped, { 'Computed x': 1, 'Computed y': 1, Multiplier: 1e-5, 'Maximum solution error': 0 })
  assert.equal(metrics('rounded-pivot-elimination', { exponent: 2, pivot: 0 })['Computed x'], 1)
})

test('three conjugate directions solve the original equation over the full diagonal-shift range', () => {
  for (let shift = 0; shift <= 8; shift++) {
    const m = metrics('conjugate-gradient-solve', { steps: 3, shift })
    const [x, y, z] = ['Solution x₁', 'Solution x₂', 'Solution x₃'].map(label => Number(m[label]))
    close((2 + shift) * x - y, 1)
    close(-x + (3 + shift) * y - z, 0)
    close(-y + (4 + shift) * z, 0)
    assert.equal(m['Residual norm'], 0)
    assert.ok(Number(metrics('conjugate-gradient-solve', { steps: 2, shift })['Residual norm']) > 0)
  }
})

test('power iteration converges toward a known eigenpair from a nonaligned initial direction', () => {
  const first = metrics('dominant-eigenpair', { a: 2, steps: 1 })
  assert.equal(first['Dominant eigenvalue'], 3)
  assert.equal(first['Eigenvalue estimate'], 2.8)
  assert.equal(first['Eigenpair residual'], 0.6)
  close(first['Subdominant/dominant ratio'], 1 / 3)
  const later = metrics('dominant-eigenpair', { a: 2, steps: 12 })
  close(later['Eigenvalue estimate'], 3)
  assert.ok(Number(later['Eigenpair residual']) < 1e-5)
})

test('barycentric interpolation returns nodal values without division by zero and exposes endpoint oscillations', () => {
  for (const cluster of [0, 1]) {
    assert.equal(metrics('barycentric-runge', { degree: 12, percent: 100, cluster })['Absolute error'], 0)
    assert.equal(metrics('barycentric-runge', { degree: 6, percent: 0, cluster })['Interpolated value'], 1)
  }
  assert.ok(Number(metrics('barycentric-runge', { degree: 8, percent: 94, cluster: 0 })['Absolute error']) > 0.9)
  assert.ok(Number(metrics('barycentric-runge', { degree: 8, percent: 94, cluster: 1 })['Absolute error']) < 0.02)
})

test('Euler growth classification handles undamped, extinguished, growing and backward-stable steps', () => {
  const get = (tenths: number, rate: number, backward = 0) => metrics('euler-stability-region', { tenths, rate, backward })
  assert.equal(get(5, 4)['Numerical y'], 1)
  assert.equal(get(5, 4)['Amplitude behavior'], 'Undamped')
  assert.equal(get(5, 2)['Numerical y'], 0)
  assert.equal(get(10, 4)['Numerical y'], 729)
  close(get(10, 4, 1)['Numerical y'], 0.2 ** 6)
  assert.equal(get(10, 4, 1)['Amplitude behavior'], 'Damped')
})

test('Verlet tracks interior energy error even when the oscillator returns to its initial state', () => {
  assert.deepEqual(metrics('verlet-energy-drift', { tenths: 10, steps: 6 }), {
    'Final position': 1, 'Final velocity': 0, 'Final energy': 0.5, 'Peak energy error': 0.09375,
  })
  assert.ok(Number(metrics('verlet-energy-drift', { tenths: 1, steps: 24 })['Peak energy error']) < 0.002)
  assert.ok(Number(metrics('verlet-energy-drift', { tenths: 22, steps: 24 })['Final energy']) > 1e8)
})

test('centered finite differences cancel first-order truncation but eventually lose distinct coordinates', () => {
  assert.equal(metrics('centered-difference-error', { exponent: 0, center: 0 })['Derivative estimate'], 5)
  assert.equal(metrics('centered-difference-error', { exponent: 0, center: 1 })['Derivative estimate'], 2)
  close(metrics('centered-difference-error', { exponent: 3, center: 1 })['Absolute error'], 1e-6, 1e-10)
  for (const center of [0, 1]) {
    const collapsed = metrics('centered-difference-error', { exponent: 17, center })
    assert.equal(collapsed['Distinct sample locations'], 1)
    assert.equal(collapsed['Derivative estimate'], 0)
  }
})

test('weighted QR ignores zero weights and gives an orthogonal weighted residual for the fitted line', () => {
  for (let weight = 0; weight <= 6; weight++) {
    for (let offset = -6; offset <= 6; offset++) {
      const m = metrics('householder-least-squares', { weight, offset })
      const b = Number(m.Intercept)
      const slope = Number(m.Slope)
      const error = [1, 3, 5, 7 + offset].map((value, x) => value - b - x * slope)
      const w = [1, 1, 1, weight]
      close(error.reduce((s, v, i) => s + v * w[i], 0), 0, 1e-6)
      close(error.reduce((s, v, i) => s + v * i * w[i], 0), 0, 1e-6)
      close(m['Weighted squared error'], error.reduce((s, v, i) => s + v * v * w[i], 0), 1e-6)
      if (!weight || !offset) { close(b, 1); close(slope, 2) }
    }
  }
})

test('Halton estimates use only requested points and skipped prefix counts compose', () => {
  const first = metrics('halton-area-estimate', { count: 8, skip: 0 })
  assert.equal(first['Points inside'], 7)
  assert.equal(first['π estimate'], 3.5)
  const second = metrics('halton-area-estimate', { count: 8, skip: 8 })
  assert.equal(metrics('halton-area-estimate', { count: 16, skip: 0 })['Points inside'], 7 + Number(second['Points inside']))
})

test('golden-section search contracts by the golden ratio and reuses every surviving probe', () => {
  for (let steps = 1; steps <= 18; steps++) {
    for (const target of [3, 15, 27]) {
      const m = metrics('golden-section-minimum', { steps, target })
      assert.equal(m['Function evaluations'], steps + 1)
      close(m['Bracket width'], 3 * ((Math.sqrt(5) - 1) / 2) ** steps)
      assert.ok(Number(m['Absolute location error']) <= Number(m['Bracket width']) / 2 + 1e-9)
    }
  }
})

test('nonnegative interval products enclose the true extremum and refinement reduces dependency excess', () => {
  assert.equal(metrics('interval-enclosure', { parts: 1, end: 100 })['Estimated upper bound'], 1)
  assert.equal(metrics('interval-enclosure', { parts: 4, end: 100 })['Estimated upper bound'], 0.375)
  for (let end = 10; end <= 100; end++) {
    for (const parts of [1, 2, 4, 8, 12]) {
      const m = metrics('interval-enclosure', { end, parts })
      const peak = Math.min(0.5, end / 100)
      close(m['Exact maximum'], peak * (1 - peak))
      assert.ok(Number(m['Estimated upper bound']) >= Number(m['Exact maximum']))
      assert.ok(Number(metrics('interval-enclosure', { end, parts: 2 * parts })['Upper-bound excess']) <= Number(m['Upper-bound excess']))
    }
  }
})

test('every supported integer combination yields bounded, deterministic, finite numerical output', () => {
  assert.equal(new Set(numerical.map(e => e.id)).size, 13)
  for (const model of numerical) {
    const options: Record<string, number> = {}
    function visit(index: number) {
      if (index < model.controls.length) {
        const c = model.controls[index]
        assert.ok([c.min, c.max, c.initial].every(Number.isSafeInteger))
        assert.ok(c.min <= c.initial && c.initial <= c.max && c.min < c.max)
        for (let n = c.min; n <= c.max; n++) {
          options[c.key] = n
          visit(index + 1)
        }
        return
      }
      const output = model.run(options)
      assert.ok(output.steps.length > 0 && output.steps.length < 40, model.id)
      assert.ok(output.steps.every((s, i) => s.at === i + 1 && s.action && s.detail))
      assert.ok(output.metrics.every(m => m.label && (typeof m.value === 'number' ? Number.isFinite(m.value) : m.value.length > 0)), model.id)
      assert.deepEqual(model.run(options), output)
    }
    visit(0)
    for (const varied of model.controls) {
      const initial = Object.fromEntries(model.controls.map(c => [c.key, c.initial]))
      const changes = new Set<string>()
      for (let n = varied.min; n <= varied.max; n++) changes.add(JSON.stringify(model.run({ ...initial, [varied.key]: n })))
      assert.ok(changes.size > 1, model.id + '/' + varied.key)
    }
  }
})
