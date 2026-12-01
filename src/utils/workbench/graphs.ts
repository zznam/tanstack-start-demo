import type { Experiment } from './types.ts'
import { control, trace } from './model.ts'

type Edge = [from: number, to: number]
type WeightedEdge = [from: number, to: number, weight: number]
const names = 'ABCDEF'
const route = (vertices: number[]) => vertices.map((v) => names[v]).join(' → ')
const link = ([a, b]: Edge) => names[a] + '–' + names[b]

const shortestPath: Experiment = {
  id: 'weighted-shortest-path',
  title: 'Shortest travel time',
  question: 'Dispatch from A to E over directed roads. When does the express link become the fastest route?',
  controls: [
    control('express', 'A → D travel time (minutes)', 1, 15, 9),
    control('detour', 'C → E travel time (minutes)', 1, 10, 4),
  ],
  run({ express, detour }) {
    const t = trace()
    const edges: WeightedEdge[] = [
      [0, 1, 3],
      [0, 2, 6],
      [0, 3, express],
      [1, 2, 2],
      [1, 3, 5],
      [2, 4, detour],
      [3, 4, 2],
    ]
    const distance = [0, Infinity, Infinity, Infinity, Infinity]
    const parent = [-1, -1, -1, -1, -1]
    const settled = new Set<number>()
    while (!settled.has(4)) {
      const current = distance
        .map((_, i) => i)
        .filter((i) => !settled.has(i))
        .sort((a, b) => distance[a] - distance[b])[0]
      settled.add(current)
      t.record('Settle ' + names[current], 'Fastest known time from A is ' + distance[current] + ' minutes.')
      for (const [from, to, cost] of edges) {
        if (from !== current) continue
        const candidate = distance[from] + cost
        const improves = candidate < distance[to]
        t.record(
          improves ? 'Relax road' : 'Keep earlier route',
          route([from, to]) +
            ' costs ' +
            cost +
            ' minutes. Candidate arrival at ' +
            names[to] +
            ' is ' +
            candidate +
            '.',
        )
        if (improves) {
          distance[to] = candidate
          parent[to] = from
        }
      }
    }
    const path: number[] = []
    for (let node = 4; node >= 0; node = parent[node]) path.unshift(node)
    return t.finish(
      { 'Travel time (min)': distance[4], Route: route(path), 'Settled stops': settled.size },
      'Dijkstra finalizes the smallest tentative distance. Every road here has a positive travel time.',
    )
  },
}

const dependencyOrder: Experiment = {
  id: 'dependency-build-waves',
  title: 'Dependency build waves',
  question:
    'Which build targets can run together, and which targets stay blocked when a dependency cycle is introduced?',
  controls: [
    control('cycle', 'Add E → B dependency (0 off, 1 on)', 0, 1, 0),
    control('serial', 'Require B before C (0 off, 1 on)', 0, 1, 0),
  ],
  run({ cycle, serial }) {
    const t = trace()
    const edges: Edge[] = [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
      [3, 4],
    ]
    if (cycle) edges.push([4, 1])
    if (serial) edges.push([1, 2])
    const pending = new Set([0, 1, 2, 3, 4])
    const waves: string[] = []
    t.record(
      'Read prerequisites',
      edges.map((edge) => route(edge)).join(', ') + '. Arrows point from prerequisite to dependent.',
    )
    while (pending.size) {
      const ready = [...pending].filter((v) => edges.every(([a, b]) => b !== v || !pending.has(a)))
      if (!ready.length) {
        t.record('No target ready', 'Unresolved targets: ' + [...pending].map((v) => names[v]).join(', '))
        break
      }
      const wave = ready.map((v) => names[v]).join(' + ')
      waves.push(wave)
      t.record('Start build wave ' + waves.length, wave + ' can start after all previous waves finish.')
      ready.forEach((v) => pending.delete(v))
    }
    return t.finish(
      { 'Executed waves': waves.length, Schedule: waves.join(' / '), 'Blocked targets': pending.size },
      'Kahn’s algorithm removes an entire ready frontier at once. Blocked targets can include both a cycle and its dependents.',
    )
  },
}

