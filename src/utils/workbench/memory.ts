import type { Experiment } from './types.ts'
import { control, trace } from './model.ts'

const pageWalk: Experiment = {
  id: 'two-level-page-walk', title: 'Two-level address translation',
  question: 'Translate an eight-bit virtual address using 16-byte pages. Where does a read or write stop when a mapping is missing or read-only?',
  controls: [control('address', 'Virtual byte address', 0, 255, 93), control('write', 'Access (0 read, 1 write)', 0, 1, 1)],
  run({ address, write }) {
    const log = trace()
    const directory = address >>> 6
    const leaf = (address >>> 4) & 3
    const offset = address & 15
    const tables: (number[] | null)[] = [[2, 0, -1, 3], [7, 5, 9, -1], null, [4, -1, 1, 6]]
    const table = tables[directory]
    let fault = 'None'
    let physical: string | number = 'Unavailable'
    log.record('Read directory', `Directory index ${directory}, table index ${leaf}, byte offset ${offset}.`)
    if (!table) fault = 'Absent directory'
    else {
      const frame = table[leaf]
      log.record('Read page-table entry', frame < 0 ? 'The leaf has no mapping.' : `Frame ${frame}. Leaf index 1 is read-only in each table.`)
      if (frame < 0) fault = 'Absent page'
      else if (write && leaf === 1) fault = 'Write protection'
      else physical = frame * 16 + offset
    }
    log.record(fault === 'None' ? 'Translate address' : 'Raise fault', fault === 'None' ? `Use physical byte address ${physical}.` : fault)
    return log.finish({ 'Physical address': physical, Fault: fault, 'Page-table reads': table ? 2 : 1 }, 'Directory and table indexes select a physical frame. Translation preserves the byte offset and enforces the leaf’s write permission.')
  },
}

const tlb: Experiment = {
  id: 'address-space-tlb', title: 'Address-space tagged TLBs',
  question: 'Two processes switch between the same virtual page numbers. Compare context-switch flushes with address-space tags in an LRU translation cache.',
  controls: [control('capacity', 'TLB entries', 1, 6, 4), control('tagged', 'Keep tagged entries across switches (0 off, 1 on)', 0, 1, 1)],
  run({ capacity, tagged }) {
    const log = trace()
    const accesses: [string, number][] = [['A', 0], ['A', 1], ['B', 0], ['B', 1], ['A', 0], ['A', 1], ['B', 0], ['B', 1]]
    const cache = new Map<string, number>()
    let lastProcess = 'A'
    let hits = 0
    let flushes = 0
    for (const [process, page] of accesses) {
      if (!tagged && process !== lastProcess) {
        cache.clear()
        flushes++
        log.record('Flush on context switch', `Switching from ${lastProcess} to ${process} invalidates the untagged entries.`)
      }
      const key = tagged ? process + '/' + page : String(page)
      const cached = cache.get(key)
      const frame = cached ?? (process === 'A' ? 2 : 8) + page
      if (cached !== undefined) {
        hits++
        cache.delete(key)
      } else if (cache.size === capacity) cache.delete(cache.keys().next().value!)
      cache.set(key, frame)
      log.record(cached === undefined ? 'Walk page table' : 'Hit translation', `Process ${process} page ${page} maps to frame ${frame}. LRU order: ${Array.from(cache.keys()).join(', ')}.`)
      lastProcess = process
    }
    return log.finish({ 'TLB hits': hits, 'Page walks': accesses.length - hits, 'Context-switch flushes': flushes }, 'A tag is part of the lookup key, so the same page number can refer to different frames. Capacity evictions can still remove reusable entries.')
  },
}

