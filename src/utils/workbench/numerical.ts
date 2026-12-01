import { control, trace } from './model.ts'
import type { Experiment } from './types.ts'

// Preserve small residuals rather than rounding them down to a fixed decimal place.
const show = (x: number) => Number(x.toPrecision(9))

const bisection: Experiment = {
  id: 'bracketed-bisection', title: 'Bracketed root bisection',
  question: 'Trap the root of x³ − x − 2 between 1 and 2. How tightly can the midpoint be certified from a fixed number of sign tests?',
  controls: [control('budget', 'Maximum bisections', 1, 18, 8), control('digits', 'Target error exponent (10 to the minus n)', 1, 6, 3)],
  run({ budget, digits }) {
    const log = trace()
    let lo = 1
    let hi = 2
    let iterations = 0
    const tolerance = 10 ** -digits
    while (iterations < budget && (hi - lo) / 2 > tolerance) {
      const midpoint = (lo + hi) / 2
      const f = midpoint ** 3 - midpoint - 2
      if (f > 0) hi = midpoint
      else lo = midpoint
      iterations++
      log.record('Bisect bracket', `f(${show(midpoint)}) = ${show(f)}. Keep [${show(lo)}, ${show(hi)}].`)
    }
    const radius = (hi - lo) / 2
    return log.finish({ 'Root estimate': show((lo + hi) / 2), 'Certified error bound': show(radius), Bisections: iterations, 'Target met': radius <= tolerance ? 'Yes' : 'No' }, 'Continuity and the opposite endpoint signs enclose a root. The midpoint’s maximum error is half the surviving bracket width.')
  },
}

const simpson: Experiment = {
  id: 'adaptive-simpson', title: 'Adaptive Simpson integration',
  question: 'Estimate the integral of 1/(1+x) on [0, 1]. How do an error tolerance and a recursion limit partition the interval?',
  controls: [control('digits', 'Error tolerance exponent (10 to the minus n)', 2, 9, 5), control('depth', 'Maximum subdivision depth', 0, 4, 3)],
  run({ digits, depth }) {
    const log = trace()
    const samples = new Map<number, number>()
    function evaluate(x: number) {
      if (!samples.has(x)) samples.set(x, 1 / (1 + x))
      return samples.get(x)!
    }
    function panel(a: number, b: number) {
      return (b - a) * (evaluate(a) + 4 * evaluate((a + b) / 2) + evaluate(b)) / 6
    }
    let leaves = 0
    let capped = 0
    function integrate(a: number, b: number, coarse: number, tol: number, level: number): number {
      const mid = (a + b) / 2
      const left = panel(a, mid)
      const right = panel(mid, b)
      const correction = (left + right - coarse) / 15
      if (Math.abs(correction) <= tol || level === depth) {
        leaves++
        const exhausted = Math.abs(correction) > tol
        if (exhausted) capped++
        log.record(exhausted ? 'Stop at depth limit' : 'Accept panel', `[${a}, ${b}] has estimated correction ${show(correction)} against tolerance ${show(tol)}.`)
        return left + right + correction
      }
      log.record('Split panel', `Correction ${show(correction)} exceeds the local tolerance on [${a}, ${b}]. Divide that tolerance between children.`)
      return integrate(a, mid, left, tol / 2, level + 1) + integrate(mid, b, right, tol / 2, level + 1)
    }
    const area = integrate(0, 1, panel(0, 1), 10 ** -digits, 0)
    return log.finish({ Integral: show(area), 'Absolute error': show(Math.abs(area - Math.LN2)), 'Final panels': leaves, 'Over-tolerance leaves': capped, 'Function evaluations': samples.size }, 'Two half-panel estimates give a Richardson correction to Simpson’s rule. The exact area is ln(2), allowing the local error estimate to be checked against the final result.')
  },
}

