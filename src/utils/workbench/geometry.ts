import type { Experiment } from './types.ts'
import { control, trace } from './model.ts'

type Point = { x: number; y: number }
const point = (x: number, y: number): Point => ({ x, y })
const round = (value: number) => Number(value.toFixed(4))
const show = (p: Point) => '(' + round(p.x) + ', ' + round(p.y) + ')'
const distance2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2
const turn = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
const epsilon = 1e-9

function area(polygon: Point[]): number {
  return Math.abs(polygon.reduce((sum, p, i) => {
    const q = polygon[(i + 1) % polygon.length]
    return sum + p.x * q.y - p.y * q.x
  }, 0)) / 2
}

function onSegment(p: Point, a: Point, b: Point) {
  return turn(a, b, p) === 0 && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) &&
    p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)
}

function hull(points: Point[], onPop?: (removed: Point, next: Point) => void) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const distinct = sorted.filter((p, i) => !i || distance2(p, sorted[i - 1]) !== 0)
  if (distinct.length < 2) return distinct
  function chain(order: Point[]) {
    const stack: Point[] = []
    for (const p of order) {
      while (stack.length >= 2 && turn(stack[stack.length - 2], stack[stack.length - 1], p) <= 0) {
        const removed = stack.pop()!
        onPop?.(removed, p)
      }
      stack.push(p)
    }
    return stack.slice(0, -1)
  }
  return [...chain(distinct), ...chain([...distinct].reverse())]
}

// Sutherland–Hodgman clipping against nx*x + ny*y <= limit. Keep the boundary.
function clip(input: Point[], nx: number, ny: number, limit: number) {
  const output: Point[] = []
  const signed = (p: Point) => nx * p.x + ny * p.y - limit
  for (const [i, end] of input.entries()) {
    const start = input[(i + input.length - 1) % input.length]
    const from = signed(start)
    const to = signed(end)
    if ((from <= 0) !== (to <= 0)) {
      const t = from / (from - to)
      output.push(point(start.x + t * (end.x - start.x), start.y + t * (end.y - start.y)))
    }
    if (to <= 0) output.push(end)
  }
  const distinct = output.filter((p, i) => !i || distance2(p, output[i - 1]) > epsilon ** 2)
  if (distinct.length > 1 && distance2(distinct[0], distinct[distinct.length - 1]) < epsilon ** 2) distinct.pop()
  return distinct
}

function segmentDistance(p: Point, a: Point, b: Point) {
  const length2 = distance2(a, b)
  const t = length2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length2)) : 0
  return Math.sqrt(distance2(p, point(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y))))
}

const convexHull: Experiment = {
  id: 'monotone-chain-hull', title: 'Monotone-chain convex hull',
  question: 'Which survey points form the corners of the smallest convex enclosure as the upper point moves?',
  controls: [control('height', 'Height of middle row', 0, 6, 2), control('apex', 'Upper point x-coordinate', -1, 7, 3)],
  run({ height, apex }) {
    const log = trace()
    const samples = [point(0, 0), point(2, 0), point(4, 0), point(6, 0), point(1, height), point(4, height), point(2, height), point(apex, 2 * height)]
    log.record('Order the samples', 'Sort eight points lexicographically and discard duplicate coordinates before building the two chains.')
    const boundary = hull(samples, (removed, next) => log.record('Pop a non-left turn', 'Remove ' + show(removed) + ' while extending the chain to ' + show(next) + '.'))
    log.record('Join lower and upper chains', boundary.map(show).join(' → '))
    return log.finish({ Corners: boundary.length, 'Enclosed area': area(boundary), Boundary: boundary.map(show).join(' → ') },
      'Each chain keeps strict left turns. Collinear boundary points between extreme endpoints drop out. A fully collinear input returns the two extreme endpoints and zero area.')
  },
}

