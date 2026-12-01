import type { Control, Experiment, Result } from './types.ts'

function control(key: string, label: string, min: number, max: number, initial: number): Control {
  return { key, label, min, max, initial }
}

function metric(label: string, value: string | number) {
  return { label, value }
}

function step(at: number, action: string, detail: string) {
  return { at, action, detail }
}

const quorum: Experiment = {
  id: 'quorum-intersection',
  title: 'Read and write quorums',
  question: 'After a single write to five replicas, what is the stalest read quorum the coordinator can assemble?',
  controls: [control('write', 'Write acknowledgements', 1, 5, 3), control('read', 'Read responses', 1, 5, 3)],
  run({ write, read }) {
    const replicas = ['A', 'B', 'C', 'D', 'E']
    const writers = replicas.slice(0, write)
    const readers = replicas.slice(-read)
    const overlap = readers.filter((replica) => writers.includes(replica))
    const version = overlap.length ? 2 : 1
    return {
      metrics: [metric('Minimum overlap', overlap.length), metric('Returned version', version)],
      steps: [
        step(0, 'Seed the replicas', 'Each replica holds version 1 of the same register.'),
        step(1, 'Acknowledge version 2', writers.join(', ') + ' store the new version. Propagation to the others pauses.'),
        step(2, 'Read from the opposite end', readers.map((r) => r + ' returns v' + (writers.includes(r) ? 2 : 1)).join(', ')),
        step(3, 'Select the highest version', 'The read returns version ' + version + '.'),
      ],
      takeaway: overlap.length
        ? 'Every read set of this size intersects the completed write. This model has a single writer and uses fixed replica membership.'
        : 'A disjoint read set can miss the completed write. Other choices of responding replicas may still return it.',
    }
  },
}

const vectors: Experiment = {
  id: 'vector-clock-order',
  title: 'Vector clock ordering',
  question: 'Do two replicas agree on event order after they edit from a shared version?',
  controls: [
    control('prefix', 'A events observed by both replicas', 1, 5, 2),
    control('aEdits', 'Additional events at A', 0, 5, 2),
    control('bEdits', 'Additional events at B', 0, 5, 1),
  ],
  run({ prefix, aEdits, bEdits }) {
    const a = [prefix + aEdits, 0]
    const b = [prefix, bEdits]
    const aLeads = a.some((v, i) => v > b[i])
    const bLeads = b.some((v, i) => v > a[i])
    const order = aLeads && bLeads ? 'Concurrent' : aLeads ? 'B precedes A' : bLeads ? 'A precedes B' : 'Equal'
    const merged = a.map((v, i) => Math.max(v, b[i])).join(', ')
    return {
      metrics: [metric('Relationship', order), metric('Joined clock', '[' + merged + ']')],
      steps: [
        step(0, 'Copy a version', 'Both stored versions carry [' + prefix + ', 0].'),
        step(1, 'Edit independently', 'A reaches [' + a.join(', ') + ']. B reaches [' + b.join(', ') + '].'),
        step(2, 'Compare every coordinate', 'The comparison yields ' + order.toLowerCase() + '.'),
        step(3, 'Join histories', 'Component-wise maxima yield [' + merged + '] before any new local event.'),
      ],
      takeaway: order === 'Concurrent'
        ? 'Each version contains an event the other replica has yet to observe. The application must reconcile their values.'
        : 'Comparing both coordinates reveals whether the two versions are equal or one includes all events in the other.',
    }
  },
}

