import type { Control, Experiment, Result } from './types'

type Steps = Result['steps']

function knob(key: string, label: string, min: number, max: number, initial: number, unit?: string): Control {
  return { key, label, min, max, initial, unit }
}

function report(metrics: Record<string, number | string>, steps: Steps, takeaway: string): Result {
  return { metrics: Object.entries(metrics).map(([label, value]) => ({ label, value })), steps, takeaway }
}

const deficit: Experiment = {
  id: 'deficit-round-robin',
  title: 'Deficit round robin',
  question: 'How much link capacity do two backlogged tenants receive when their packets have different sizes?',
  controls: [knob('weight', 'Tenant B weight', 1, 4, 2), knob('rounds', 'Service rounds', 1, 8, 4)],
  run({ weight, rounds }) {
    const credit = [0, 0]
    const sent = [0, 0]
    const steps: Steps = []
    for (let round = 1; round <= rounds; round++) {
      for (let tenant = 0; tenant < 2; tenant++) {
        const quantum = tenant === 0 ? 2 : 2 * weight
        const packet = tenant === 0 ? 3 : 5
        credit[tenant] += quantum
        const count = Math.floor(credit[tenant] / packet)
        credit[tenant] -= count * packet
        sent[tenant] += count * packet
        steps.push({ at: round, action: tenant === 0 ? 'Serve A' : 'Serve B', detail: `Add ${quantum} KiB credit, send ${count} × ${packet} KiB packets, carry ${credit[tenant]} KiB.` })
      }
    }
    return report({ 'A sent (KiB)': sent[0], 'B sent (KiB)': sent[1], 'Unused credit (KiB)': credit[0] + credit[1] }, steps, 'Only whole packets leave. Credit carried between rounds lets a tenant with large packets eventually use its weighted share.')
  },
}

const packing: Experiment = {
  id: 'first-fit-packing',
  title: 'First-fit container placement',
  question: 'How does sorting containers by size affect the number of hosts needed for the same workload?',
  controls: [knob('capacity', 'Memory per host', 8, 16, 10, 'GiB'), knob('sorted', 'Order by size (0 off, 1 on)', 0, 1, 1)],
  run({ capacity, sorted }) {
    const jobs = [4, 4, 6, 6, 3, 7]
    if (sorted) jobs.sort((a, b) => b - a)
    const free: number[] = []
    const steps: Steps = []
    for (const size of jobs) {
      let host = free.findIndex((space) => space >= size)
      if (host < 0) host = free.push(capacity) - 1
      free[host] -= size
      steps.push({ at: steps.length + 1, action: `Place ${size} GiB on host ${host + 1}`, detail: `Remaining space by host (GiB): ${free.join(', ')}.` })
    }
    return report({ Hosts: free.length, 'Free memory (GiB)': free.reduce((a, b) => a + b, 0), 'Volume lower bound': Math.ceil(30 / capacity) }, steps, 'First fit picks the earliest host with enough memory. Sorting large requests first can reduce fragmentation. Total memory gives a lower bound on hosts.')
  },
}

const deadlines: Experiment = {
  id: 'earliest-deadline-first',
  title: 'Preemptive deadline scheduling',
  question: 'When a short urgent job arrives, can a single CPU still finish every job by its absolute deadline?',
  controls: [knob('urgent', 'Urgent job arrival', 0, 6, 2, 'ticks'), knob('cost', 'Urgent job CPU time', 1, 6, 2, 'ticks')],
  run({ urgent, cost }) {
    const jobs = [
      { name: 'Batch', arrival: 0, remaining: 5, deadline: 10 },
      { name: 'Urgent', arrival: urgent, remaining: cost, deadline: 6 },
      { name: 'Index', arrival: 3, remaining: 2, deadline: 12 },
    ]
    let time = 0
    let misses = 0
    let maxTardiness = 0
    const steps: Steps = []
    while (jobs.some((job) => job.remaining > 0)) {
      const job = jobs.filter((item) => item.arrival <= time && item.remaining > 0).sort((a, b) => a.deadline - b.deadline)[0]
      if (!job) {
        time++
        continue
      }
      job.remaining--
      const start = time++
      if (job.remaining === 0 && time > job.deadline) {
        misses++
        maxTardiness = Math.max(maxTardiness, time - job.deadline)
      }
      steps.push({ at: start, action: `Run ${job.name}`, detail: `Deadline ${job.deadline}. ${job.remaining ? `${job.remaining} CPU ticks remain.` : `Finished at ${time} (${time > job.deadline ? 'late' : 'on time'}).`}` })
    }
    return report({ 'Missed deadlines': misses, 'Maximum tardiness (ticks)': maxTardiness, 'Finish tick': time }, steps, 'At each tick the CPU selects the ready job with the earliest absolute deadline. A late arrival can make its deadline infeasible even with preemption.')
  },
}