const location: Experiment = {
  id: 'winding-point-location', title: 'Winding-number point location',
  question: 'Is a query point inside an L-shaped courtyard, on its boundary, or in its concave notch?',
  controls: [control('x', 'Query x-coordinate', -1, 7, 4), control('y', 'Query y-coordinate', -1, 7, 3)],
  run({ x, y }) {
    const log = trace()
    const polygon = [point(0, 0), point(6, 0), point(6, 2), point(2, 2), point(2, 6), point(0, 6)]
    const query = point(x, y)
    let winding = 0
    let boundary = false
    for (const [i, a] of polygon.entries()) {
      const b = polygon[(i + 1) % polygon.length]
      if (onSegment(query, a, b)) {
        boundary = true
        log.record('Point lies on an edge', show(a) + ' → ' + show(b) + ' contains ' + show(query) + '.')
        break
      }
      const side = turn(a, b, query)
      const up = a.y <= y && b.y > y && side > 0
      const down = a.y > y && b.y <= y && side < 0
      winding += Number(up) - Number(down)
      log.record(up ? 'Count upward crossing' : down ? 'Count downward crossing' : 'Skip edge', show(a) + ' → ' + show(b) + '. Winding count is ' + winding + '.')
    }
    return log.finish({ Location: boundary ? 'Boundary' : winding ? 'Inside' : 'Outside', 'Winding number': boundary ? 'On boundary' : winding },
      'An explicit boundary check handles vertices and horizontal edges. Half-open vertical intervals count a vertex crossing once.')
  },
}

const intersections: Experiment = {
  id: 'closed-segment-contact', title: 'Closed line-segment intersection',
  question: 'Do two surveyed segments cross, share a single endpoint, overlap along a line, or stay disjoint?',
  controls: [control('start', 'Second segment start x', -3, 5, 2), control('rise', 'Second segment half-height', 0, 4, 2)],
  run({ start, rise }) {
    const log = trace()
    const a = point(0, 0), b = point(4, 0)
    const c = point(start, -rise), d = point(start + 2, rise)
    const orientations = [turn(a, b, c), turn(a, b, d), turn(c, d, a), turn(c, d, b)]
    log.record('Compute four orientations', show(a) + '–' + show(b) + ' and ' + show(c) + '–' + show(d) + ' yield signed double areas ' + orientations.join(', ') + '.')
    let kind = 'Disjoint'
    let contact = 'None'
    if (orientations[0] * orientations[1] < 0 && orientations[2] * orientations[3] < 0) {
      kind = 'Proper crossing'
      const fraction = orientations[0] / (orientations[0] - orientations[1])
      contact = show(point(c.x + fraction * (d.x - c.x), c.y + fraction * (d.y - c.y)))
    } else {
      const shared = [a, b, c, d].filter(p => onSegment(p, a, b) && onSegment(p, c, d))
      const unique = [...new Set(shared.sort((p, q) => p.x - q.x || p.y - q.y).map(show))]
      if (unique.length) {
        kind = unique.length === 1 ? 'Touch' : 'Collinear overlap'
        contact = unique.join(' → ')
      }
    }
    log.record(kind, 'The common set is ' + contact + '.')
    return log.finish({ Relation: kind, 'Common set': contact },
      'Strict sign changes on both segments establish an interior crossing. For a zero orientation, closed segment bounds decide whether a shared endpoint or overlapping interval exists.')
  },
}

const clipping: Experiment = {
  id: 'polygon-halfplane-clipping', title: 'Polygon half-plane clipping',
  question: 'What outline and area remain after two crop boundaries clip a diamond-shaped image region?',
  controls: [control('right', 'Right crop boundary x', -1, 7, 4), control('top', 'Top crop boundary y', -1, 7, 4)],
  run({ right, top }) {
    const log = trace()
    let shape = [point(0, 3), point(3, 0), point(6, 3), point(3, 6)]
    log.record('Start with a diamond', 'Original vertices are ' + shape.map(show).join(', ') + '. Area is 18 square units.')
    for (const [nx, ny, limit] of [[1, 0, right], [0, 1, top]]) {
      shape = clip(shape, nx, ny, limit)
      log.record('Clip at ' + (nx ? 'x' : 'y') + ' ≤ ' + limit, 'Remaining vertices: ' + (shape.map(show).join(', ') || 'none') + '.')
    }
    return log.finish({ 'Output vertices': shape.length, 'Visible area': round(area(shape)), Region: shape.map(show).join(' → ') || 'Empty' },
      'Sutherland–Hodgman walks each edge and inserts a crossing where its endpoints are on opposite sides of a crop boundary. Tangent contact can leave a single point of zero area.')
  },
}