const clock: Experiment = {
  id: 'clock-page-replacement', title: 'CLOCK page replacement',
  question: 'Trace page faults and second chances as a circular hand examines the reference bits of resident pages.',
  controls: [control('frames', 'Physical frames', 2, 5, 3), control('hot', 'Extra touches of page 0 before pressure', 0, 2, 1)],
  run({ frames, hot }) {
    const log = trace()
    const slots: { page: number; referenced: boolean }[] = []
    let hand = 0
    let faults = 0
    let clears = 0
    const accesses = [0, 1, 2, 3, ...Array<number>(hot).fill(0), 1, 4, 0, 1, 2, 3, 4]
    for (const page of accesses) {
      const present = slots.find(slot => slot.page === page)
      if (present) {
        present.referenced = true
        log.record('Reference resident page', `Page ${page} keeps its reference bit set.`)
        continue
      }
      faults++
      while (slots[hand]?.referenced) {
        slots[hand].referenced = false
        log.record('Grant second chance', `Clear page ${slots[hand].page} in frame ${hand} and advance the hand.`)
        clears++
        hand = (hand + 1) % frames
      }
      const old = slots[hand]?.page
      slots[hand] = { page, referenced: true }
      log.record('Resolve fault', `Install page ${page} in frame ${hand}${old === undefined ? ' (empty)' : ', evicting page ' + old}.`)
      hand = (hand + 1) % frames
    }
    return log.finish({ 'Page faults': faults, Hits: accesses.length - faults, 'Bits cleared': clears }, 'Hits set reference bits. On a fault, the hand clears recently referenced frames until it finds an empty frame or one with a clear bit.')
  },
}

const workingSet: Experiment = {
  id: 'working-set-demand', title: 'Working-set demand',
  question: 'A process moves from a two-page loop into a wider scan. How often does its recent distinct-page demand exceed its frame budget?',
  controls: [control('window', 'Window length in references', 1, 8, 5), control('budget', 'Frame budget', 1, 6, 3)],
  run({ window, budget }) {
    const log = trace()
    const accesses = [0, 1, 0, 1, 0, 2, 3, 4, 5, 6, 2, 3, 2, 3, 2]
    let peak = 0
    let pressure = 0
    for (const [i, page] of accesses.entries()) {
      const recent = new Set(accesses.slice(Math.max(0, i + 1 - window), i + 1))
      peak = Math.max(peak, recent.size)
      if (recent.size > budget) pressure++
      log.record(recent.size > budget ? 'Demand exceeds budget' : 'Demand fits budget', `After page ${page}, recent pages are ${Array.from(recent).join(', ')}. Demand is ${recent.size} frames.`)
    }
    return log.finish({ 'Peak demand (frames)': peak, 'Over-budget references': pressure, 'References observed': accesses.length }, 'The working set counts distinct pages in the trailing reference window. It estimates residency demand independently of a replacement policy.')
  },
}

const cow: Experiment = {
  id: 'fork-copy-on-write', title: 'Fork and copy-on-write',
  question: 'A fork initially shares four pages. Let the child write a prefix, then have the parent update one page. Which writes need a physical copy?',
  controls: [control('writes', 'Distinct child pages written', 0, 4, 2), control('parentPage', 'Parent page to update', 0, 3, 1)],
  run({ writes, parentPage }) {
    const log = trace()
    const parent = [0, 1, 2, 3]
    const child = [...parent]
    const frames = parent.map(() => ({ refs: 2, value: 0 }))
    log.record('Fork process', 'The parent and child map the same four frames, each with two references.')
    function change(mapping: number[], page: number, value: number, owner: string) {
      const old = mapping[page]
      if (frames[old].refs > 1) {
        frames[old].refs--
        mapping[page] = frames.length
        frames.push({ refs: 1, value: frames[old].value })
        log.record('Copy shared page', `${owner} page ${page} moves from shared frame ${old} to private frame ${mapping[page]}.`)
      } else log.record('Reuse exclusive frame', `${owner} is the sole owner of frame ${old}.`)
      frames[mapping[page]].value = value
    }
    for (let page = 0; page < writes; page++) change(child, page, 1, 'Child')
    change(parent, parentPage, 2, 'Parent')
    return log.finish({ 'Copies made': frames.length - 4, 'Physical frames': frames.length, 'Parent value': frames[parent[parentPage]].value, 'Child value at same page': frames[child[parentPage]].value }, 'A write to a shared frame first makes a private copy. Exclusive ownership allows the same frame to be written directly.')
  },
}