const fencing: Experiment = {
  id: 'resource-fencing',
  title: 'Fencing expired writers',
  question: 'A paused lease holder sends an old write. When can the storage service reject its fencing token?',
  controls: [control('arrival', 'Old write arrival tick', 1, 9, 7), control('enforce', 'Check tokens (0 off, 1 on)', 0, 1, 1)],
  run({ arrival, enforce }) {
    let highest = 0
    let value = 'initial'
    let rejected = 0
    const steps = [
      step(0, 'Lease granted', 'Writer A receives fencing token 1.'),
      step(4, 'Lease changes hands', 'Writer B receives fencing token 2. The storage service learns tokens only from writes.'),
    ]
    const writes = [{ at: 5, token: 2, writer: 'B' }, { at: arrival, token: 1, writer: 'A' }]
    // Stable ordering gives B priority when both writes arrive together.
    for (const write of writes.sort((a, b) => a.at - b.at)) {
      const accept = !enforce || write.token >= highest
      if (accept) {
        highest = Math.max(highest, write.token)
        value = write.writer
      } else {
        rejected++
      }
      steps.push(step(write.at, accept ? 'Apply write' : 'Reject stale token',
        write.writer + ' presents token ' + write.token + '. The stored value belongs to ' + value + '.'))
    }
    return {
      metrics: [metric('Final value from', value), metric('Rejected writes', rejected)],
      steps: steps.sort((a, b) => a.at - b.at),
      takeaway: 'A token check at storage can reject old holders once a newer token has reached storage. B wins ties in the arrival schedule.',
    }
  },
}

const causality: Experiment = {
  id: 'causal-delivery',
  title: 'Causal message delivery',
  question: 'A reply references an original post. What can a third replica display as the two messages arrive?',
  controls: [
    control('post', 'Post arrival tick', 1, 8, 6), control('reply', 'Reply arrival tick', 1, 8, 2),
    control('buffer', 'Buffer missing dependencies (0 off, 1 on)', 0, 1, 1),
  ],
  run({ post, reply, buffer }) {
    const displayed: string[] = []
    let pending = false
    const steps: Result['steps'] = []
    const messages = [{ name: 'Post', at: post }, { name: 'Reply', at: reply }].sort((a, b) => a.at - b.at)
    for (const message of messages) {
      if (message.name === 'Reply' && buffer && !displayed.includes('Post')) {
        pending = true
        steps.push(step(message.at, 'Hold reply', 'Its dependency on the post is still outstanding.'))
        continue
      }
      displayed.push(message.name)
      steps.push(step(message.at, 'Deliver ' + message.name.toLowerCase(), 'Visible feed order is ' + displayed.join(' → ') + '.'))
      if (message.name === 'Post' && pending) {
        displayed.push('Reply')
        steps.push(step(message.at, 'Release reply', 'The post satisfies the dependency.'))
      }
    }
    return {
      metrics: [metric('Display order', displayed.join(' → ')), metric('Reply wait (ticks)', buffer ? Math.max(0, post - reply) : 0)],
      steps,
      takeaway: 'Causal delivery can delay dependent messages until their prerequisites arrive. Simultaneous arrivals process the post first.',
    }
  },
}

const gossip: Experiment = {
  id: 'ring-gossip',
  title: 'Push gossip on a ring',
  question: 'How much work does one update take when every informed node contacts its next neighbors each round?',
  controls: [control('nodes', 'Ring members', 4, 16, 10), control('fanout', 'Neighbors per sender', 1, 3, 2), control('rounds', 'Round budget', 1, 8, 4)],
  run({ nodes, fanout, rounds }) {
    const informed = new Set([0])
    const steps = [step(0, 'Seed node 0', 'Only node 0 has the update. Membership is fixed for the run.')]
    let messages = 0
    let redundant = 0
    for (let round = 1; round <= rounds && informed.size < nodes; round++) {
      const senders = [...informed]
      const before = informed.size
      for (const sender of senders) {
        for (let hop = 1; hop <= fanout; hop++) {
          messages++
          const recipient = (sender + hop) % nodes
          if (informed.has(recipient)) redundant++
          informed.add(recipient)
        }
      }
      steps.push(step(round, 'Push to neighbors', senders.length + ' senders inform ' + (informed.size - before) + ' new nodes. Coverage is ' + informed.size + '/' + nodes + '.'))
    }
    return {
      metrics: [metric('Informed members', informed.size), metric('Messages sent', messages), metric('Duplicate deliveries', redundant)],
      steps,
      takeaway: 'Newly informed members send in the following round. These fixed clockwise contacts make repeated deliveries and propagation distance observable.',
    }
  },
}