const triangulate: Experiment = {
  id: 'ear-clipping-triangulation', title: 'Ear clipping a concave polygon',
  question: 'How can a simple, concave floor plan be tiled with triangles without adding interior vertices?',
  controls: [control('depth', 'Depth of inward notch', 1, 4, 3), control('clockwise', 'Input order (0 anticlockwise, 1 clockwise)', 0, 1, 0)],
  run({ depth, clockwise }) {
    const log = trace()
    const corners = [point(0, 0), point(6, 0), point(6, 5), point(3, 5 - depth), point(0, 5)]
    const cycle = clockwise ? [...corners].reverse() : [...corners]
    const signed = cycle.reduce((sum, a, i) => {
      const b = cycle[(i + 1) % cycle.length]
      return sum + a.x * b.y - a.y * b.x
    }, 0)
    if (signed < 0) cycle.reverse()
    log.record('Normalize winding', 'Signed double area is ' + signed + '. The ear scan uses anticlockwise order.')
    const triangles: Point[][] = []
    while (cycle.length > 3) {
      const ear = cycle.findIndex((b, i) => {
        const a = cycle[(i + cycle.length - 1) % cycle.length], c = cycle[(i + 1) % cycle.length]
        if (turn(a, b, c) <= 0) return false
        return !cycle.some(p => p !== a && p !== b && p !== c && turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0)
      })
      if (ear < 0) throw new Error('No ear in the simple floor polygon')
      const triangle = [cycle[(ear + cycle.length - 1) % cycle.length], cycle[ear], cycle[(ear + 1) % cycle.length]]
      triangles.push(triangle)
      log.record('Clip ear at ' + show(cycle[ear]), 'Triangle ' + triangle.map(show).join(', ') + ' has area ' + area(triangle) + ' and contains no other vertex.')
      cycle.splice(ear, 1)
    }
    triangles.push(cycle)
    log.record('Emit final triangle', cycle.map(show).join(', '))
    return log.finish({ Triangles: triangles.length, 'Tiled area': triangles.reduce((total, tri) => total + area(tri), 0), 'Floor area': area(corners) },
      'A convex corner forms an ear only when its triangle excludes every other remaining vertex. Removing one ear at a time triangulates this simple polygon with no holes.')
  },
}

const voronoi: Experiment = {
  id: 'bounded-voronoi-cell', title: 'Bounded Voronoi cell',
  question: 'Which part of an eight-by-eight service map is at least as close to site A as to either competitor?',
  controls: [control('bx', 'Site B x-coordinate (y=4)', 2, 8, 6), control('cy', 'Site C y-coordinate (x=4)', 1, 8, 8)],
  run({ bx, cy }) {
    const log = trace()
    const a = point(2, 4)
    let cell = [point(0, 0), point(8, 0), point(8, 8), point(0, 8)]
    for (const other of [point(bx, 4), point(4, cy)]) {
      if (distance2(a, other) === 0) {
        log.record('Coincident sites', 'The competitor coincides with A. Their distances tie everywhere, so no boundary is added.')
        continue
      }
      const nx = 2 * (other.x - a.x), ny = 2 * (other.y - a.y)
      const limit = other.x ** 2 + other.y ** 2 - a.x ** 2 - a.y ** 2
      cell = clip(cell, nx, ny, limit)
      log.record('Bisect A and ' + show(other), 'Keep ' + nx + 'x + ' + ny + 'y ≤ ' + limit + '. Cell area becomes ' + round(area(cell)) + '.')
    }
    return log.finish({ 'Cell area': round(area(cell)), Vertices: cell.length, Boundary: cell.map(show).join(' → ') },
      'Subtracting squared Euclidean distances gives a linear half-plane for each rival. Intersect these half-planes with the map bounds. Ties belong to the closed cell.')
  },
}