const buddy: Experiment = {
  id: 'buddy-block-allocation', title: 'Buddy allocation and merging',
  question: 'Start with 32 pages. Allocate two buffers, release the first, and see whether the next power-of-two allocation can use the resulting free blocks.',
  controls: [control('first', 'First request (pages)', 1, 16, 7), control('release', 'Also free second buffer (0 off, 1 on)', 0, 1, 0), control('next', 'Final request (pages)', 1, 32, 18)],
  run({ first, release, next }) {
    const log = trace()
    const free = Array.from({ length: 6 }, () => new Set<number>())
    free[5].add(0)
    function allocate(pages: number) {
      const order = Math.ceil(Math.log2(pages))
      let source = order
      while (source < free.length && free[source].size === 0) source++
      if (source === free.length) {
        log.record('Reject allocation', `No free aligned block fits ${pages} pages.`)
        return null
      }
      const start = Math.min(...free[source])
      free[source].delete(start)
      while (source > order) {
        source--
        free[source].add(start + 2 ** source)
        log.record('Split block', `Keep the left ${2 ** source} pages at ${start}. Add the right buddy to order ${source}.`)
      }
      log.record('Allocate block', `Request ${pages} takes ${2 ** order} pages at ${start}.`)
      return { start, order }
    }
    function relinquish(block: { start: number; order: number }) {
      let { start, order } = block
      log.record('Free block', `Return block at ${start}, order ${order}.`)
      while (free[order].delete(start ^ (2 ** order))) {
        start = Math.min(start, start ^ (2 ** order))
        order++
        log.record('Merge buddy pair', `Coalesce to ${2 ** order} aligned pages at ${start}.`)
      }
      free[order].add(start)
    }
    const a = allocate(first)!
    const b = allocate(8)!
    relinquish(a)
    if (release) relinquish(b)
    const final = allocate(next)
    return log.finish({ 'Final block size': final ? 2 ** final.order : 0, 'Final internal waste': final ? 2 ** final.order - next : 0, 'Free pages': free.reduce((sum, blocks, order) => sum + blocks.size * (2 ** order), 0) }, 'Requests round up to powers of two. Free buddies coalesce only when they have equal order and the matching aligned address.')
  },
}

const slabs: Experiment = {
  id: 'slab-class-reuse', title: 'Slab size-class reuse',
  question: 'Two 64-byte slabs initially hold sixteen eight-byte objects. After freeing most of them, can the allocator recycle a whole slab for larger objects?',
  controls: [control('kept', 'Small objects kept alive', 1, 8, 4), control('spread', 'Distribute survivors across slabs (0 off, 1 on)', 0, 1, 0), control('large', '16-byte objects requested', 1, 8, 4)],
  run({ kept, spread, large }) {
    const log = trace()
    const live = [0, 0]
    for (let i = 0; i < kept; i++) live[spread ? i % 2 : 0]++
    const empty = live.filter(n => n === 0).length
    live.forEach((count, i) => {
      log.record(count ? 'Keep size class' : 'Release empty slab', `Slab ${i} holds ${count} small objects. ${8 - count} small slots are free.`)
    })
    const admitted = Math.min(large, 4 * empty)
    log.record('Allocate large objects', `${empty} whole slabs can switch to 16-byte slots, serving ${admitted} of ${large} allocations.`)
    return log.finish({ 'Large objects allocated': admitted, 'Large allocations denied': large - admitted, 'Free bytes in occupied small slabs': live.filter(n => n > 0).reduce((sum, n) => sum + (8 - n) * 8, 0) }, 'A partially occupied slab stays in its size class. Free slots there can serve other small allocations while larger requests require an empty slab.')
  },
}

