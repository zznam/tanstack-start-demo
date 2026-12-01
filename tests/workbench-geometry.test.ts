import assert from 'node:assert/strict'
import test from 'node:test'
import { geometry } from '../src/utils/workbench/geometry.ts'

function simulate(id: string, values: Record<string, number>) {
  const model = geometry.find(item => item.id === id)
  assert.ok(model, id)
  const run = model.run(values)
  assert.ok(run.steps.length > 0 && run.steps.length < 100, id)
  assert.ok(run.steps.every((s, i) => s.at === i + 1 && s.action && s.detail), id)
  return Object.fromEntries(run.metrics.map(m => [m.label, m.value]))
}

const rounded = (n: number) => Number(n.toFixed(4))
const coords = (output: number | string) => [...String(output).matchAll(/\(([-.\d]+), ([-.\d]+)\)/g)].map(match => [Number(match[1]), Number(match[2])])

test('monotone hull contains every sample, uses sample corners and drops duplicate or collinear vertices', () => {
  const side = (a: number[], b: number[], p: number[]) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
  for (let height = 0; height <= 6; height++) for (let apex = -1; apex <= 7; apex++) {
    const m = simulate('monotone-chain-hull', { height, apex })
    const corners = coords(m.Boundary)
    const samples = [[0, 0], [2, 0], [4, 0], [6, 0], [1, height], [4, height], [2, height], [apex, 2 * height]]
    assert.equal(corners.length, m.Corners)
    assert.equal(new Set(corners.map(p => p.join(','))).size, corners.length)
    if (!height) {
      assert.deepEqual(corners, [[Math.min(0, apex), 0], [Math.max(6, apex), 0]])
      assert.equal(m['Enclosed area'], 0)
    } else {
      for (const [i, a] of corners.entries()) {
        const b = corners[(i + 1) % corners.length]
        assert.ok(samples.some(p => p[0] === a[0] && p[1] === a[1]))
        assert.ok(samples.every(p => side(a, b, p) >= 0))
        assert.ok(side(a, b, corners[(i + 2) % corners.length]) > 0)
      }
    }
  }
})

test('winding-number classification agrees with closed membership of the L-shaped courtyard', () => {
  for (let x = -1; x <= 7; x++) for (let y = -1; y <= 7; y++) {
    const m = simulate('winding-point-location', { x, y })
    const closed = x >= 0 && y >= 0 && x <= 6 && y <= 6 && (x <= 2 || y <= 2)
    const inside = x > 0 && y > 0 && x < 6 && y < 6 && (x < 2 || y < 2)
    assert.equal(m.Location, inside ? 'Inside' : closed ? 'Boundary' : 'Outside')
    assert.equal(m['Winding number'], inside ? 1 : closed ? 'On boundary' : 0)
  }
})

test('closed segments distinguish interval overlap, endpoints, and strict crossings on opposite sides', () => {
  for (let start = -3; start <= 5; start++) for (let rise = 0; rise <= 4; rise++) {
    const m = simulate('closed-segment-contact', { start, rise })
    const low = Math.max(0, start), high = Math.min(4, start + 2)
    const x = start + 1
    const expected = rise === 0
      ? low > high ? 'Disjoint' : low === high ? 'Touch' : 'Collinear overlap'
      : x < 0 || x > 4 ? 'Disjoint' : x === 0 || x === 4 ? 'Touch' : 'Proper crossing'
    assert.equal(m.Relation, expected)
    if (expected === 'Collinear overlap') assert.deepEqual(coords(m['Common set']), [[low, 0], [high, 0]])
    if (expected === 'Proper crossing') assert.deepEqual(coords(m['Common set']), [[x, 0]])
  }
})

test('polygon cropping returns the area of clipped diamond slices, including tangent and empty intersections', () => {
  // Every boundary changes slope only at integer coordinates for this diamond and integer crop limits.
  const span = (x: number, top: number) => Math.max(0, Math.min(6 - Math.abs(3 - x), top) - Math.abs(3 - x))
  for (let right = -1; right <= 7; right++) for (let top = -1; top <= 7; top++) {
    const m = simulate('polygon-halfplane-clipping', { right, top })
    let expected = 0
    for (let x = 0; x < Math.min(right, 6); x++) expected += (span(x, top) + span(x + 1, top)) / 2
    assert.equal(m['Visible area'], expected)
    if (right === 0 && top >= 3) assert.equal(m['Output vertices'], 1)
    if (right < 0 || top < 0) assert.equal(m['Output vertices'], 0)
  }
})

test('ear clipping tiles a notched pentagon with three triangles under either input orientation', () => {
  for (let depth = 1; depth <= 4; depth++) for (const clockwise of [0, 1]) {
    const m = simulate('ear-clipping-triangulation', { depth, clockwise })
    // Remove the triangular notch of base 6 and depth d from a 6 by 5 rectangle.
    assert.deepEqual(m, { Triangles: 3, 'Tiled area': 30 - 3 * depth, 'Floor area': 30 - 3 * depth })
  }
})

test('closed Voronoi cell area matches independent vertical integration, including coincident and collinear sites', () => {
  for (let bx = 2; bx <= 8; bx++) for (let cy = 1; cy <= 8; cy++) {
    const m = simulate('bounded-voronoi-cell', { bx, cy })
    const right = bx === 2 ? 8 : (2 + bx) / 2
    const yCoefficient = 2 * (cy - 4)
    const limit = cy * cy - 4
    let expected: number
    if (!yCoefficient) {
      expected = 8 * Math.min(right, limit / 4)
    } else {
      const breaks = [0, right, limit / 4, (limit - 8 * yCoefficient) / 4].filter(x => x >= 0 && x <= right).sort((a, b) => a - b)
      const height = (x: number) => {
        const y = Math.max(0, Math.min(8, (limit - 4 * x) / yCoefficient))
        return yCoefficient > 0 ? y : 8 - y
      }
      expected = breaks.slice(1).reduce((sum, stop, i) => sum + (stop - breaks[i]) * (height(stop) + height(breaks[i])) / 2, 0)
    }
    assert.equal(m['Cell area'], rounded(expected))
  }
})