const autoscale: Experiment = {
  id: 'autoscaler-stabilization',
  title: 'Autoscaler stabilization',
  question: 'What does waiting for consecutive quiet intervals before removing a replica cost during two demand spikes?',
  controls: [knob('quiet', 'Quiet intervals before scaling down', 1, 5, 2), knob('limit', 'Replica ceiling', 2, 6, 4)],
  run({ quiet, limit }) {
    let replicas = 1
    let quietCount = 0
    let backlog = 0
    let peak = 0
    let replicaTicks = 0
    let changes = 0
    const steps: Steps = []
    for (const arrivals of [2, 10, 11, 4, 1, 1, 10, 2, 0, 0, 0, 0]) {
      const demand = backlog + arrivals
      const active = replicas
      backlog = Math.max(0, demand - 3 * active)
      peak = Math.max(peak, backlog)
      replicaTicks += active
      quietCount = demand <= 3 * (active - 1) ? quietCount + 1 : 0
      if (backlog > 0) replicas = Math.min(limit, active + 1)
      else if (quietCount >= quiet) replicas = Math.max(1, active - 1)
      if (replicas !== active) {
        quietCount = 0
        changes++
      }
      steps.push({ at: steps.length + 1, action: `Serve with ${active} replicas`, detail: `${arrivals} arrivals leave ${backlog} queued. Next interval uses ${replicas} replicas.` })
    }
    return report({ 'Peak backlog': peak, 'Replica intervals': replicaTicks, 'Scaling decisions': changes }, steps, 'Each replica serves three requests per interval. Scale-up and scale-down take effect next interval, and the stabilization window accumulates only while one fewer replica could handle the demand.')
  },
}

const stealing: Experiment = {
  id: 'work-stealing',
  title: 'Work stealing across worker queues',
  question: 'How much earlier can an idle worker finish a skewed batch by taking waiting jobs from its peer?',
  controls: [knob('enabled', 'Steal jobs (0 off, 1 on)', 0, 1, 1), knob('delay', 'Transfer cost per steal', 0, 4, 1, 'ticks')],
  run({ enabled, delay }) {
    const queues = [[5, 4, 3, 2, 2], [1]]
    const available = [0, 0]
    let steals = 0
    const steps: Steps = []
    while (queues.some((q) => q.length)) {
      const candidates = [0, 1].filter((i) => queues[i].length || enabled)
      const worker = candidates.sort((a, b) => available[a] - available[b])[0]
      const time = available[worker]
      const remote = queues[worker].length === 0
      const duration = remote ? queues[1 - worker].pop()! : queues[worker].shift()!
      if (remote) steals++
      available[worker] += duration + (remote ? delay : 0)
      steps.push({ at: time, action: `Worker ${worker + 1} ${remote ? 'steals' : 'starts'} a job`, detail: `${duration} CPU ticks and ${remote ? delay : 0} transfer ticks. Finishes at tick ${available[worker]}.` })
    }
    return report({ 'Batch finish (ticks)': Math.max(...available), Steals: steals, 'Transfer ticks': steals * delay }, steps, 'Workers consume the front of their own queue and steal from the back of a peer. A transfer occupies the thief before it can run the job.')
  },
}

const shedding: Experiment = {
  id: 'deadline-admission',
  title: 'Deadline-aware admission',
  question: 'Which requests should a FIFO server admit when every admitted request must finish within a latency budget?',
  controls: [knob('budget', 'Latency budget', 2, 12, 6, 'ticks'), knob('cost', 'CPU per request', 1, 4, 2, 'ticks')],
  run({ budget, cost }) {
    let freeAt = 0
    let accepted = 0
    let worst = 0
    const steps: Steps = []
    for (const arrival of [0, 0, 0, 1, 2, 2, 3, 8]) {
      const finish = Math.max(arrival, freeAt) + cost
      const latency = finish - arrival
      const admit = latency <= budget
      if (admit) {
        accepted++
        freeAt = finish
        worst = Math.max(worst, latency)
      }
      steps.push({ at: arrival, action: admit ? 'Admit request' : 'Shed request', detail: `Predicted completion at ${finish} gives ${latency} ticks of latency against a ${budget}-tick budget.` })
    }
    return report({ Admitted: accepted, Shed: steps.length - accepted, 'Worst admitted latency': worst }, steps, 'Rejections consume no CPU in this deterministic model. FIFO completion predictions assume identical known service times.')
  },
}