const components: Experiment = {
  id: 'strong-component-collapse',
  title: 'Strongly connected service groups',
  question:
    'Which services can call one another in both directions, and how many dependencies cross between the resulting groups?',
  controls: [
    control('returnLink', 'Return from D to B (0 off, 1 on)', 0, 1, 0),
    control('tail', 'Return from E to D (0 off, 1 on)', 0, 1, 0),
  ],
  run({ returnLink, tail }) {
    const t = trace()
    const edges: Edge[] = [
      [0, 1],
      [1, 0],
      [1, 2],
      [2, 3],
      [3, 2],
      [3, 4],
    ]
    if (returnLink) edges.push([3, 1])
    if (tail) edges.push([4, 3])
    const visited = new Set<number>()
    const finish: number[] = []
    function walk(v: number, links: Edge[], postorder: number[]) {
      if (visited.has(v)) return
      visited.add(v)
      for (const [from, to] of links) if (from === v) walk(to, links, postorder)
      postorder.push(v)
    }
    for (let node = 0; node < 5; node++) walk(node, edges, finish)
    t.record('Traverse calls', edges.map((edge) => route(edge)).join(', ') + '. Finish order: ' + route(finish) + '.')
    visited.clear()
    const reversed: Edge[] = edges.map(([a, b]) => [b, a])
    const owner: number[] = []
    const groups: string[] = []
    for (const node of finish.reverse()) {
      if (visited.has(node)) continue
      const members: number[] = []
      walk(node, reversed, members)
      members.forEach((v) => {
        owner[v] = groups.length
      })
      const group = members
        .sort()
        .map((v) => names[v])
        .join('')
      groups.push(group)
      t.record('Collapse a component', 'Reverse traversal from ' + names[node] + ' groups ' + group + '.')
    }
    const cross = new Set(edges.filter(([a, b]) => owner[a] !== owner[b]).map(([a, b]) => owner[a] + '/' + owner[b]))
    return t.finish(
      { Components: groups.length, Groups: groups.join(' / '), 'Distinct cross-group links': cross.size },
      'Kosaraju’s second traversal follows reversed calls in decreasing finish order. Collapsing its components leaves a directed acyclic graph.',
    )
  },
}

const maxFlow: Experiment = {
  id: 'residual-network-flow',
  title: 'Residual network throughput',
  question:
    'How many crates per hour can reach depot F? Inspect each augmentation and the final cut that certifies the limit.',
  controls: [
    control('inlet', 'A → B capacity (crates/hour)', 1, 10, 6),
    control('outlet', 'E → F capacity (crates/hour)', 1, 10, 5),
  ],
  run({ inlet, outlet }) {
    const t = trace()
    const capacity: WeightedEdge[] = [
      [0, 1, inlet],
      [0, 2, 4],
      [1, 3, 4],
      [1, 4, 3],
      [2, 4, 5],
      [3, 5, 5],
      [4, 5, outlet],
    ]
    const residual = Array.from({ length: 6 }, () => Array<number>(6).fill(0))
    for (const [a, b, c] of capacity) residual[a][b] = c
    let total = 0
    let augmentations = 0
    while (true) {
      const prev = Array<number>(6).fill(-1)
      prev[0] = 0
      const queue = [0]
      for (const v of queue) {
        for (let w = 0; w < 6; w++) {
          if (prev[w] >= 0 || residual[v][w] <= 0) continue
          prev[w] = v
          queue.push(w)
        }
      }
      if (prev[5] < 0) {
        const cut = capacity.filter(([a, b]) => prev[a] >= 0 && prev[b] < 0)
        const cutCapacity = cut.reduce((sum, edge) => sum + edge[2], 0)
        t.record(
          'Measure cut',
          cut.map(([a, b, c]) => route([a, b]) + ' (' + c + ')').join(', ') + ' crosses out of the reachable side.',
        )
        return t.finish(
          { 'Maximum flow': total, 'Cut capacity': cutCapacity, Augmentations: augmentations },
          'Augmenting paths update forward and reverse residual capacity. When no path reaches F, the cut capacity equals the maximum flow in crates per hour.',
        )
      }
      const path = [5]
      while (path[0] !== 0) path.unshift(prev[path[0]])
      const hops = path.slice(1).map((to, i): Edge => [path[i], to])
      const add = Math.min(...hops.map(([a, b]) => residual[a][b]))
      for (const [a, b] of hops) {
        residual[a][b] -= add
        residual[b][a] += add
      }
      total += add
      augmentations++
      t.record('Augment ' + route(path), 'Send ' + add + ' crates/hour. Total throughput is now ' + total + '.')
    }
  },
}