const closest: Experiment = {
  id: 'divide-conquer-closest-pair', title: 'Divide-and-conquer closest pair',
  question: 'Can a pair spanning the partition be closer than every pair inside either half of a sample map?',
  controls: [control('x', 'Probe x-coordinate', 0, 10, 5), control('y', 'Probe y-coordinate', 0, 8, 1)],
  run({ x, y }) {
    const log = trace()
    const points = [point(0, 0), point(1, 7), point(3, 3), point(4, 8), point(6, 0), point(8, 4), point(10, 8), point(x, y)]
    const byX = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
    let comparisons = 0
    type Pair = { a: Point; b: Point; squared: number }
    function compare(a: Point, b: Point): Pair {
      comparisons++
      return { a, b, squared: distance2(a, b) }
    }
    function solve(order: Point[]): Pair {
      if (order.length <= 3) {
        let best = compare(order[0], order[1])
        for (let i = 2; i < order.length; i++) for (let j = 0; j < i; j++) {
          const pair = compare(order[i], order[j])
          if (pair.squared < best.squared) best = pair
        }
        log.record('Solve small subset', order.map(show).join(', ') + ' has minimum squared distance ' + best.squared + '.')
        return best
      }
      const middle = Math.floor(order.length / 2)
      const left = order.slice(0, middle), right = order.slice(middle)
      const first = solve(left), second = solve(right)
      let best = first.squared <= second.squared ? first : second
      const split = right[0].x
      const strip = order.filter(p => (p.x - split) ** 2 < best.squared).sort((a, b) => a.y - b.y)
      const leftSet = new Set(left)
      for (let i = 0; i < strip.length; i++) {
        for (let j = i + 1; j < strip.length && (strip[j].y - strip[i].y) ** 2 < best.squared; j++) {
          if (leftSet.has(strip[i]) === leftSet.has(strip[j])) continue
          const pair = compare(strip[i], strip[j])
          if (pair.squared < best.squared) best = pair
        }
      }
      log.record('Merge across x = ' + split, strip.length + ' points entered the strip. Nearest squared distance is now ' + best.squared + '.')
      return best
    }
    const best = solve(byX)
    return log.finish({ Pair: show(best.a) + ' and ' + show(best.b), 'Squared distance': best.squared, 'Distance evaluations': comparisons },
      'The smaller within-half distance bounds the strip. Sorting its points by y rules out pairs whose vertical separation already reaches the best distance. Duplicate coordinates yield distance zero.')
  },
}

const diameter: Experiment = {
  id: 'rotating-calipers-diameter', title: 'Rotating-calipers diameter',
  question: 'Which antipodal vertices are farthest apart as a convex trapezoid changes shape?',
  controls: [control('top', 'Top edge length', 2, 9, 4), control('height', 'Trapezoid height', 1, 8, 4)],
  run({ top, height }) {
    const log = trace()
    const vertices = [point(0, 0), point(6, 0), point(top, height), point(0, height)]
    const n = vertices.length
    let opposite = 1
    let farthest = 0
    let endpoints = ''
    function consider(a: Point, b: Point) {
      const d2 = distance2(a, b)
      if (d2 > farthest) { farthest = d2; endpoints = show(a) + ' and ' + show(b) }
    }
    vertices.forEach((a, i) => {
      const b = vertices[(i + 1) % n]
      const heightScore = (j: number) => turn(a, b, vertices[j % n])
      while (heightScore(opposite + 1) > heightScore(opposite)) opposite = (opposite + 1) % n
      const partners = [opposite]
      if (heightScore(opposite + 1) === heightScore(opposite)) partners.push((opposite + 1) % n)
      for (const j of partners) { consider(a, vertices[j]); consider(b, vertices[j]) }
      log.record('Rotate to edge ' + show(a) + ' → ' + show(b), 'Opposite support touches ' + partners.map(j => show(vertices[j])).join(' and ') + '. Greatest squared distance is ' + farthest + '.')
    })
    return log.finish({ 'Farthest pair': endpoints, 'Squared diameter': farthest, Diameter: round(Math.sqrt(farthest)) },
      'A support line parallel to each edge identifies its antipodal vertices. A parallel opposite edge can give two equally high candidates, so both are considered.')
  },
}