const heap: Experiment = {
  id: 'first-fit-coalescing', title: 'First-fit heap coalescing',
  question: 'Free three adjacent eight-byte blocks in a forty-byte heap. How does coalescing affect a subsequent first-fit allocation?',
  controls: [control('coalesce', 'Coalesce adjacent holes (0 off, 1 on)', 0, 1, 1), control('bytes', 'New allocation (bytes)', 1, 32, 18)],
  run({ coalesce, bytes }) {
    const log = trace()
    const chunks = Array.from({ length: 5 }, (_, i) => ({ start: i * 8, size: 8, free: false }))
    for (const start of [16, 8, 24]) {
      chunks.find(chunk => chunk.start === start)!.free = true
      if (coalesce) {
        for (let i = 0; i + 1 < chunks.length;) {
          if (chunks[i].free && chunks[i + 1].free) chunks[i].size += chunks.splice(i + 1, 1)[0].size
          else i++
        }
      }
      log.record('Free block at ' + start, 'Current hole sizes: ' + chunks.filter(chunk => chunk.free).map(chunk => chunk.size).join(', ') + ' bytes.')
    }
    const holes = chunks.filter(chunk => chunk.free)
    const target = holes.find(chunk => chunk.size >= bytes)
    const remainder = target ? target.size - bytes : 0
    log.record(target ? 'Allocate first fit' : 'Allocation fails', target ? `Use address ${target.start} and leave ${remainder} bytes in that hole.` : `No individual hole can hold ${bytes} bytes.`)
    return log.finish({ 'Allocated bytes': target ? bytes : 0, 'Largest hole before allocation': Math.max(...holes.map(hole => hole.size)), 'Total free bytes after': 24 - (target ? bytes : 0) }, 'Coalescing joins adjacent address ranges on free. First fit needs one contiguous range at least as large as the request.')
  },
}

const numa: Experiment = {
  id: 'numa-first-touch', title: 'NUMA first-touch placement',
  question: 'Eight pages span two workers. Change which worker first touches each page, then move the work partition to see which accesses cross NUMA nodes.',
  controls: [control('parallel', 'Initialize by owner (0 node 0 alone, 1 parallel)', 0, 1, 1), control('shift', 'Rotate work assignment by pages', 0, 7, 1)],
  run({ parallel, shift }) {
    const log = trace()
    let local = 0
    const placement = Array.from({ length: 8 }, (_, p) => parallel ? Math.floor(p / 4) : 0)
    log.record('First-touch page faults', 'Physical nodes assigned to pages 0–7: ' + placement.join(', ') + '.')
    for (const [page, home] of placement.entries()) {
      const worker = Math.floor(((page + shift) % 8) / 4)
      if (worker === home) local++
      log.record(worker === home ? 'Local read' : 'Remote read', `Worker on node ${worker} reads page ${page} allocated on node ${home}.`)
    }
    return log.finish({ 'Local reads': local, 'Remote reads': placement.length - local, 'Pages on node 1': placement.filter(node => node === 1).length }, 'The page stays on the NUMA node of its first writer throughout this trace. Later changes in work ownership can turn local reads into remote reads.')
  },
}