const assignment: Experiment = {
  id: 'augmenting-job-matching',
  title: 'Compatible worker assignments',
  question: 'Can reassigning an earlier job create room for another worker when skills overlap?',
  controls: [
    control('cross', 'Allow A to do job 2 (0 off, 1 on)', 0, 1, 1),
    control('extra', 'Open job 4 to D (0 off, 1 on)', 0, 1, 0),
  ],
  run({ cross, extra }) {
    const t = trace()
    const skills = [cross ? [0, 1] : [0], [0], [1, 2], extra ? [2, 3] : [2]]
    const owner = Array<number>(4).fill(-1)
    function place(worker: number, tried: Set<number>): boolean {
      for (const job of skills[worker]) {
        if (tried.has(job)) continue
        tried.add(job)
        t.record(
          'Try ' + names[worker] + ' on job ' + (job + 1),
          owner[job] < 0 ? 'Job is available.' : 'Look for another job for ' + names[owner[job]] + '.',
        )
        if (owner[job] < 0 || place(owner[job], tried)) {
          owner[job] = worker
          return true
        }
      }
      return false
    }
    for (let w = 0; w < skills.length; w++) {
      const ok = place(w, new Set())
      t.record(
        ok ? 'Commit assignment chain' : 'Leave worker unmatched',
        'Finished searching for worker ' + names[w] + '.',
      )
    }
    const pairs = owner.flatMap((w, i) => (w < 0 ? [] : [names[w] + '→' + (i + 1)]))
    return t.finish(
      { 'Matched workers': pairs.length, Assignments: pairs.join(', '), 'Unfilled jobs': 4 - pairs.length },
      'An alternating path can move several assignments to admit one more worker. Each worker and each job can appear in at most one pair.',
    )
  },
}

const spanning: Experiment = {
  id: 'minimum-spanning-cabling',
  title: 'Minimum-cost cabling',
  question: 'Which links connect every site at minimum total installation cost as the cost of trenching changes?',
  controls: [control('bypass', 'A–D installation cost', 1, 12, 8), control('ridge', 'C–D installation cost', 1, 12, 3)],
  run({ bypass, ridge }) {
    const t = trace()
    const edges: WeightedEdge[] = [
      [0, 1, 2],
      [0, 2, 5],
      [0, 3, bypass],
      [1, 2, 4],
      [1, 4, 8],
      [2, 3, ridge],
      [3, 4, 2],
    ]
    const parent = [0, 1, 2, 3, 4]
    function root(v: number): number {
      return parent[v] === v ? v : root(parent[v])
    }
    const built: string[] = []
    let total = 0
    for (const [a, b, cost] of edges.sort((a, b) => a[2] - b[2])) {
      const ra = root(a),
        rb = root(b)
      const edge = link([a, b])
      if (ra === rb) {
        t.record('Skip ' + edge, 'Its endpoints are already connected.')
        continue
      }
      parent[ra] = rb
      built.push(edge)
      total += cost
      t.record('Install ' + edge, 'Join two components for ' + cost + ' cost units. Total ' + total + '.')
      if (built.length === 4) break
    }
    return t.finish(
      { 'Total installation cost': total, 'Built links': built.join(', ') },
      'Kruskal processes undirected links by ascending cost. Four accepted links connect these five sites without a cycle.',
    )
  },
}

const bridges: Experiment = {
  id: 'bridge-link-detection',
  title: 'Single-link service interruptions',
  question: 'Which links disconnect a connected campus network if individually removed?',
  controls: [
    control('bypass', 'Connect B–E (0 off, 1 on)', 0, 1, 0),
    control('backup', 'Connect A–F (0 off, 1 on)', 0, 1, 0),
  ],
  run({ bypass, backup }) {
    const t = trace()
    const edges: Edge[] = [
      [0, 1],
      [1, 2],
      [2, 0],
      [2, 3],
      [3, 4],
      [4, 5],
    ]
    if (bypass) edges.push([1, 4])
    if (backup) edges.push([0, 5])
    const first: number[] = [],
      low: number[] = []
    const vulnerable: string[] = []
    let clock = 0
    function visit(v: number, parent: number) {
      low[v] = first[v] = ++clock
      for (const [a, b] of edges) {
        const w = a === v ? b : b === v ? a : -1
        if (w < 0 || w === parent) continue
        if (first[w]) {
          low[v] = Math.min(low[v], first[w])
          continue
        }
        visit(w, v)
        low[v] = Math.min(low[v], low[w])
        const bridge = low[w] > first[v]
        if (bridge) vulnerable.push(link([v, w]))
        t.record(
          bridge ? 'Identify bridge' : 'Find alternate connection',
          link([v, w]) + ': child low value ' + low[w] + ', parent discovery ' + first[v] + '.',
        )
      }
    }
    visit(0, -1)
    return t.finish(
      { Bridges: vulnerable.length, 'Critical links': vulnerable.sort().join(', ') || 'None' },
      'A child subtree depends on its tree edge when it has no back edge to the parent or an ancestor. Links are bidirectional.',
    )
  },
}