const ring: Experiment = {
  id: 'consistent-hash-placement',
  title: 'Consistent hash placement',
  question: 'Which keys change owners when a new storage node splits an interval on a hash ring?',
  controls: [control('slot', 'New node slot (between A and B)', 9, 27, 18), control('keys', 'Sample keys', 8, 64, 32)],
  run({ slot, keys }) {
    const original = [{ slot: 8, node: 'A' }, { slot: 28, node: 'B' }, { slot: 50, node: 'C' }]
    const after = [...original, { slot, node: 'D' }].sort((a, b) => a.slot - b.slot)
    const owner = (point: number, ring: typeof original) => (ring.find((entry) => entry.slot >= point) ?? ring[0]).node
    const moved: number[] = []
    let moduloMoved = 0
    for (let key = 0; key < keys; key++) {
      const point = (key * 17 + 3) % 64
      if (owner(point, original) !== owner(point, after)) moved.push(key)
      if ((point % 3) !== (point % 4)) moduloMoved++
    }
    return {
      metrics: [metric('Ring keys moved', moved.length), metric('Modulo keys moved', moduloMoved), metric('Keys examined', keys)],
      steps: [
        step(0, 'Place three owners', 'A, B and C occupy slots 8, 28 and 50 on a 64-slot ring. Keys walk clockwise to their first owner.'),
        step(1, 'Insert D at slot ' + slot, 'D takes over slots 9 through ' + slot + ' from B. Every other interval keeps its owner.'),
        step(2, 'Remap sample keys', moved.length ? 'Keys moving to D are ' + moved.join(', ') + '.' : 'No sampled key falls in D’s interval.'),
        step(3, 'Compare modulo placement', 'Using the same hash points, ' + moduloMoved + ' keys change bucket when the divisor increases from 3 to 4.'),
      ],
      takeaway: 'The ring changes a contiguous range of hash space. Sample keys use a fixed permutation of the 64 slots so placement can be replayed.',
    }
  },
}

const setMerge: Experiment = {
  id: 'observed-remove-set',
  title: 'Observed-remove set',
  question: 'Can a removal erase a concurrent addition of the same item when two offline replicas sync?',
  controls: [
    control('local', 'Add a fresh tag at B (0 no, 1 yes)', 0, 1, 1),
    control('seen', 'Sync B to A before removal (0 no, 1 yes)', 0, 1, 0),
  ],
  run({ local, seen }) {
    const bTags = local ? ['seed', 'b1'] : ['seed']
    const observed = seen ? bTags : ['seed']
    const removed = new Set(observed)
    const surviving = bTags.filter((tag) => !removed.has(tag))
    return {
      metrics: [metric('Merged membership', surviving.length ? 'Present' : 'Absent'), metric('Live tags', surviving.length), metric('Tombstones', removed.size)],
      steps: [
        step(0, 'Seed the set', 'Both replicas associate the item with tag seed.'),
        step(1, 'Branch at replica B', 'B now has tags ' + bTags.join(', ') + '.'),
        step(2, 'Remove at replica A', 'A tombstones its observed tags ' + observed.join(', ') + '.'),
        step(3, 'Merge both ways', 'Union all tags and tombstones. Live tags are ' + (surviving.join(', ') || 'empty') + '.'),
      ],
      takeaway: 'A removal records only the tags it has observed. A fresh, unseen addition survives reconciliation.',
    }
  },
}