const delaunay: Experiment = {
  id: 'delaunay-diagonal-flip', title: 'Delaunay diagonal legalization',
  question: 'Does the current diagonal of a convex quadrilateral satisfy the empty-circumcircle condition?',
  controls: [control('cx', 'Corner C x-coordinate (y=4)', 4, 8, 6), control('dy', 'Corner D y-coordinate (x=0)', 1, 8, 3)],
  run({ cx, dy }) {
    const log = trace()
    const a = point(0, 0), b = point(6, 0), c = point(cx, 4), d = point(0, dy)
    const translate = (p: Point) => point(p.x - d.x, p.y - d.y)
    const [u, v, w] = [a, b, c].map(translate)
    const zero = point(0, 0)
    const determinant = distance2(u, zero) * turn(zero, v, w) -
      distance2(v, zero) * turn(zero, u, w) + distance2(w, zero) * turn(zero, u, v)
    log.record('Check triangle orientation', 'A(0,0), B(6,0) and C' + show(c) + ' have signed double area ' + turn(a, b, c) + '.')
    log.record('Test corner D' + show(d), 'Translate D to the origin. The oriented in-circle determinant is ' + determinant + '.')
    const relation = determinant > 0 ? 'Inside' : determinant < 0 ? 'Outside' : 'On circle'
    log.record(determinant > 0 ? 'Flip AC to BD' : 'Keep AC', 'D is classified as ' + relation.toLowerCase() + '.')
    return log.finish({ 'D relative to circle ABC': relation, 'Chosen diagonal': determinant > 0 ? 'BD' : 'AC', 'In-circle determinant': determinant },
      'For anticlockwise ABC, a positive determinant puts D inside its circumcircle and requires flipping AC. Cocircular points admit either diagonal and the model retains AC on a tie.')
  },
}

const bezier: Experiment = {
  id: 'adaptive-bezier-flattening', title: 'Adaptive Bézier flattening',
  question: 'How many straight segments approximate a quadratic curve when each segment must satisfy a geometric error bound?',
  controls: [control('height', 'Control point height', 0, 8, 6), control('tolerance', 'Allowed error (quarter units)', 1, 8, 3)],
  run({ height, tolerance }) {
    const log = trace()
    const budget = tolerance / 4
    let segments = 0, length = 0, worst = 0
    const midpoint = (a: Point, b: Point) => point((a.x + b.x) / 2, (a.y + b.y) / 2)
    function flatten(a: Point, b: Point, c: Point) {
      const bound = segmentDistance(b, a, c)
      if (bound <= budget) {
        segments++
        length += Math.sqrt(distance2(a, c))
        worst = Math.max(worst, bound)
        log.record('Accept chord', show(a) + ' → ' + show(c) + ' has control-point bound ' + round(bound) + '.')
        return
      }
      const ab = midpoint(a, b), bc = midpoint(b, c), middle = midpoint(ab, bc)
      log.record('Subdivide at t = 1/2', 'The control point lies ' + round(bound) + ' from the chord. de Casteljau gives split point ' + show(middle) + '.')
      flatten(a, ab, middle)
      flatten(middle, bc, c)
    }
    flatten(point(0, 0), point(4, height), point(8, 0))
    return log.finish({ Segments: segments, 'Polyline length': round(length), 'Largest accepted error bound': round(worst) },
      'Every Bézier segment lies in the convex hull of its three control points. Distance from the middle control point to the chord bounds the curve’s distance to that chord.')
  },
}

const simplify: Experiment = {
  id: 'douglas-peucker-simplification', title: 'Douglas–Peucker path simplification',
  question: 'Which recorded path samples must remain to keep every discarded point within tolerance of its replacement segment?',
  controls: [control('bump', 'Height of first bend', 0, 5, 3), control('tolerance', 'Maximum allowed deviation', 0, 5, 1)],
  run({ bump, tolerance }) {
    const log = trace()
    const path = [point(0, 0), point(1, 0), point(2, bump), point(3, 0), point(4, 0), point(5, -1), point(6, 0)]
    const kept = new Set([0, path.length - 1])
    let worst = 0
    function reduce(first: number, last: number) {
      let split = first, farthest = 0
      for (let i = first + 1; i < last; i++) {
        const d = segmentDistance(path[i], path[first], path[last])
        if (d > farthest) { farthest = d; split = i }
      }
      if (farthest > tolerance) {
        kept.add(split)
        log.record('Retain sample ' + split, 'The replacement chord for samples ' + first + '–' + last + ' misses it by ' + round(farthest) + '.')
        reduce(first, split)
        reduce(split, last)
      } else {
        worst = Math.max(worst, farthest)
        log.record('Accept segment ' + first + '–' + last, 'Greatest discarded-point distance is ' + round(farthest) + '.')
      }
    }
    reduce(0, path.length - 1)
    return log.finish({ 'Retained samples': kept.size, 'Sample indices': [...kept].sort((a, b) => a - b).join(', '), 'Maximum deviation': round(worst) },
      'A segment exceeding tolerance splits at its farthest original sample. Endpoints always survive. Distance is measured to the finite replacement segment and equality passes.')
  },
}