const pageRank: Experiment = {
  id: 'random-surfer-rank',
  title: 'Random-surfer link ranking',
  question: 'Four linked pages include one dead end. How do restarts affect the authority assigned to each page?',
  controls: [control('damping', 'Follow a link (%)', 0, 95, 85), control('rounds', 'Power iterations', 1, 25, 8)],
  run({ damping, rounds }) {
    const t = trace()
    const outgoing = [[1, 2], [2], [0], []]
    const follow = damping / 100
    let ranks = [0.25, 0.25, 0.25, 0.25]
    let change = 0
    t.record('Seed four ranks equally', 'A links to B and C, B links to C, C links to A, and D has no outgoing links.')
    for (let i = 1; i <= rounds; i++) {
      const next = Array<number>(4).fill((1 - follow) / 4)
      outgoing.forEach((links, v) => {
        const targets = links.length ? links : [0, 1, 2, 3]
        for (const w of targets) next[w] += (follow * ranks[v]) / targets.length
      })
      change = next.reduce((sum, rank, v) => sum + Math.abs(rank - ranks[v]), 0)
      ranks = next
      t.record(
        'Redistribute rank, round ' + i,
        ranks.map((r, v) => names[v] + ' ' + (100 * r).toFixed(2) + '%').join(', '),
      )
    }
    const winners = ranks.flatMap((r, v) => (Math.abs(r - Math.max(...ranks)) < 1e-12 ? [names[v]] : []))
    return t.finish(
      {
        'Highest rank': winners.join(', '),
        'Page C share (%)': +(100 * ranks[2]).toFixed(3),
        'Last L1 change': +change.toFixed(6),
      },
      'Each step distributes the dangling page’s share evenly. The iteration count controls the approximation to the stationary distribution.',
    )
  },
}

const coloring: Experiment = {
  id: 'conflict-graph-coloring',
  title: 'Conflict-free exam slots',
  question: 'How many slots does a saturation-based heuristic assign when exams share students around a ring?',
  controls: [
    control('ring', 'Exams on ring', 3, 5, 5),
    control('hub', 'Add an exam conflicting with every ring exam (0 off, 1 on)', 0, 1, 1),
  ],
  run({ ring, hub }) {
    const t = trace()
    const edges: Edge[] = Array.from({ length: ring }, (_, i) => [i, (i + 1) % ring])
    if (hub) for (let i = 0; i < ring; i++) edges.push([i, ring])
    const slots = Array<number>(ring + hub).fill(0)
    const neighbors = slots.map((_, v) => edges.flatMap(([a, b]) => (a === v ? [b] : b === v ? [a] : [])))
    while (slots.includes(0)) {
      const choices = slots.flatMap((slot, v) =>
        slot
          ? []
          : [
              {
                v,
                forbidden: new Set(neighbors[v].map((w) => slots[w]).filter(Boolean)),
                degree: neighbors[v].length,
              },
            ],
      )
      choices.sort((a, b) => b.forbidden.size - a.forbidden.size || b.degree - a.degree || a.v - b.v)
      const { v, forbidden } = choices[0]
      let slot = 1
      while (forbidden.has(slot)) slot++
      slots[v] = slot
      t.record(
        'Place exam ' + names[v],
        'Occupied neighboring slots: ' + ([...forbidden].sort().join(', ') || 'none') + '. Assign slot ' + slot + '.',
      )
    }
    return t.finish(
      { 'Exam slots': Math.max(...slots), Schedule: slots.map((slot, v) => names[v] + '=' + slot).join(', ') },
      'DSATUR prioritizes the most distinct neighboring colors, then degree, then alphabetical order. The resulting schedule is valid; the heuristic does not guarantee optimality for arbitrary graphs.',
    )
  },
}