const bucket: Experiment = {
  id: 'token-bucket',
  title: 'Token-bucket rate limiting',
  question: 'How does bucket depth interact with the refill rate when a service sees bursts of requests?',
  controls: [knob('depth', 'Bucket depth', 1, 10, 5, 'tokens'), knob('refill', 'Refill per tick', 1, 4, 2, 'tokens')],
  run({ depth, refill }) {
    let tokens = depth
    let served = 0
    let rejected = 0
    const steps: Steps = []
    for (const demand of [7, 2, 0, 0, 6, 3]) {
      tokens = Math.min(depth, tokens + refill)
      const grant = Math.min(tokens, demand)
      tokens -= grant
      served += grant
      rejected += demand - grant
      steps.push({ at: steps.length, action: `Admit ${grant} of ${demand}`, detail: `${demand - grant} requests rate-limited. ${tokens} tokens remain until the next tick.` })
    }
    return report({ Admitted: served, 'Rate-limited': rejected, 'Ending tokens': tokens }, steps, 'The bucket starts full. Idle ticks accumulate tokens up to the depth limit. Each accepted request spends one token, and excess requests leave immediately.')
  },
}

const criticalPath: Experiment = {
  id: 'pipeline-critical-path',
  title: 'Critical-path analysis',
  question: 'Which stage determines the finish of a dependency graph when independent jobs can run in parallel?',
  controls: [knob('test', 'Test duration', 1, 8, 4, 'ticks'), knob('bundle', 'Bundle duration', 1, 8, 3, 'ticks')],
  run({ test, bundle }) {
    const jobs = [
      { name: 'Prepare', length: 2, needs: [] as number[] },
      { name: 'Test', length: test, needs: [0] },
      { name: 'Bundle', length: bundle, needs: [0] },
      { name: 'Sign', length: 1, needs: [2] },
      { name: 'Release', length: 1, needs: [1, 3] },
    ]
    const starts: number[] = []
    const ends: number[] = []
    for (const job of jobs) {
      const start = Math.max(0, ...job.needs.map((dep) => ends[dep]))
      starts.push(start)
      ends.push(start + job.length)
    }
    const finish = ends[ends.length - 1]
    const latestStart = new Array<number>(jobs.length)
    for (let i = jobs.length - 1; i >= 0; i--) {
      const childStarts = jobs.flatMap((job, j) => job.needs.includes(i) ? [latestStart[j]] : [])
      latestStart[i] = (childStarts.length ? Math.min(...childStarts) : finish) - jobs[i].length
    }
    const steps = jobs.map((job, i) => ({
      at: starts[i],
      action: job.name,
      detail: `Runs from ${starts[i]} to ${ends[i]}. Latest safe start is ${latestStart[i]} (${latestStart[i] - starts[i]} ticks slack).`,
    })).sort((a, b) => a.at - b.at)
    return report({ 'Finish tick': finish, 'Test slack': latestStart[1] - starts[1], 'Bundle slack': latestStart[2] - starts[2] }, steps, 'Forward traversal gives earliest starts. Backward traversal gives the latest starts that preserve release time. Stages with zero slack lie on a critical path, assuming unlimited workers.')
  },
}

const priority: Experiment = {
  id: 'priority-inheritance',
  title: 'Priority inheritance on a mutex',
  question: 'How long does a high-priority task wait when a medium-priority task can preempt the lock holder?',
  controls: [knob('inherit', 'Inherit priority (0 off, 1 on)', 0, 1, 1), knob('medium', 'Medium task CPU time', 1, 8, 4, 'ticks')],
  run({ inherit, medium }) {
    let lowLeft = 3
    let mediumLeft = medium
    let highFinished = 0
    let released = 0
    const steps: Steps = []
    for (let time = 0; lowLeft || mediumLeft || !highFinished; time++) {
      if (time === 1) steps.push({ at: time, action: 'High requests the mutex', detail: 'Medium also becomes ready. Low holds the mutex until it finishes its critical section.' })
      if (lowLeft && (time === 0 || inherit || mediumLeft === 0)) {
        lowLeft--
        if (!lowLeft) released = time + 1
        steps.push({ at: time, action: 'Run Low', detail: lowLeft ? `${lowLeft} ticks of protected work remain.` : `Release mutex at ${released}.` })
      } else if (released && !highFinished) {
        highFinished = time + 1
        steps.push({ at: time, action: 'Run High', detail: `Acquire the mutex and complete at tick ${highFinished}.` })
      } else {
        mediumLeft--
        steps.push({ at: time, action: 'Run Medium', detail: `${mediumLeft} ticks of independent work remain.` })
      }
    }
    return report({ 'High lock wait (ticks)': released - 1, 'High completes at': highFinished, 'CPU ticks': 4 + medium }, steps, 'Low owns the mutex from tick zero. Priority inheritance lets it temporarily run at High’s priority while High is blocked, so Medium cannot extend the lock wait.')
  },
}