const merkle: Experiment = {
  id: 'merkle-repair',
  title: 'Merkle range repair',
  question: 'How many subtree comparisons isolate divergent leaves in a balanced eight-leaf tree?',
  controls: [control('first', 'First changed leaf', 1, 8, 2), control('second', 'Second changed leaf (0 none)', 0, 8, 7)],
  run({ first, second }) {
    const source = Array.from({ length: 8 }, (_, i) => 'v' + (i + 1))
    const replica = source.map((value, i) => i + 1 === first || i + 1 === second ? 'old' : value)
    let comparisons = 0
    const repairs: number[] = []
    const steps: Result['steps'] = []
    function compare(start: number, end: number) {
      comparisons++
      // Serialized leaf ranges model collision-free subtree digests for this eight-item example.
      const equal = source.slice(start, end).join('|') === replica.slice(start, end).join('|')
      const range = 'Leaves ' + (start + 1) + '–' + end + '.'
      if (equal) {
        steps.push(step(comparisons, 'Skip matching subtree', range))
      } else if (end - start === 1) {
        repairs.push(end)
        replica[start] = source[start]
        steps.push(step(comparisons, 'Repair leaf ' + end, 'Copy value ' + source[start] + ' to the replica.'))
      } else {
        steps.push(step(comparisons, 'Descend into mismatched range', range))
        const middle = (start + end) / 2
        compare(start, middle)
        compare(middle, end)
      }
    }
    compare(0, 8)
    return {
      metrics: [metric('Subtree comparisons', comparisons), metric('Leaves copied', repairs.length)],
      steps,
      takeaway: 'Matching subtree summaries skip their descendants. Canonical range contents stand in for hashes in this small tree.',
    }
  },
}

const atomicCommit: Experiment = {
  id: 'two-phase-commit',
  title: 'Two-phase commit recovery',
  question: 'Two participants prepare a transaction. Which decisions survive a coordinator crash on either side of its durable log write?',
  controls: [
    control('veto', 'Participant B vetoes (0 no, 1 yes)', 0, 1, 0),
    control('crash', 'Crash (0 none, 1 before log, 2 after log)', 0, 2, 2),
  ],
  run({ veto, crash }) {
    const voteDecision = veto ? 'Abort' : 'Commit'
    const logged = crash === 1 ? undefined : voteDecision
    const waiting = crash ? veto ? 1 : 2 : 0
    const steps = [
      step(0, 'Request prepare', 'The coordinator enlists participants A and B.'),
      step(1, 'Persist votes', veto ? 'A prepares. B votes no and aborts locally.' : 'A and B both persist prepared state and promise to await a decision.'),
    ]
    if (logged) steps.push(step(2, 'Log global decision', 'The decision ' + logged.toLowerCase() + ' reaches durable storage.'))
    if (crash) {
      steps.push(step(3, 'Coordinator unavailable', waiting + ' prepared participant(s) wait without a decision message.'))
      steps.push(step(4, 'Recover the coordinator', logged ? 'Replay the durable ' + logged.toLowerCase() + ' decision.' : 'No commit was logged. Presumed-abort recovery chooses abort.'))
    }
    const final = logged ?? 'Abort'
    steps.push(step(5, 'Resolve both participants', 'Both release their resources with outcome ' + final.toLowerCase() + '.'))
    return {
      metrics: [metric('Durable decision at interruption', logged ?? 'None'), metric('Blocked during outage', waiting), metric('Final outcome', final)],
      steps,
      takeaway: 'Prepared participants depend on the coordinator decision. This model uses a single recoverable coordinator with a durable log and presumed-abort recovery.',
    }
  },
}