const euler: Experiment = {
  id: 'euler-inspection-walk',
  title: 'One-pass track inspection',
  question: 'Can an inspector traverse every track segment exactly once, and must the trip return to its start?',
  controls: [
    control('ac', 'Add segment A–C (0 off, 1 on)', 0, 1, 0),
    control('bd', 'Add segment B–D (0 off, 1 on)', 0, 1, 0),
  ],
  run({ ac, bd }) {
    const t = trace()
    const edges: Edge[] = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
    ]
    if (ac) edges.push([0, 2])
    if (bd) edges.push([1, 3])
    const odd = [0, 1, 2, 3].filter((v) => edges.filter((e) => e.includes(v)).length % 2)
    t.record(
      'Check degree parity',
      'Odd-degree stations: ' + (odd.map((v) => names[v]).join(', ') || 'none') + '. All stations are connected.',
    )
    if (odd.length > 2)
      return t.finish(
        { Outcome: 'Impossible', 'Segments covered': 0, Walk: 'None' },
        'Each intermediate visit pairs an arrival with a departure. Four odd-degree stations rule out a trail covering every segment exactly once.',
      )
    const used = new Set<number>()
    const stack = [odd[0] ?? 0]
    const walk: number[] = []
    while (stack.length) {
      const v = stack[stack.length - 1]
      const i = edges.findIndex((edge, j) => !used.has(j) && edge.includes(v))
      if (i < 0) {
        walk.push(stack.pop()!)
      } else {
        const [a, b] = edges[i]
        const w = a === v ? b : a
        used.add(i)
        stack.push(w)
        t.record('Consume track', route([v, w]) + '. ' + (edges.length - used.size) + ' segments remain.')
      }
    }
    return t.finish(
      { Outcome: odd.length ? 'Open trail' : 'Circuit', 'Segments covered': used.size, Walk: route(walk.reverse()) },
      'Hierholzer’s algorithm records vertices while unwinding a path with no unused exit. Reversing that list splices the subtours into one inspection walk.',
    )
  },
}

const reduction: Experiment = {
  id: 'dependency-transitive-reduction',
  title: 'Redundant prerequisite removal',
  question:
    'Which direct dependencies can you remove from a build graph while preserving all prerequisite relationships?',
  controls: [
    control('middle', 'Include B → C (0 off, 1 on)', 0, 1, 1),
    control('shortcut', 'Include A → E shortcut (0 off, 1 on)', 0, 1, 1),
  ],
  run({ middle, shortcut }) {
    const t = trace()
    const edges: Edge[] = [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
      [3, 4],
      [1, 4],
    ]
    if (middle) edges.push([1, 2])
    if (shortcut) edges.push([0, 4])
    const kept: string[] = []
    for (const edge of edges) {
      const [from, target] = edge
      const visited = new Set([from])
      const paths = [[from]]
      let alternative: number[] = []
      for (const path of paths) {
        const end = path[path.length - 1]
        if (end === target) {
          alternative = path
          break
        }
        for (const candidate of edges) {
          const [a, b] = candidate
          if (candidate === edge || a !== end || visited.has(b)) continue
          visited.add(b)
          paths.push([...path, b])
        }
      }
      if (!alternative.length) kept.push(route(edge))
      t.record(
        alternative.length ? 'Remove ' + route(edge) : 'Keep ' + route(edge),
        alternative.length
          ? 'Alternate path: ' + route(alternative) + '.'
          : 'No other path reaches this dependent from its prerequisite.',
      )
    }
    return t.finish(
      { 'Edges removed': edges.length - kept.length, 'Edges retained': kept.length, Dependencies: kept.join(', ') },
      'This graph is acyclic. Every removed edge has an alternative path, so the reduced graph preserves the same reachability.',
    )
  },
}