const batching: Experiment = {
  id: 'microbatch-coalescing',
  title: 'Size-or-time microbatching',
  question: 'How does a batching deadline trade request wait time for fewer downstream calls?',
  controls: [knob('size', 'Maximum batch size', 1, 6, 3), knob('window', 'Maximum wait', 1, 8, 3, 'ticks')],
  run({ size, window }) {
    let queue: number[] = []
    let maxWait = 0
    let totalWait = 0
    const steps: Steps = []
    function flush(at: number, cause: string) {
      const ages = queue.map((arrival) => at - arrival)
      totalWait += ages.reduce((sum, wait) => sum + wait, 0)
      maxWait = Math.max(maxWait, ...ages)
      steps.push({ at, action: `Flush ${queue.length} requests`, detail: `${cause}. Individual waits in ticks: ${ages.join(', ')}.` })
      queue = []
    }
    const arrivals = [0, 1, 1, 4, 8, 8, 9, 13]
    for (const arrival of arrivals) {
      if (queue.length && queue[0] + window <= arrival) flush(queue[0] + window, 'Oldest request reached its deadline')
      queue.push(arrival)
      if (queue.length === size) flush(arrival, 'Batch reached its size limit')
    }
    if (queue.length) flush(queue[0] + window, 'Oldest request reached its deadline')
    return report({ 'Downstream calls': steps.length, 'Maximum wait (ticks)': maxWait, 'Mean wait (ticks)': totalWait / arrivals.length }, steps, 'The first pending arrival starts the timer. A timer expiring exactly when a new request arrives flushes first. Downstream processing time is excluded.')
  },
}

const resourceFairness: Experiment = {
  id: 'dominant-resource-fairness',
  title: 'Dominant resource fairness',
  question: 'How does an allocator distribute CPU-heavy and memory-heavy tasks when one resource becomes scarce?',
  controls: [knob('cpu', 'Cluster CPU', 4, 20, 12, 'cores'), knob('memory', 'Cluster memory', 4, 20, 12, 'GiB')],
  run({ cpu, memory }) {
    const requests = [{ name: 'Compute', cpu: 3, memory: 1, count: 0 }, { name: 'Cache', cpu: 1, memory: 3, count: 0 }]
    let freeCpu = cpu
    let freeMemory = memory
    const steps: Steps = []
    const share = (tenant: typeof requests[number]) => Math.max(tenant.cpu * tenant.count / cpu, tenant.memory * tenant.count / memory)
    while (true) {
      const next = requests.filter((tenant) => tenant.cpu <= freeCpu && tenant.memory <= freeMemory).sort((a, b) => share(a) - share(b))[0]
      if (!next) break
      const before = share(next)
      next.count++
      freeCpu -= next.cpu
      freeMemory -= next.memory
      steps.push({ at: steps.length + 1, action: `Allocate to ${next.name}`, detail: `Dominant share ${Math.round(before * 100)}% → ${Math.round(share(next) * 100)}%. Free: ${freeCpu} cores, ${freeMemory} GiB.` })
    }
    return report({ 'Compute tasks': requests[0].count, 'Cache tasks': requests[1].count, 'Free CPU cores': freeCpu, 'Free GiB': freeMemory }, steps, 'Of the tenants whose next indivisible task fits, choose the one with the smallest maximum share of any resource. Equal shares favor Compute. Both tenants have an unlimited backlog.')
  },
}