const minorGC: Experiment = {
  id: 'generational-write-barrier', title: 'Generational write barriers',
  question: 'A tenured object stores a reference into the nursery. Which young objects survive a minor collection that scans roots and remembered old objects?',
  controls: [control('target', 'Old object points to (0 none, 1 A, 2 B)', 0, 2, 1), control('barrier', 'Remember old-to-young stores (0 off, 1 on)', 0, 1, 1)],
  run({ target, barrier }) {
    const log = trace()
    const oldEdge = ['', 'A', 'B'][target]
    const remembered = Boolean(target && barrier)
    const youngEdges: Record<string, string[]> = { A: ['B'], B: [], C: [], D: [] }
    log.record('Store old-to-young edge', oldEdge ? `Tenured O → ${oldEdge}. ${remembered ? 'Record O for the minor collection.' : 'Remembered set stays empty.'}` : 'O contains no nursery reference.')
    const pending = ['C']
    if (remembered) pending.push(oldEdge)
    const marked = new Set<string>()
    while (pending.length) {
      const current = pending.pop()!
      if (marked.has(current)) continue
      marked.add(current)
      pending.push(...youngEdges[current])
      log.record('Trace nursery object ' + current, `Follow references [${youngEdges[current].join(', ')}].`)
    }
    const reachable = ['C', ...(target === 1 ? ['A', 'B'] : target === 2 ? ['B'] : [])]
    const lost = reachable.filter(id => !marked.has(id))
    log.record('Sweep nursery', 'Retain ' + Array.from(marked).sort().join(', ') + '. Reachable objects missed: ' + (lost.join(', ') || 'none') + '.')
    return log.finish({ 'Young survivors': marked.size, 'Young reclaimed': 4 - marked.size, 'Reachable objects lost': lost.length }, 'A minor collection skips the tenured heap except for remembered edges. Omitting the barrier demonstrates the reachable young objects that such a collection can reclaim incorrectly.')
  },
}

const compact: Experiment = {
  id: 'mark-compact-forwarding', title: 'Mark-compact pointer repair',
  question: 'Trace a heap containing cycles and dead objects. Compute forwarding addresses, repair roots and object references, and slide survivors into a contiguous prefix.',
  controls: [control('rootE', 'Also root object E (0 off, 1 on)', 0, 1, 0), control('deadBytes', 'Size of unreferenced object C (bytes)', 1, 8, 4)],
  run({ rootE, deadBytes }) {
    const log = trace()
    const objects = [
      { id: 'A', size: 3, refs: ['D'] }, { id: 'B', size: 2, refs: [] },
      { id: 'C', size: deadBytes, refs: [] }, { id: 'D', size: 4, refs: ['A'] },
      { id: 'E', size: 2, refs: ['B'] },
    ]
    const marked = new Set<string>()
    const roots = rootE ? ['A', 'E'] : ['A']
    const pending = [...roots]
    while (pending.length) {
      const id = pending.pop()!
      if (marked.has(id)) continue
      marked.add(id)
      const object = objects.find(obj => obj.id === id)!
      pending.push(...object.refs)
      log.record('Mark ' + id, `Trace outgoing references [${object.refs.join(', ')}].`)
    }
    let oldAddress = 0
    let packed = 0
    let moved = 0
    const old = new Map<string, number>()
    const forwarding = new Map<string, number>()
    for (const obj of objects) {
      old.set(obj.id, oldAddress)
      if (marked.has(obj.id)) {
        forwarding.set(obj.id, packed)
        if (oldAddress !== packed) moved++
        log.record('Assign forwarding address', `${obj.id} starts at ${oldAddress} and will occupy [${packed}, ${packed + obj.size}).`)
        packed += obj.size
      }
      oldAddress += obj.size
    }
    let changedRoots = 0
    for (const id of roots) {
      if (old.get(id) !== forwarding.get(id)) changedRoots++
      log.record('Repair root', `The root of ${id} uses its forwarded address ${forwarding.get(id)}.`)
    }
    let rewrites = 0
    for (const obj of objects.filter(obj => marked.has(obj.id))) {
      for (const ref of obj.refs) {
        if (old.get(ref) !== forwarding.get(ref)) rewrites++
        log.record('Repair reference', `${obj.id} → ${ref} now uses byte address ${forwarding.get(ref)}.`)
      }
    }
    log.record('Slide live objects', `Live prefix spans [0, ${packed}). The remaining ${oldAddress - packed} bytes form a single hole.`)
    return log.finish({ 'Live bytes': packed, 'Free bytes': oldAddress - packed, 'Moved objects': moved, 'Changed heap references': rewrites, 'Changed roots': changedRoots }, 'Marking follows cyclic references once. Forwarding addresses allow all live references to be updated before moving any bytes.')
  },
}

