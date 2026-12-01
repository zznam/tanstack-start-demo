import assert from 'node:assert/strict'
import test from 'node:test'
import { graphs } from '../src/utils/workbench/graphs.ts'

function measure(id: string, settings: Record<string, number> = {}) {
  const experiment = graphs.find((item) => item.id === id)!
  const defaults = Object.fromEntries(experiment.controls.map((c) => [c.key, c.initial]))
  return Object.fromEntries(experiment.run({ ...defaults, ...settings }).metrics.map((m) => [m.label, m.value]))
}

test('the shortest route switches between the express road and the connecting roads', () => {
  for (let express = 1; express <= 15; express++) {
    for (let detour = 1; detour <= 10; detour++) {
      const outcome = measure('weighted-shortest-path', { express, detour })
      assert.equal(outcome['Travel time (min)'], Math.min(express + 2, 5 + detour, 10))
    }
  }
  assert.equal(measure('weighted-shortest-path', { express: 2 }).Route, 'A → D → E')
})

test('build waves expose concurrency, serial dependencies and cycle dependents', () => {
  assert.equal(measure('dependency-build-waves').Schedule, 'A / B + C / D / E')
  assert.equal(measure('dependency-build-waves', { serial: 1 }).Schedule, 'A / B / C / D / E')
  assert.equal(measure('dependency-build-waves', { cycle: 1 })['Blocked targets'], 3)
  assert.equal(measure('dependency-build-waves', { cycle: 1, serial: 1 })['Blocked targets'], 4)
})

test('return edges merge precisely the mutually reachable components', () => {
  for (const [returnLink, tail, groups] of [
    [0, 0, 'AB / CD / E'],
    [1, 0, 'ABCD / E'],
    [0, 1, 'AB / CDE'],
    [1, 1, 'ABCDE'],
  ] as const) {
    const metrics = measure('strong-component-collapse', { returnLink, tail })
    assert.equal(metrics.Groups, groups)
    assert.equal(metrics['Distinct cross-group links'], Number(metrics.Components) - 1)
  }
})

test('max flow meets the smallest independently enumerated cut for every capacity pair', () => {
  for (let inlet = 1; inlet <= 10; inlet++) {
    for (let outlet = 1; outlet <= 10; outlet++) {
      const edges = [
        [0, 1, inlet],
        [0, 2, 4],
        [1, 3, 4],
        [1, 4, 3],
        [2, 4, 5],
        [3, 5, 5],
        [4, 5, outlet],
      ]
      let minimum = Infinity
      for (let bits = 0; bits < 16; bits++) {
        const sourceSide = 1 | (bits << 1)
        const cut = edges.filter(([a, b]) => sourceSide & (1 << a) && !(sourceSide & (1 << b)))
        minimum = Math.min(
          minimum,
          cut.reduce((sum, edge) => sum + edge[2], 0),
        )
      }
      const metrics = measure('residual-network-flow', { inlet, outlet })
      assert.equal(metrics['Maximum flow'], minimum)
      assert.equal(metrics['Cut capacity'], minimum)
    }
  }
})

test('worker matching follows alternating paths and respects worker-specific job availability', () => {
  assert.equal(measure('augmenting-job-matching', { cross: 1, extra: 1 }).Assignments, 'B→1, A→2, C→3, D→4')
  assert.equal(measure('augmenting-job-matching', { cross: 0, extra: 1 })['Matched workers'], 3)
  assert.equal(measure('augmenting-job-matching', { cross: 1, extra: 0 })['Matched workers'], 3)
})

test('minimum spanning costs change when a cheaper connection becomes available', () => {
  assert.equal(measure('minimum-spanning-cabling')['Total installation cost'], 11)
  const cheap = measure('minimum-spanning-cabling', { bypass: 1, ridge: 1 })
  assert.equal(cheap['Total installation cost'], 6)
  assert.deepEqual(String(cheap['Built links']).split(', ').sort(), ['A–B', 'A–D', 'C–D', 'D–E'])
  assert.equal(measure('minimum-spanning-cabling', { bypass: 12, ridge: 12 })['Total installation cost'], 16)
})

test('campus bridge detection excludes edges closed into backup cycles', () => {
  assert.equal(measure('bridge-link-detection')['Critical links'], 'C–D, D–E, E–F')
  assert.equal(measure('bridge-link-detection', { bypass: 1 })['Critical links'], 'E–F')
  assert.equal(measure('bridge-link-detection', { backup: 1 }).Bridges, 0)
})