const elimination: Experiment = {
  id: 'rounded-pivot-elimination', title: 'Finite-precision pivoting',
  question: 'Solve εx + y = 1 + ε and x + y = 2 with four significant digits per arithmetic operation. How much accuracy can a row swap recover?',
  controls: [control('exponent', 'Small coefficient exponent (ε = 10 to the minus n)', 2, 7, 5), control('pivot', 'Use partial pivoting (0 off, 1 on)', 0, 1, 1)],
  run({ exponent, pivot }) {
    const log = trace()
    const eps = 10 ** -exponent
    const rounded = (v: number) => Number(v.toPrecision(4))
    const rows = [[eps, 1, rounded(1 + eps)], [1, 1, 2]]
    if (pivot && Math.abs(rows[1][0]) > Math.abs(rows[0][0])) rows.reverse()
    const [a, b] = rows
    const mult = rounded(b[0] / a[0])
    log.record(pivot ? 'Select largest first-column pivot' : 'Keep original first pivot', `Use ${a[0]} as pivot. Rounded multiplier: ${mult}.`)
    const diagonal = rounded(b[1] - rounded(mult * a[1]))
    const rhs = rounded(b[2] - rounded(mult * a[2]))
    const y = rounded(rhs / diagonal)
    const x = rounded(rounded(a[2] - rounded(a[1] * y)) / a[0])
    log.record('Eliminate first variable', `Rounded second equation: ${diagonal}y = ${rhs}.`)
    log.record('Back substitute', `y = ${y}. Substitute into the pivot row for x = ${x}.`)
    return log.finish({ 'Computed x': x, 'Computed y': y, Multiplier: mult, 'Maximum solution error': show(Math.max(Math.abs(x - 1), Math.abs(y - 1))) }, 'The exact unrounded system has solution (1, 1). A small pivot can amplify rounding during elimination and back substitution.')
  },
}

const conjugate: Experiment = {
  id: 'conjugate-gradient-solve', title: 'Conjugate gradient iterations',
  question: 'Solve a three-variable positive-definite tridiagonal system from a zero vector. How fast do conjugate directions reduce the residual?',
  controls: [control('steps', 'Maximum iterations', 1, 3, 2), control('shift', 'Diagonal shift', 0, 8, 1)],
  run({ steps, shift }) {
    const log = trace()
    const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0)
    const apply = ([x, y, z]: number[]) => [(2 + shift) * x - y, -x + (3 + shift) * y - z, -y + (4 + shift) * z]
    let residual = [1, 0, 0]
    let direction = [...residual]
    let solution = [0, 0, 0]
    let squared = dot(residual, residual)
    let performed = 0
    while (performed < steps && squared > 1e-24) {
      const product = apply(direction)
      const alpha = squared / dot(direction, product)
      solution = solution.map((v, i) => v + alpha * direction[i])
      residual = residual.map((v, i) => v - alpha * product[i])
      const next = dot(residual, residual)
      const beta = next / squared
      direction = residual.map((v, i) => v + beta * direction[i])
      squared = next
      performed++
      log.record('Update along conjugate direction', `Step ${show(alpha)}, direction weight ${show(beta)}, residual norm ${show(Math.sqrt(next))}.`)
    }
    // Measure the actual residual against the original equation.
    const ax = apply(solution)
    const norm = Math.hypot(1 - ax[0], ax[1], ax[2])
    return log.finish({ Iterations: performed, 'Residual norm': norm < 1e-14 ? 0 : show(norm), 'Solution x₁': show(solution[0]), 'Solution x₂': show(solution[1]), 'Solution x₃': show(solution[2]) }, 'The right-hand side is (1, 0, 0). A has diagonal (2, 3, 4) plus the shift and adjacent off-diagonals −1. Exact arithmetic solves this system in at most three directions. Residual norms below 10⁻¹⁴ display as zero.')
  },
}

const eigen: Experiment = {
  id: 'dominant-eigenpair', title: 'Power iteration and spectral gap',
  question: 'Estimate the dominant eigenvalue of a symmetric matrix with diagonal (a, 2) and off-diagonals 1. Does the norm of the eigenpair residual shrink?',
  controls: [control('a', 'First diagonal entry', 2, 10, 4), control('steps', 'Power iterations', 1, 12, 4)],
  run({ a, steps }) {
    const log = trace()
    let x = 0
    let y = 1
    let estimate = 0
    let residual = 0
    for (let i = 0; i < steps; i++) {
      const u = a * x + y
      const v = x + 2 * y
      const norm = Math.hypot(u, v)
      x = u / norm
      y = v / norm
      const ax = a * x + y
      const ay = x + 2 * y
      estimate = x * ax + y * ay
      residual = Math.hypot(ax - estimate * x, ay - estimate * y)
      log.record('Normalize matrix-vector product', `Direction (${show(x)}, ${show(y)}). Rayleigh estimate ${show(estimate)}, residual ${show(residual)}.`)
    }
    const discriminant = Math.hypot(a - 2, 2)
    const exact = (a + 2 + discriminant) / 2
    return log.finish({ 'Eigenvalue estimate': show(estimate), 'Dominant eigenvalue': show(exact), 'Subdominant/dominant ratio': show((a + 2 - discriminant) / (2 * exact)), 'Eigenpair residual': show(residual) }, 'Starting at (0, 1) excites both eigenvectors. Each multiplication suppresses the subdominant component by the ratio of the two eigenvalues relative to the dominant component.')
  },
}