const backfill: Experiment = {
  id: 'reservation-backfill',
  title: 'Reservation-safe backfilling',
  question: 'Can small jobs use two idle nodes while a four-node gang job waits for the rest of the cluster?',
  controls: [knob('reserve', 'Other two nodes release at', 2, 10, 6, 'ticks'), knob('duration', 'Two-node candidate duration', 1, 8, 4, 'ticks')],
  run({ reserve, duration }) {
    // Reservations occupy half-open intervals. Starts and finishes may share a tick.
    const idleAt = [0, 0]
    let admitted = 0
    let used = 0
    const steps: Steps = []
    const candidates = [{ name: 'Compile', nodes: 2, length: duration }, { name: 'Inspect', nodes: 1, length: 2 }, { name: 'Index', nodes: 1, length: 3 }]
    for (const [i, job] of candidates.entries()) {
      const choices = [0, 1].sort((a, b) => idleAt[a] - idleAt[b]).slice(0, job.nodes)
      const start = Math.max(...choices.map((node) => idleAt[node]))
      const finish = start + job.length
      const fits = finish <= reserve
      if (fits) {
        for (const node of choices) idleAt[node] = finish
        used += job.length * job.nodes
        admitted++
      }
      steps.push({ at: i + 1, action: `${fits ? 'Book' : 'Defer'} ${job.name}`, detail: `Candidate occupies ${job.nodes} nodes from tick ${start} to ${finish}. All four nodes are reserved at tick ${reserve}.` })
    }
    return report({ 'Backfilled jobs': admitted, 'Recovered node-ticks': used, 'Gang starts at tick': reserve }, steps, 'The trace shows booking decisions in queue order. A job can run in the idle window only if all its nodes are free again by the gang reservation.')
  },
}

const congestion: Experiment = {
  id: 'adaptive-concurrency',
  title: 'AIMD concurrency control',
  question: 'How does additive increase and multiplicative decrease react when the downstream concurrency limit changes?',
  controls: [knob('growth', 'Additive increase per healthy round', 1, 4, 2), knob('capacity', 'Downstream limit after round 4', 2, 10, 4, 'requests')],
  run({ growth, capacity }) {
    let window = 2
    let successes = 0
    let rejected = 0
    const steps: Steps = []
    for (let round = 1; round <= 10; round++) {
      const limit = round <= 4 ? 6 : capacity
      const completed = Math.min(window, limit)
      const lost = window - completed
      successes += completed
      rejected += lost
      const next = lost ? Math.max(1, Math.floor(window / 2)) : window + growth
      steps.push({ at: round, action: lost ? 'Halve the window' : 'Increase the window', detail: `Offered ${window} concurrent requests to ${limit} slots. ${completed} completed, ${lost} rejected. Next window: ${next}.` })
      window = next
    }
    return report({ Completed: successes, Rejected: rejected, 'Next concurrency': window }, steps, 'Each round sends one full window and waits for feedback. A single overload signal halves concurrency. Successful rounds grow it by a fixed increment.')
  },
}

const rollingUpdate: Experiment = {
  id: 'rolling-update-capacity',
  title: 'Rolling update capacity budgets',
  question: 'Can a four-replica service roll to its next version within both its surge and availability budgets?',
  controls: [knob('surge', 'Extra replica slots', 0, 3, 1), knob('unavailable', 'Allowed unavailable replicas', 0, 3, 0)],
  run({ surge, unavailable }) {
    const desired = 4
    let old = desired
    let ready = 0
    let pending: number[] = []
    let lowestReady = desired
    let peakSlots = desired
    const steps: Steps = []
    for (let tick = 0; ready < desired; tick++) {
      ready += pending.filter((readyAt) => readyAt === tick).length
      pending = pending.filter((readyAt) => readyAt > tick)
      const stop = Math.min(old, Math.max(0, old + ready - (desired - unavailable)))
      old -= stop
      const slots = desired + surge - old - ready - pending.length
      const start = Math.min(slots, desired - ready - pending.length)
      for (let i = 0; i < start; i++) pending.push(tick + 2)
      lowestReady = Math.min(lowestReady, old + ready)
      peakSlots = Math.max(peakSlots, old + ready + pending.length)
      const stalled = !start && !stop && !pending.length && ready < desired
      steps.push({ at: tick, action: stalled ? 'Rollout stalled' : `Stop ${stop} old, start ${start} new`, detail: `${old} old and ${ready} new replicas ready. ${pending.length} new replicas warming up.` })
      if (stalled) break
    }
    return report({ Outcome: ready === desired ? 'Complete' : 'Stalled', 'Lowest ready replicas': lowestReady, 'Peak slots': peakSlots, 'Final tick': steps[steps.length - 1].at }, steps, 'New replicas need two ticks to become ready. The controller stops old replicas within the availability budget, then uses vacant slots. With both budgets at zero it cannot make its first move.')
  },
}

export const scheduling: Experiment[] = [
  deficit, packing, deadlines, autoscale, stealing, shedding, bucket, criticalPath,
  priority, batching, resourceFairness, backfill, congestion, rollingUpdate,
]