test('divide-and-conquer closest pair matches all 28 pair distances for every probe position', () => {
  for (let x = 0; x <= 10; x++) for (let y = 0; y <= 8; y++) {
    const points = [[0, 0], [1, 7], [3, 3], [4, 8], [6, 0], [8, 4], [10, 8], [x, y]]
    const distances = points.flatMap((a, i) => points.slice(i + 1).map(b => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2))
    const m = simulate('divide-conquer-closest-pair', { x, y })
    assert.equal(m['Squared distance'], Math.min(...distances))
    assert.ok(Number(m['Distance evaluations']) <= distances.length)
  }
})

test('rotating calipers includes both opposite vertices of parallel supports', () => {
  for (let top = 2; top <= 9; top++) for (let height = 1; height <= 8; height++) {
    const m = simulate('rotating-calipers-diameter', { top, height })
    const squared = Math.max(top, 6) ** 2 + height ** 2
    assert.equal(m['Squared diameter'], squared)
    const [a, b] = coords(m['Farthest pair'])
    assert.equal((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2, squared)
  }
})

test('Delaunay flip agrees with the distance to the circumcenter and preserves the first diagonal on a tie', () => {
  for (let cx = 4; cx <= 8; cx++) for (let dy = 1; dy <= 8; dy++) {
    const centerY = (cx * cx - 6 * cx + 16) / 8
    const radiusSquared = 9 + centerY ** 2
    const dSquared = 9 + (dy - centerY) ** 2
    const m = simulate('delaunay-diagonal-flip', { cx, dy })
    assert.equal(m['D relative to circle ABC'], dSquared < radiusSquared ? 'Inside' : dSquared > radiusSquared ? 'Outside' : 'On circle')
    assert.equal(m['Chosen diagonal'], dSquared < radiusSquared ? 'BD' : 'AC')
  }
})

test('adaptive Bézier subdivisions honor the bound and converge monotonically as tolerance tightens', () => {
  for (let height = 0; height <= 8; height++) {
    let previousCount = 0, previousLength = 0
    for (let tolerance = 8; tolerance >= 1; tolerance--) {
      const m = simulate('adaptive-bezier-flattening', { height, tolerance })
      assert.ok(Number(m['Largest accepted error bound']) <= tolerance / 4)
      assert.ok(Number(m.Segments) >= previousCount)
      assert.ok(Number(m['Polyline length']) >= previousLength)
      previousCount = Number(m.Segments)
      previousLength = Number(m['Polyline length'])
      if (!height) assert.equal(m.Segments, 1)
    }
  }
  const two = simulate('adaptive-bezier-flattening', { height: 4, tolerance: 8 })
  assert.equal(two.Segments, 2)
  assert.equal(two['Polyline length'], rounded(2 * Math.sqrt(20)))
})

test('Douglas–Peucker retains endpoints and every discarded sample stays within its chord tolerance', () => {
  for (let bump = 0; bump <= 5; bump++) for (let tolerance = 0; tolerance <= 5; tolerance++) {
    const m = simulate('douglas-peucker-simplification', { bump, tolerance })
    const kept = String(m['Sample indices']).split(', ').map(Number)
    assert.equal(kept[0], 0)
    assert.equal(kept.at(-1), 6)
    const ys = [0, 0, bump, 0, 0, -1, 0]
    let max = 0
    for (let i = 1; i < kept.length; i++) {
      const a = kept[i - 1], b = kept[i], dx = b - a, dy = ys[b] - ys[a]
      for (let j = a + 1; j < b; j++) {
        const projection = ((j - a) * dx + (ys[j] - ys[a]) * dy) / (dx * dx + dy * dy)
        const u = Math.min(1, Math.max(0, projection))
        max = Math.max(max, Math.hypot(j - a - u * dx, ys[j] - ys[a] - u * dy))
      }
    }
    assert.equal(m['Maximum deviation'], rounded(max))
    assert.ok(max <= tolerance)
    if (tolerance >= Math.max(bump, 1)) assert.deepEqual(kept, [0, 6])
  }
})

test('Minkowski footprint is the rectangle plus four edge strips and four triangular corner caps', () => {
  for (let width = 1; width <= 8; width++) for (let radius = 0; radius <= 4; radius++) {
    const m = simulate('convex-minkowski-sum', { width, radius })
    assert.equal(m['Footprint area'], 2 * width + (2 * width + 4) * radius + 2 * radius * radius)
    assert.equal(m.Corners, radius ? 8 : 4)
  }
})

test('enclosing disk changes from a diameter pair to a three-point circle for an acute apex', () => {
  for (let halfwidth = 1; halfwidth <= 6; halfwidth++) for (let height = 0; height <= 9; height++) {
    const m = simulate('minimum-enclosing-disk', { halfwidth, height })
    const tall = height > halfwidth
    const centerY = tall ? (height ** 2 - halfwidth ** 2) / (2 * height) : 0
    assert.equal(m['Supporting points used'], tall ? 3 : 2)
    assert.equal(m['Disk radius'], rounded(Math.hypot(halfwidth, centerY)))
    assert.deepEqual(coords(m.Center), [[0, rounded(centerY)]])
  }
})