const interpolate: Experiment = {
  id: 'barycentric-runge', title: 'Barycentric interpolation near endpoints',
  question: 'Interpolate 1/(1+25x²) on [−1, 1]. How do uniform and Chebyshev–Lobatto nodes change the error near the endpoint?',
  controls: [control('degree', 'Polynomial degree', 2, 12, 8), control('cluster', 'Use endpoint-clustered nodes (0 off, 1 on)', 0, 1, 0), control('percent', 'Probe x as percentage of 1', 0, 100, 94)],
  run({ degree, cluster, percent }) {
    const log = trace()
    const x = percent / 100
    const nodes = Array.from({ length: degree + 1 }, (_, i) => cluster ? -Math.cos(i * Math.PI / degree) : -1 + 2 * i / degree)
    const fn = (u: number) => 1 / (1 + 25 * u * u)
    let numerator = 0
    let denominator = 0
    let exactNode: number | undefined
    for (const [i, node] of nodes.entries()) {
      if (Math.abs(x - node) < 1e-14) {
        exactNode = fn(node)
        log.record('Return nodal value', `Probe coincides with node ${i}. Read the stored value directly.`)
        break
      }
      let product = 1
      nodes.forEach((other, j) => { if (i !== j) product *= node - other })
      const contribution = 1 / (product * (x - node))
      numerator += contribution * fn(node)
      denominator += contribution
      log.record('Accumulate node ' + i, `x = ${show(node)}, barycentric contribution to the denominator ${show(contribution)}.`)
    }
    const estimate = exactNode ?? numerator / denominator
    const error = Math.abs(estimate - fn(x))
    return log.finish({ 'Interpolated value': show(estimate), 'Function value': show(fn(x)), 'Absolute error': error < 1e-14 ? 0 : show(error), Nodes: nodes.length }, 'Barycentric weights define the interpolating polynomial without solving a Vandermonde system. Endpoint clustering changes the polynomial itself and often reduces the Runge oscillation.')
  },
}

const euler: Experiment = {
  id: 'euler-stability-region', title: 'Euler stability for decay',
  question: 'Start y at 1 and solve y′ = −ky for six steps. Which step sizes cause forward Euler to grow even as the exact solution decays?',
  controls: [control('tenths', 'Step size in tenths of a second', 1, 10, 6), control('rate', 'Decay rate k (per second)', 1, 6, 4), control('backward', 'Backward Euler (0 off, 1 on)', 0, 1, 0)],
  run({ tenths, rate, backward }) {
    const log = trace()
    const h = tenths / 10
    const kh = rate * tenths / 10
    const factor = backward ? 1 / (1 + kh) : 1 - kh
    let y = 1
    for (let i = 1; i <= 6; i++) {
      y *= factor
      log.record('Advance by one step', `t = ${show(i * h)}s, multiply by ${show(factor)} to obtain y = ${show(y)}.`)
    }
    const behavior = Math.abs(factor) > 1 ? 'Growing' : Math.abs(factor) === 1 ? 'Undamped' : 'Damped'
    return log.finish({ 'Amplification factor': show(factor), 'Numerical y': show(y), 'Exact y': show(Math.exp(-6 * kh)), 'Amplitude behavior': behavior }, 'The magnitude of the one-step multiplier controls growth. A negative multiplier changes sign on each step. Backward Euler evaluates the decay law at the new state.')
  },
}

const verlet: Experiment = {
  id: 'verlet-energy-drift', title: 'Velocity Verlet energy tracking',
  question: 'Integrate the unit-frequency oscillator x″ = −x from rest at x=1. How well does its energy stay near 0.5 as the time step changes?',
  controls: [control('tenths', 'Time step in tenths of a second', 1, 22, 5), control('steps', 'Oscillator steps', 2, 24, 12)],
  run({ tenths, steps }) {
    const log = trace()
    const dt = tenths / 10
    let x = 1
    let v = 0
    let energy = 0.5
    let maxError = 0
    for (let i = 1; i <= steps; i++) {
      v -= 0.5 * dt * x
      x += dt * v
      v -= 0.5 * dt * x
      energy = (x * x + v * v) / 2
      maxError = Math.max(maxError, Math.abs(energy - 0.5))
      log.record('Half kick, drift, half kick', `At t=${show(dt * i)}s, x=${show(x)}, v=${show(v)}, energy=${show(energy)}.`)
    }
    return log.finish({ 'Final position': show(x), 'Final velocity': show(v), 'Final energy': show(energy), 'Peak energy error': show(maxError) }, 'For this oscillator a step below two seconds gives oscillatory dynamics with bounded energy error. Oversized steps can produce growing trajectories. The peak error considers each sampled time.')
  },
}