const minkowski: Experiment = {
  id: 'convex-minkowski-sum', title: 'Convex Minkowski sum',
  question: 'What footprint does a diamond-shaped brush cover as its center ranges over a rectangle?',
  controls: [control('width', 'Rectangle width', 1, 8, 4), control('radius', 'Diamond brush radius', 0, 4, 2)],
  run({ width, radius }) {
    const log = trace()
    const rect = [point(0, 0), point(width, 0), point(width, 2), point(0, 2)]
    const brush = [point(0, -radius), point(radius, 0), point(0, radius), point(-radius, 0)]
    const sums: Point[] = []
    for (const base of rect) {
      const shifted = brush.map(p => point(base.x + p.x, base.y + p.y))
      sums.push(...shifted)
      log.record('Translate brush to ' + show(base), 'Candidate sums: ' + shifted.map(show).join(', ') + '.')
    }
    const outline = hull(sums)
    log.record('Wrap the vertex sums', 'The convex boundary contains ' + outline.length + ' extreme vertices.')
    return log.finish({ 'Footprint area': area(outline), Corners: outline.length, Outline: outline.map(show).join(' → ') },
      'For two convex polygons the hull of every vertex pair’s vector sum equals their Minkowski sum. A zero-radius brush leaves the original rectangle.')
  },
}

const disk: Experiment = {
  id: 'minimum-enclosing-disk', title: 'Minimum enclosing disk',
  question: 'Can a two-point diameter enclose the set, or does the smallest enclosing disk require three boundary points?',
  controls: [control('halfwidth', 'Base half-width', 1, 6, 3), control('height', 'Upper point height', 0, 9, 5)],
  run({ halfwidth, height }) {
    const log = trace()
    const points = [point(-halfwidth, 0), point(halfwidth, 0), point(0, height), point(0, 0)]
    let radius = Infinity, support = 0
    let center = point(0, 0)
    function consider(candidate: Point, edge: Point, count: number) {
      const r2 = distance2(edge, candidate)
      if (r2 >= radius - epsilon || points.some(p => distance2(p, candidate) > r2 + epsilon)) return
      radius = r2
      support = count
      center = candidate
      log.record('Accept enclosing candidate', count + ' supporting points define center ' + show(candidate) + ', squared radius ' + round(r2) + '.')
    }
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
      const a = points[i], b = points[j]
      consider(point((a.x + b.x) / 2, (a.y + b.y) / 2), a, 2)
    }
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) for (let k = j + 1; k < points.length; k++) {
      const a = points[i], b = points[j], c = points[k]
      const d = 2 * turn(a, b, c)
      if (!d) { log.record('Skip collinear triple', [a, b, c].map(show).join(', ') + ' have no unique circumcenter.'); continue }
      const squared = (p: Point) => p.x ** 2 + p.y ** 2
      const x = (squared(a) * (b.y - c.y) + squared(b) * (c.y - a.y) + squared(c) * (a.y - b.y)) / d
      const y = (squared(a) * (c.x - b.x) + squared(b) * (a.x - c.x) + squared(c) * (b.x - a.x)) / d
      consider(point(x, y), a, 3)
    }
    return log.finish({ 'Disk radius': round(Math.sqrt(radius)), Center: show(center), 'Supporting points used': support },
      'A smallest enclosing disk for a nontrivial point set has a diameter pair or three supporting points. This small example enumerates both kinds and prefers the pair when candidates tie.')
  },
}

export const geometry: Experiment[] = [
  convexHull, location, intersections, clipping, triangulate, voronoi, closest, diameter,
  delaunay, bezier, simplify, minkowski, disk,
]