const election: Experiment = {
  id: 'raft-election-freshness',
  title: 'Raft election log freshness',
  question: 'Can a candidate win a majority when reachable voters have different last log terms and indices?',
  controls: [
    control('term', 'Candidate last log term', 1, 3, 2), control('index', 'Candidate last log index', 3, 9, 6),
    control('reachable', 'Reachable voters including candidate', 1, 5, 4),
  ],
  run({ term, index, reachable }) {
    const peers = [{ term: 2, index: 6 }, { term: 1, index: 8 }, { term: 3, index: 4 }, { term: 2, index: 3 }]
    const steps = [step(0, 'Start election term 4', 'The candidate votes for itself. Each reachable peer has its vote available.')]
    let votes = 1
    peers.forEach((peer, i) => {
      if (i + 1 >= reachable) return
      const fresh = term > peer.term || (term === peer.term && index >= peer.index)
      if (fresh) votes++
      steps.push(step(i + 1, fresh ? 'Grant vote' : 'Deny vote', 'Voter ' + (i + 2) + ' ends at term ' + peer.term + ', index ' + peer.index + '. Candidate ends at ' + term + ', ' + index + '.'))
    })
    steps.push(step(5, 'Count votes', votes + ' of 5 voters support the candidate. Election requires 3.'))
    return {
      metrics: [metric('Votes', votes), metric('Election', votes >= 3 ? 'Won' : 'No majority')],
      steps,
      takeaway: 'Each vote compares the last log term first and uses the index to break ties. A majority always counts the full membership.',
    }
  },
}

const snapshot: Experiment = {
  id: 'channel-snapshot',
  title: 'Chandy–Lamport snapshot',
  question: 'Where does a three-credit transfer appear when B starts a snapshot across two reliable FIFO channels?',
  controls: [
    control('start', 'B initiates snapshot at tick', 1, 7, 2),
    control('outbound', 'A-to-B transit ticks', 1, 5, 4), control('reverse', 'B-to-A marker transit ticks', 1, 4, 2),
  ],
  run({ start, outbound, reverse }) {
    const sent = 4
    const received = sent + outbound
    const captureA = start + reverse
    const bBalance = received <= start ? 7 : 4
    const aBalance = sent <= captureA ? 3 : 6
    const inFlight = sent <= captureA && received > start ? 3 : 0
    const steps = [
      step(sent, 'A sends three credits', 'A starts with 6 and keeps 3. The transfer travels independently of the marker on the reverse channel.'),
      step(received, 'Transfer reaches B', 'B updates its live balance from 4 to 7.'),
      step(start, 'B records its balance', 'B captures ' + bBalance + ', starts recording inbound messages and sends a marker to A.'),
      step(captureA, 'A records its balance', 'The first marker reaches A. A captures ' + aBalance + ' and sends a marker on A-to-B.'),
      step(captureA + outbound, 'B closes the inbound channel', 'B records ' + inFlight + ' credit(s) received between its local snapshot and the marker.'),
    ].sort((a, b) => a.at - b.at)
    return {
      metrics: [metric('A snapshot credits', aBalance), metric('B snapshot credits', bBalance), metric('In-flight credits', inFlight), metric('Snapshot total', aBalance + bBalance + inFlight)],
      steps,
      takeaway: 'The local balances and recorded channel contents form one consistent cut. Transfers execute before snapshot events at equal ticks.',
    }
  },
}

const sessionRead: Experiment = {
  id: 'monotonic-session-read',
  title: 'Monotonic session reads',
  question: 'A client carries its highest observed version to a lagging replica. Can it read locally within its wait budget?',
  controls: [
    control('token', 'Version already seen', 3, 12, 10), control('replica', 'Follower starting version', 1, 12, 5),
    control('wait', 'Follower wait budget (ticks)', 0, 8, 3),
  ],
  run({ token, replica, wait }) {
    const lag = Math.max(0, token - replica)
    const elapsed = Math.min(lag, wait)
    const local = replica + elapsed
    const fallback = local < token
    const steps = [step(0, 'Present a session token', 'The client requires version ' + token + ' or later. The follower holds ' + replica + '.')]
    for (let tick = 1; tick <= elapsed; tick++) {
      steps.push(step(tick, 'Replicate next version', 'The follower applies version ' + (replica + tick) + '.'))
    }
    steps.push(step(elapsed, fallback ? 'Route to primary' : 'Serve follower read',
      fallback ? 'Version ' + local + ' is behind the session token. The primary returns version 12.' : 'Version ' + local + ' meets the session floor.'))
    return {
      metrics: [metric('Read from', fallback ? 'Primary' : 'Follower'), metric('Returned version', fallback ? 12 : local), metric('Wait ticks', elapsed)],
      steps,
      takeaway: 'The session token sets a floor for this client. The follower applies one version per tick and the primary stays available at version 12.',
    }
  },
}