const difference: Experiment = {
  id: 'centered-difference-error', title: 'Finite differences and cancellation',
  question: 'Estimate the derivative of x³ − 2x + 3 at x=1. As h shrinks, when does floating-point subtraction overwhelm the truncation error?',
  controls: [control('exponent', 'Step exponent (h = 10 to the minus n)', 0, 17, 4), control('center', 'Centered stencil (0 forward, 1 centered)', 0, 1, 1)],
  run({ exponent, center }) {
    const log = trace()
    const h = 10 ** -exponent
    const f = (x: number) => x * x * x - 2 * x + 3
    const left = center ? 1 - h : 1
    const right = 1 + h
    const numerator = f(right) - f(left)
    const estimate = numerator / (center ? 2 * h : h)
    log.record('Sample polynomial', `Floating-point function values are ${f(left)} and ${f(right)}.`)
    log.record('Form difference quotient', `Numerator ${show(numerator)}, nominal stencil width ${show(center ? 2 * h : h)}, estimate ${show(estimate)}.`)
    return log.finish({ 'Derivative estimate': show(estimate), 'Absolute error': show(Math.abs(estimate - 1)), 'Exact-arithmetic truncation error': show(center ? h * h : 3 * h + h * h), 'Distinct sample locations': left === right ? 1 : 2 }, 'The derivative is exactly 1. Centering cancels the linear truncation term. Once the sampled values round together, shrinking the nominal step cannot recover the lost difference.')
  },
}

const leastSquares: Experiment = {
  id: 'householder-least-squares', title: 'Householder weighted least squares',
  question: 'Fit y = intercept + slope × x to four readings. How does the weight of the displaced final reading change the QR solution?',
  controls: [control('offset', 'Last reading displacement', -6, 6, 4), control('weight', 'Weight of final reading', 0, 6, 1)],
  run({ offset, weight }) {
    const log = trace()
    const observations = [1, 3, 5, 7 + offset]
    const rows = observations.map((y, x) => {
      const scale = x === 3 ? Math.sqrt(weight) : 1
      return [scale, scale * x, scale * y]
    })
    for (let k = 0; k < 2; k++) {
      const v = rows.slice(k).map(row => row[k])
      const columnNorm = Math.hypot(...v)
      v[0] += v[0] >= 0 ? columnNorm : -columnNorm
      const vnorm = Math.hypot(...v)
      const unit = v.map(n => n / vnorm)
      for (let col = k; col < 3; col++) {
        const projection = unit.reduce((total, n, i) => total + n * rows[k + i][col], 0)
        unit.forEach((n, i) => { rows[k + i][col] -= 2 * n * projection })
      }
      log.record('Reflect column ' + (k + 1), `Householder reflection places diagonal ${show(rows[k][k])} in R and transforms the observation vector with the same reflection.`)
    }
    const slope = rows[1][2] / rows[1][1]
    const intercept = (rows[0][2] - rows[0][1] * slope) / rows[0][0]
    const sse = observations.reduce((s, y, x) => s + (x === 3 ? weight : 1) * (y - intercept - slope * x) ** 2, 0)
    log.record('Back substitute triangular system', `Slope ${show(slope)}, intercept ${show(intercept)}. Weighted squared error ${show(sse)}.`)
    return log.finish({ Intercept: show(intercept), Slope: show(slope), 'Weighted squared error': sse < 1e-20 ? 0 : show(sse) }, 'Rows are scaled by square roots of their weights. Orthogonal reflections triangularize the weighted design without forming normal equations. A zero weight removes that observation’s influence.')
  },
}

function radicalInverse(index: number, base: number) {
  let result = 0
  let divisor = base
  while (index > 0) {
    result += (index % base) / divisor
    index = Math.floor(index / base)
    divisor *= base
  }
  return result
}