test('link rank is uniform on unconditional restart and redistributes dangling mass', () => {
  const uniform = measure('random-surfer-rank', { damping: 0 })
  assert.equal(uniform['Highest rank'], 'A, B, C, D')
  assert.equal(uniform['Page C share (%)'], 25)
  const once = measure('random-surfer-rank', { rounds: 1, damping: 80 })
  assert.equal(once['Page C share (%)'], 40)
  assert.ok(Number(measure('random-surfer-rank', { rounds: 25 })['Last L1 change']) < 0.00001)
})

test('conflict coloring respects every ring and hub edge for odd and even rings', () => {
  for (const ring of [3, 4, 5])
    for (const hub of [0, 1]) {
      const metrics = measure('conflict-graph-coloring', { ring, hub })
      const slots = String(metrics.Schedule)
        .split(', ')
        .map((s) => Number(s.split('=')[1]))
      assert.equal(metrics['Exam slots'], 2 + (ring % 2) + hub)
      for (let i = 0; i < ring; i++) {
        assert.notEqual(slots[i], slots[(i + 1) % ring])
        if (hub) assert.notEqual(slots[i], slots[ring])
      }
    }
})

test('inspection walks use each existing track exactly once and reject four odd endpoints', () => {
  for (const ac of [0, 1])
    for (const bd of [0, 1]) {
      const metrics = measure('euler-inspection-walk', { ac, bd })
      if (ac && bd) {
        assert.equal(metrics.Outcome, 'Impossible')
        continue
      }
      assert.equal(metrics.Outcome, ac || bd ? 'Open trail' : 'Circuit')
      const walk = String(metrics.Walk).split(' → ')
      const edges = walk
        .slice(1)
        .map((v, i) => [v, walk[i]].sort().join(''))
        .sort()
      assert.deepEqual(edges, ['AB', 'BC', 'CD', 'AD', ...(ac ? ['AC'] : []), ...(bd ? ['BD'] : [])].sort())
    }
})

test('transitive reduction preserves the diamond or chain when shortcuts are removed', () => {
  const diamond = measure('dependency-transitive-reduction', { middle: 0, shortcut: 0 })
  assert.equal(diamond['Edges retained'], 5)
  assert.equal(diamond['Edges removed'], 1)
  assert.equal(
    diamond.Dependencies,
    measure('dependency-transitive-reduction', { middle: 0, shortcut: 1 }).Dependencies,
  )
  assert.deepEqual(String(measure('dependency-transitive-reduction').Dependencies).split(', ').sort(), [
    'A → B',
    'B → C',
    'C → D',
    'D → E',
  ])
})

test('subset dynamic programming matches exhaustive round trips and visits each requested stop', () => {
  for (let stops = 2; stops <= 5; stops++)
    for (const distance of [1, 3, 8]) {
      const coords = [
        [0, 0],
        [3, 0],
        [2, distance],
        [0, 4],
        [5, 4],
        [6, 1],
      ].slice(0, stops + 1)
      const travel = (a: number, b: number) =>
        Math.abs(coords[a][0] - coords[b][0]) + Math.abs(coords[a][1] - coords[b][1])
      function shortest(from: number, left: number[]): number {
        return left.length
          ? Math.min(
              ...left.map(
                (v) =>
                  travel(from, v) +
                  shortest(
                    v,
                    left.filter((w) => w !== v),
                  ),
              ),
            )
          : travel(from, 0)
      }
      const metrics = measure('subset-delivery-tour', { stops, distance })
      const visits = String(metrics.Tour)
        .split(' → ')
        .map((s) => 'ABCDEF'.indexOf(s))
      assert.equal(visits[0], 0)
      assert.equal(visits.at(-1), 0)
      const targets = Array.from({ length: stops }, (_, i) => i + 1)
      assert.deepEqual(visits.slice(1, -1).sort(), targets)
      assert.equal(metrics['Tour length (blocks)'], shortest(0, targets))
      assert.equal(
        visits.slice(1).reduce((n, v, i) => n + travel(visits[i], v), 0),
        metrics['Tour length (blocks)'],
      )
    }
})

test('depot placement reports both greedy radius and the best town-site radius', () => {
  const startA = measure('farthest-first-depots')
  assert.equal(startA.Depots, 'A, F')
  assert.equal(startA['Coverage radius (km)'], 8)
  assert.equal(startA['Optimal radius (km)'], 5)
  for (let count = 1; count <= 4; count++)
    for (let first = 1; first <= 6; first++) {
      const m = measure('farthest-first-depots', { count, first })
      assert.ok(Number(m['Optimal radius (km)']) <= Number(m['Coverage radius (km)']))
      assert.ok(Number(m['Coverage radius (km)']) <= 2 * Number(m['Optimal radius (km)']))
    }
})