const suspicion: Experiment = {
  id: 'accrual-failure-detector',
  title: 'Accrual failure detection',
  question: 'How long must a heartbeat be late before an exponential delay model crosses a suspicion threshold?',
  controls: [
    control('pace', 'Baseline beat interval (ticks)', 1, 5, 2), control('silence', 'Ticks until the next beat', 1, 48, 15),
    control('threshold', 'Suspicion threshold (phi)', 1, 4, 2),
  ],
  run({ pace, silence, threshold }) {
    const intervals = [pace, pace * 2, pace, pace, pace]
    const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length
    // For exponential interarrival times, -log10(P[X > t]) = t / (mean * ln(10)).
    const phiAt = (tick: number) => tick / (mean * Math.LN10)
    const crossed = Math.ceil(threshold * mean * Math.LN10)
    const suspected = crossed <= silence
    const steps = [step(0, 'Fit heartbeat history', 'Prior intervals ' + intervals.join(', ') + ' give mean ' + mean.toFixed(1) + ' ticks.')]
    if (suspected) steps.push(step(crossed, 'Mark member suspect', 'Phi reaches ' + phiAt(crossed).toFixed(2) + ' before the heartbeat is processed.'))
    steps.push(step(silence, 'Heartbeat arrives', 'Elapsed-time suspicion peaked at ' + phiAt(silence).toFixed(2) + '. The arrival resets the silence timer.'))
    return {
      metrics: [metric('Peak phi', phiAt(silence).toFixed(2)), metric('Suspicion raised', suspected ? 'Yes' : 'No'), metric('Threshold tick', crossed)],
      steps,
      takeaway: 'Phi measures surprise under the fitted arrival model. This member eventually sends a heartbeat, so any suspicion in the run is a false positive.',
    }
  },
}

const barrier: Experiment = {
  id: 'checkpoint-barrier-alignment',
  title: 'Stream checkpoint barrier alignment',
  question: 'Two input lanes deliver a checkpoint barrier at different times. Which post-barrier records must wait?',
  controls: [
    control('left', 'Left input barrier tick', 1, 8, 2), control('right', 'Right input barrier tick', 1, 8, 6),
    control('rate', 'Records per lane per tick', 1, 4, 2),
  ],
  run({ left, right, rate }) {
    const end = Math.max(left, right)
    let processed = 0
    let queued = 0
    const steps: Result['steps'] = []
    let checkpoint = 0
    for (let tick = 1; tick <= end; tick++) {
      if (tick === end) {
        checkpoint = processed
        steps.push(step(tick, 'Capture aligned checkpoint', 'Both barriers are present. The snapshot contains ' + checkpoint + ' processed records.'))
        processed += queued + 2 * rate
        steps.push(step(tick, 'Resume both inputs', 'Release ' + queued + ' queued records and process both lanes’ current records.'))
      } else {
        const blocked = Number(tick >= left) + Number(tick >= right)
        queued += blocked * rate
        processed += (2 - blocked) * rate
        steps.push(step(tick, blocked ? 'Hold early lane' : 'Process both lanes',
          processed + ' records applied. ' + queued + ' post-barrier records are waiting.'))
      }
    }
    return {
      metrics: [metric('Checkpoint records', checkpoint), metric('Peak queued records', queued), metric('Alignment ticks', Math.abs(left - right)), metric('Total processed', processed)],
      steps,
      takeaway: 'Each lane emits its barrier before its records for that tick. Alignment keeps post-barrier records outside the checkpoint while slower inputs keep progressing.',
    }
  },
}

export const distributed: Experiment[] = [
  quorum, vectors, fencing, causality, gossip, ring, setMerge, merkle, atomicCommit,
  election, snapshot, sessionRead, suspicion, barrier,
]