const halton: Experiment = {
  id: 'halton-area-estimate', title: 'Quasi-Monte Carlo disk area',
  question: 'Use Halton points in bases two and three to sample a unit square. How does their hit count approximate the area of a quarter circle?',
  controls: [control('count', 'Sample points', 8, 128, 64), control('skip', 'Initial sequence points skipped', 0, 24, 0)],
  run({ count, skip }) {
    const log = trace()
    let hits = 0
    for (let i = 1; i <= count; i++) {
      const x = radicalInverse(i + skip, 2)
      const y = radicalInverse(i + skip, 3)
      if (x * x + y * y <= 1) hits++
      if (i % 8 === 0 || i === count) {
        log.record('Sample quarter disk', `Point ${i + skip} is (${show(x)}, ${show(y)}). After ${i} probes, ${hits} are inside the disk.`)
      }
    }
    const pi = 4 * hits / count
    return log.finish({ 'Points inside': hits, 'Quarter-disk area': show(hits / count), 'π estimate': show(pi), 'Absolute π error': show(Math.abs(pi - Math.PI)) }, 'Radical inverses reverse integer digits across the radix point. These deterministic two-dimensional samples continually refine an area estimate. Error need not decrease at every sample count.')
  },
}

const golden: Experiment = {
  id: 'golden-section-minimum', title: 'Golden-section minimization',
  question: 'Bracket a minimum on [0, 3] with function comparisons. How many objective evaluations can be saved by keeping a previous interior probe?',
  controls: [control('steps', 'Interval reductions', 1, 18, 6), control('target', 'Minimum location in tenths', 3, 27, 13)],
  run({ steps, target }) {
    const log = trace()
    const center = target / 10
    const f = (x: number) => (x - center) ** 2 + 0.2 * (x - center) ** 4
    const r = (Math.sqrt(5) - 1) / 2
    let lo = 0
    let hi = 3
    let left = hi - r * (hi - lo)
    let right = lo + r * (hi - lo)
    let fl = f(left)
    let fr = f(right)
    let calls = 2
    for (let i = 0; i < steps; i++) {
      if (fl <= fr) {
        hi = right
        right = left
        fr = fl
        if (i + 1 < steps) { left = hi - r * (hi - lo); fl = f(left); calls++ }
      } else {
        lo = left
        left = right
        fl = fr
        if (i + 1 < steps) { right = lo + r * (hi - lo); fr = f(right); calls++ }
      }
      log.record('Reduce unimodal bracket', `The minimum remains inside [${show(lo)}, ${show(hi)}]. Total evaluations so far: ${calls}.`)
    }
    const estimate = (lo + hi) / 2
    return log.finish({ 'Minimum estimate': show(estimate), 'Absolute location error': show(Math.abs(estimate - center)), 'Bracket width': show(hi - lo), 'Function evaluations': calls }, 'The objective is (x−c)² + 0.2(x−c)⁴. Golden spacing reuses one interior value at each subsequent comparison, so one extra evaluation supports each additional reduction.')
  },
}

const enclosure: Experiment = {
  id: 'interval-enclosure', title: 'Interval range subdivision',
  question: 'Bound x(1−x) on a subinterval of [0, 1]. How far can subdivision tighten the interval product when x occurs in both factors?',
  controls: [control('parts', 'Equal subintervals', 1, 24, 4), control('end', 'Right endpoint (% of 1)', 10, 100, 100)],
  run({ parts, end }) {
    const log = trace()
    const right = end / 100
    let upper = 0
    for (let i = 0; i < parts; i++) {
      const a = i * right / parts
      const b = (i + 1) * right / parts
      const lower = a * (1 - b)
      const bound = b * (1 - a)
      upper = Math.max(upper, bound)
      log.record('Bound factor product', `On [${show(a)}, ${show(b)}], nonnegative interval products enclose the range within [${show(lower)}, ${show(bound)}].`)
    }
    const peak = Math.min(0.5, right)
    const actual = peak * (1 - peak)
    return log.finish({ 'Estimated upper bound': show(upper), 'Exact maximum': show(actual), 'Upper-bound excess': show(upper - actual), 'Global lower bound': 0 }, 'Multiplying the two factor intervals treats their extrema independently. Subdivision reduces that overestimate. Values displayed here use ordinary floating-point arithmetic without directed rounding.')
  },
}

export const numerical: Experiment[] = [
  bisection, simpson, elimination, conjugate, eigen, interpolate, euler, verlet, difference, leastSquares, halton, golden, enclosure,
]