const copying: Experiment = {
  id: 'cheney-semispace', title: 'Cheney copying collection',
  question: 'Evacuate a cyclic graph into a reserved semispace. Can roots and shared children be forwarded without copying an object twice?',
  controls: [control('fanout', 'Children of root', 1, 5, 3), control('capacity', 'Destination slots', 2, 8, 5)],
  run({ fanout, capacity }) {
    const log = trace()
    const children = Array.from({ length: fanout }, (_, i) => 'C' + i)
    const copied: string[] = []
    const forwarding = new Map<string, number>()
    let reused = 0
    function forward(id: string) {
      if (forwarding.has(id)) {
        reused++
        log.record('Follow forwarding pointer', `${id} already occupies slot ${forwarding.get(id)}.`)
        return true
      }
      if (copied.length === capacity) {
        log.record('Destination exhausted', `Cannot evacuate ${id}. Discard this attempted copy and retain the original space.`)
        return false
      }
      forwarding.set(id, copied.length)
      log.record('Copy object ' + id, `Allocate destination slot ${copied.length} and install a forwarding entry.`)
      copied.push(id)
      return true
    }
    forward('Root')
    let success = true
    for (let scan = 0; scan < copied.length && success; scan++) {
      const obj = copied[scan]
      const edges = obj === 'Root' ? children : obj === 'Shared' ? ['Root'] : ['Shared']
      log.record('Scan slot ' + scan, `Forward children [${edges.join(', ')}] of ${obj}.`)
      for (const edge of edges) {
        if (!forward(edge)) { success = false; break }
      }
    }
    return log.finish({ 'Active space': success ? 'Destination' : 'Original', 'Objects copied during attempt': copied.length, 'Reused forwarding pointers': reused }, 'The destination doubles as a breadth-first queue. This bounded model keeps forwarding metadata separate and publishes the new space only after every live edge is resolved.')
  },
}

const cache: Experiment = {
  id: 'cache-set-associativity', title: 'Set-associative cache conflicts',
  question: 'Repeat a strided four-line loop in a twelve-line cache. Compare direct mapping with multi-way sets using LRU replacement within each set.',
  controls: [control('ways', 'Ways per set', 1, 4, 1), control('stride', 'Stride in cache lines', 1, 12, 4)],
  run({ ways, stride }) {
    const log = trace()
    const sets = Array.from({ length: 12 / ways }, () => [] as number[])
    let hits = 0
    let evictions = 0
    for (let i = 0; i < 12; i++) {
      const line = i % 4 * stride
      const index = line % sets.length
      const set = sets[index]
      const present = set.indexOf(line)
      let evicted: number | undefined
      if (present >= 0) {
        hits++
        set.splice(present, 1)
      } else if (set.length === ways) {
        evicted = set.shift()
        evictions++
      }
      set.push(line)
      log.record(present >= 0 ? 'Cache hit' : 'Cache miss', `Line ${line} maps to set ${index}.${evicted === undefined ? '' : ' Evict line ' + evicted + '.'} LRU to MRU: ${set.join(', ')}.`)
    }
    return log.finish({ Hits: hits, Misses: 12 - hits, Evictions: evictions, 'Cache sets': sets.length }, 'Only lines in the same set compete for its ways. Increasing associativity reduces the number of sets in this fixed-capacity cache.')
  },
}

export const memory: Experiment[] = [
  pageWalk, tlb, clock, workingSet, cow, buddy, slabs, heap, numa, minorGC, compact, copying, cache,
]