const tour: Experiment = {
  id: 'subset-delivery-tour',
  title: 'Optimal multi-stop delivery tour',
  question: 'What is the shortest round trip from A through every delivery stop on a city grid?',
  controls: [
    control('stops', 'Delivery stops beyond depot A', 2, 5, 4),
    control('distance', 'North coordinate of stop C (blocks)', 1, 8, 3),
  ],
  run({ stops, distance }) {
    const t = trace()
    const coords = [
      [0, 0],
      [3, 0],
      [2, distance],
      [0, 4],
      [5, 4],
      [6, 1],
    ].slice(0, stops + 1)
    function travel(a: number, b: number) {
      return Math.abs(coords[a][0] - coords[b][0]) + Math.abs(coords[a][1] - coords[b][1])
    }
    t.record(
      'Place grid stops',
      coords.map(([x, y], v) => names[v] + '(' + x + ',' + y + ')').join(', ') + '. Each move of one block costs one.',
    )
    const size = 1 << stops
    const costs = Array.from({ length: size }, () => Array<number>(stops).fill(Infinity))
    const prev = Array.from({ length: size }, () => Array<number>(stops).fill(-1))
    const states = Array<number>(stops + 1).fill(0)
    for (let mask = 1; mask < size; mask++) {
      const visits = mask.toString(2).replaceAll('0', '').length
      for (let end = 0; end < stops; end++) {
        if (!(mask & (1 << end))) continue
        const prior = mask ^ (1 << end)
        states[visits]++
        if (!prior) {
          costs[mask][end] = travel(0, end + 1)
          continue
        }
        for (let via = 0; via < stops; via++) {
          const cost = costs[prior][via] + travel(via + 1, end + 1)
          if (cost < costs[mask][end]) {
            costs[mask][end] = cost
            prev[mask][end] = via
          }
        }
      }
    }
    for (let n = 1; n <= stops; n++)
      t.record(
        'Optimize routes with ' + n + ' stops',
        'Retain the least cost for each visited subset and final stop across ' + states[n] + ' states.',
      )
    let mask = size - 1
    const closed = costs[mask].map((c, i) => c + travel(i + 1, 0))
    const best = Math.min(...closed)
    let node = closed.indexOf(best)
    const path = [0]
    while (node !== -1) {
      path.unshift(node + 1)
      const parent = prev[mask][node]
      mask ^= 1 << node
      node = parent
    }
    path.unshift(0)
    t.record('Close tour at depot', route(path) + ' covers ' + best + ' blocks.')
    return t.finish(
      { 'Tour length (blocks)': best, Tour: route(path), 'Subset endpoint states': states.reduce((a, b) => a + b, 0) },
      'Held–Karp dynamic programming shares partial routes with the same visited set and endpoint. Returning to A completes the exact grid-distance tour.',
    )
  },
}

const placement: Experiment = {
  id: 'farthest-first-depots',
  title: 'Depot coverage radius',
  question: 'How far must the most distant town travel when depots are placed one at a time along a road?',
  controls: [
    control('count', 'Depots to open', 1, 4, 2),
    control('first', 'First depot town (A=1 through F=6)', 1, 6, 1),
  ],
  run({ count, first }) {
    const t = trace()
    const towns = [0, 2, 5, 8, 12, 17]
    const nearest = (town: number, depots: number[]) => Math.min(...depots.map((d) => Math.abs(towns[town] - towns[d])))
    const centers = [first - 1]
    t.record('Open first depot at ' + names[first - 1], 'Town positions in km from A: ' + towns.join(', ') + '.')
    while (centers.length < count) {
      const distances = towns.map((_, i) => nearest(i, centers))
      const radius = Math.max(...distances)
      const town = distances.indexOf(radius)
      centers.push(town)
      t.record('Open depot at ' + names[town], 'The farthest town was ' + radius + ' km from its nearest open depot.')
    }
    const cover = (depots: number[]) => Math.max(...towns.map((_, i) => nearest(i, depots)))
    let optimum = Infinity
    for (let mask = 1; mask < 1 << towns.length; mask++) {
      const depots = towns.flatMap((_, i) => (mask & (1 << i) ? [i] : []))
      if (depots.length === count) optimum = Math.min(optimum, cover(depots))
    }
    t.record(
      'Compare all town-site combinations',
      'For ' + count + ' depots the best possible worst-case distance is ' + optimum + ' km.',
    )
    return t.finish(
      {
        'Coverage radius (km)': cover(centers),
        'Optimal radius (km)': optimum,
        Depots: centers.map((v) => names[v]).join(', '),
      },
      'Farthest-first placement greedily covers the least-served town. Exhaustive search supplies the optimum for this six-town road.',
    )
  },
}

export const graphs: Experiment[] = [
  shortestPath,
  dependencyOrder,
  components,
  maxFlow,
  assignment,
  spanning,
  bridges,
  pageRank,
  coloring,
  euler,
  reduction,
  tour,
  placement,
]
