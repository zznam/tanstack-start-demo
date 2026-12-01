import { control, trace } from './model.ts'
import type { Experiment } from './types.ts'

const round = (value: number) => Number(value.toFixed(3))

const cascade: Experiment = {
  id: 'cascade-layer-resolution', title: 'Cascade layer resolution',
  question: 'Three matching author rules choose one text color. What changes when a rule moves between layers or gains ID specificity?',
  controls: [control('layer', 'Blue rule layer (0 base, 1 theme, 2 unlayered)', 0, 2, 1), control('id', 'Give blue rule an ID selector (0 off, 1 on)', 0, 1, 0)],
  run({ layer, id }) {
    const log = trace()
    const rules = [
      { color: 'Green', layer: 0, specificity: [1, 1, 0] },
      { color: 'Blue', layer, specificity: id ? [1, 1, 0] : [0, 1, 0] },
      { color: 'Orange', layer: 1, specificity: [0, 1, 0] },
    ]
    let winner = rules[0]
    for (const rule of rules) {
      const candidate = [rule.layer, ...rule.specificity]
      const incumbent = [winner.layer, ...winner.specificity]
      const different = candidate.findIndex((n, i) => n !== incumbent[i])
      if (different === -1 || candidate[different] > incumbent[different]) winner = rule
      log.record('Compare ' + rule.color.toLowerCase() + ' declaration', `Layer ${['base', 'theme', 'unlayered'][rule.layer]}, specificity ${rule.specificity.join('-')}. Leading color: ${winner.color}.`)
    }
    return log.finish({ 'Computed color': winner.color, 'Winning layer': ['Base', 'Theme', 'Unlayered'][winner.layer], 'Winning specificity': winner.specificity.join('-') }, 'These unscoped rules all have normal author importance. Later layers win, then specificity, then source order. Unlayered normal declarations outrank both named layers.')
  },
}

const flex: Experiment = {
  id: 'flex-shrink-freezing', title: 'Flex shrink redistribution',
  question: 'Shrink three flex items into a single row. How is negative space redistributed after an item hits its minimum width?',
  controls: [control('width', 'Container width (px)', 120, 440, 270), control('factor', 'Middle item shrink factor', 1, 4, 2)],
  run({ width, factor }) {
    const log = trace()
    const bases = [180, 120, 100]
    const minima = [140, 40, 0]
    const factors = [1, factor, 1]
    const widths = [...bases]
    let active = [0, 1, 2]
    let remaining = Math.max(0, 400 - width)
    log.record('Measure bases', `The three flex bases total 400px. Recover ${remaining}px without flex growth.`)
    while (remaining > 0 && active.length) {
      const totalWeight = active.reduce((sum, i) => sum + bases[i] * factors[i], 0)
      const candidates = active.map(i => bases[i] - remaining * (bases[i] * factors[i]) / totalWeight)
      const froze = active.filter((i, j) => candidates[j] < minima[i])
      if (!froze.length) {
        active.forEach((i, j) => { widths[i] = candidates[j] })
        log.record('Distribute deficit', 'Computed widths: ' + widths.map(round).join(', ') + 'px.')
        break
      }
      for (const i of froze) {
        widths[i] = minima[i]
        remaining -= bases[i] - minima[i]
        log.record('Freeze item ' + (i + 1), `Clamp at ${minima[i]}px. Remaining deficit is ${round(remaining)}px.`)
      }
      active = active.filter(i => !froze.includes(i))
    }
    const used = widths.reduce((sum, n) => sum + n, 0)
    return log.finish({ 'First width (px)': round(widths[0]), 'Middle width (px)': round(widths[1]), 'Last width (px)': round(widths[2]), 'Overflow (px)': round(Math.max(0, used - width)) }, 'Each unfrozen item gives up space in proportion to its flex base times its shrink factor. Minimum widths can force overflow. This row has no gaps, margins, or growth.')
  },
}

const grid: Experiment = {
  id: 'fractional-grid-sizing', title: 'Fractional grid track sizing',
  question: 'Lay out an 80px track followed by minmax(minimum, 1fr) and minmax(0, 2fr). When does the flexible fraction stop dividing the remaining space evenly by weight?',
  controls: [control('width', 'Grid width (px)', 120, 600, 380), control('minimum', 'Middle track minimum (px)', 0, 160, 120), control('gap', 'Column gap (px)', 0, 24, 10)],
  run({ width, minimum, gap }) {
    const log = trace()
    const available = width - 80 - 2 * gap
    const fraction = Math.max(0, available / 3)
    log.record('Reserve fixed space', `An 80px track and two ${gap}px gaps leave ${available}px for flexible tracks.`)
    const middle = Math.max(minimum, fraction)
    const last = Math.max(0, available - middle)
    log.record(middle > fraction ? 'Freeze middle at minimum' : 'Resolve flexible fraction', `Candidate 1fr is ${round(fraction)}px. Flexible tracks resolve to ${round(middle)}px and ${round(last)}px.`)
    return log.finish({ 'Middle width (px)': round(middle), 'Last width (px)': round(last), 'Overflow (px)': round(Math.max(0, middle + last - available)) }, 'This definite-width grid has explicit track minima. A minimum larger than its fractional share takes priority, leaving the last track the remaining space.')
  },
}

const containers: Experiment = {
  id: 'nested-container-queries', title: 'Nested container query selection',
  question: 'A card sits inside a half-width column in a named shell. Which container sets the card layout at the 240px and 360px breakpoints?',
  controls: [control('shell', 'Outer shell inline size (px)', 200, 720, 500), control('named', 'Require the shell name (0 off, 1 on)', 0, 1, 0)],
  run({ shell, named }) {
    const log = trace()
    const column = shell / 2
    log.record('Find eligible ancestor', named ? 'The nearest column has the wrong name. Continue to the shell.' : 'The column is the nearest ancestor supporting inline-size queries.')
    const size = named ? shell : column
    const layout = size >= 360 ? 'Expanded' : size >= 240 ? 'Compact row' : 'Stacked'
    for (const breakpoint of [240, 360]) {
      log.record('Evaluate min-width ' + breakpoint, `Selected container is ${size}px. The condition is ${size >= breakpoint ? 'true' : 'false'}.`)
    }
    return log.finish({ 'Query container': named ? 'Shell' : 'Column', 'Query width (px)': size, 'Card layout': layout }, 'Both ancestors support inline-size queries. An unnamed query chooses the nearest eligible ancestor. The later matching breakpoint wins for these equally specific card rules.')
  },
}

const stacking: Experiment = {
  id: 'stacking-context-order', title: 'Stacking context paint order',
  question: 'A tooltip overlaps a sibling toolbar at z-index 3. Can raising the tooltip put it on top when its parent creates a stacking context?',
  controls: [control('context', 'Parent z-index (0 auto, 1 or 2 explicit)', 0, 2, 1), control('tooltip', 'Tooltip z-index', 1, 8, 7)],
  run({ context, tooltip }) {
    const log = trace()
    // All boxes are overlapping positioned siblings or descendants. The toolbar is later in tree order.
    const path = context ? [context, tooltip] : [tooltip]
    log.record('Place positioned parent', context ? `A z-index of ${context} starts a context. Descendants paint as one unit against the toolbar.` : 'The parent has auto z-index and creates no context in this model.')
    log.record('Place tooltip', `From the root, the tooltip participates at level ${path[0]}${context ? ', then local level ' + tooltip : ''}.`)
    const top = path[0] > 3 ? 'Tooltip' : 'Toolbar'
    log.record('Compare overlapping boxes', path[0] === 3 ? 'Both participate at level 3. The toolbar comes later in tree order.' : `The toolbar participates at root level 3. Topmost box: ${top}.`)
    return log.finish({ 'Topmost box': top, 'Tooltip paint path': path.join(' → '), 'Toolbar level': 3 }, 'This example uses positive z-index values and positioned elements. A descendant’s local z-index is compared only within its own stacking context.')
  },
}

const damage: Experiment = {
  id: 'clipped-repaint-damage', title: 'Clipped repaint damage',
  question: 'A horizontal move invalidates a 40-by-20px opaque box’s old and new bounds. How many pixels need repainting inside the clip?',
  controls: [control('move', 'Horizontal move (px)', 0, 100, 25), control('clip', 'Clip width (px)', 20, 160, 90)],
  run({ move, clip }) {
    const log = trace()
    function clipped(x: number) {
      const start = Math.min(x, clip)
      const end = Math.min(x + 40, clip)
      log.record('Clip horizontal span', `[${x}, ${x + 40}) intersects [0, ${clip}) at [${start}, ${end}).`)
      return { start, end }
    }
    const old = clipped(10)
    const next = clipped(10 + move)
    const overlap = Math.max(0, Math.min(old.end, next.end) - Math.max(old.start, next.start))
    const area = ((old.end - old.start) + (next.end - next.start) - overlap) * 20
    if (move) log.record('Union dirty bounds', `Subtract ${overlap * 20} overlapping pixels to avoid counting them twice.`)
    else log.record('Skip repaint', 'The box stayed in place and its content is unchanged.')
    return log.finish({ 'Dirty pixels': move ? area : 0, 'Overlapping pixels': overlap * 20, 'Visible new pixels': (next.end - next.start) * 20 }, 'This geometric damage estimate assumes an invalidating move and no composited transform or occlusion. A stationary box with unchanged content produces zero dirty pixels.')
  },
}

const shift: Experiment = {
  id: 'layout-shift-score', title: 'Layout shift impact and distance',
  question: 'In a 320-by-400px viewport, a 240-by-100px block starts at y=200. How does a vertical jump contribute to a layout shift score?',
  controls: [control('distance', 'Downward movement (px)', 0, 220, 80), control('recent', 'Qualifying recent user input (0 no, 1 yes)', 0, 1, 0)],
  run({ distance, recent }) {
    const log = trace()
    const oldVisible = 100
    const nextVisible = Math.max(0, Math.min(100, 400 - (200 + distance)))
    const overlap = Math.max(0, 100 - distance)
    const significant = distance >= 3
    const impact = significant ? 240 * (oldVisible + nextVisible - overlap) / (320 * 400) : 0
    const distanceFraction = significant ? distance / 400 : 0
    if (!significant) log.record('Ignore minor movement', 'Movement is below the three-pixel significance threshold in this model.')
    const score = impact * distanceFraction
    log.record('Clip impact region', `The union of old and new visible areas covers ${round(impact * 100)}% of the viewport.`)
    log.record('Compute distance fraction', `The largest significant movement is ${significant ? distance : 0}px across a 400px base distance, giving ${round(distanceFraction)}.`)
    log.record(recent ? 'Exclude from CLS window' : 'Include shift', `Impact × distance is ${round(score)}.`)
    return log.finish({ 'Impact fraction': round(impact), 'Distance fraction': round(distanceFraction), 'Shift score': round(score), 'CLS contribution': recent ? 0 : round(score) }, 'This single-element model uses a three-pixel significance threshold and rounds to three decimals. A qualifying recent input excludes that shift from cumulative layout shift scoring.')
  },
}

const intersections: Experiment = {
  id: 'intersection-thresholds', title: 'Intersection observer thresholds',
  question: 'Sample a 40px-tall target moving through a 100px-tall root. When would the observer queue a new entry?',
  controls: [control('threshold', 'Visibility threshold (%)', 0, 100, 50), control('step', 'Upward travel per sample (px)', 10, 40, 20)],
  run({ threshold, step }) {
    const log = trace()
    let previousBand = -1
    let previousIntersect = false
    let entries = 0
    let samples = 0
    let peak = 0
    for (let top = 120; top >= -40 - step; top -= step) {
      const visible = Math.max(0, Math.min(100, top + 40) - Math.max(0, top))
      const percent = 100 * visible / 40
      const intersect = top <= 100 && top + 40 >= 0
      const band = Number(percent >= threshold)
      const changed = band !== previousBand || intersect !== previousIntersect
      if (changed) entries++
      samples++
      peak = Math.max(peak, percent)
      log.record(changed ? 'Queue observer entry' : 'Retain previous state', `Target top ${top}px, ${percent}% visible, intersecting: ${intersect}. Threshold ${threshold}%.`)
      previousIntersect = intersect
      previousBand = band
    }
    return log.finish({ 'Queued entries': entries, Samples: samples, 'Peak visibility (%)': peak }, 'The first sample queues an entry. Later samples need a changed threshold band or intersection flag. Edge contact counts as intersecting even with zero area.')
  },
}

const virtualList: Experiment = {
  id: 'variable-height-virtual-list', title: 'Variable-height list windowing',
  question: 'Choose the rendered rows of a virtual list with measured heights and a 100px viewport. How much extra content should be mounted around the visible rows?',
  controls: [control('scroll', 'Requested scroll offset (px)', 0, 640, 126), control('overscan', 'Extra rows on each side', 0, 5, 2)],
  run({ scroll, overscan }) {
    const log = trace()
    const heights = Array.from({ length: 16 }, (_, i) => [24, 48, 32, 56][i % 4])
    const offsets = [0]
    heights.forEach(h => offsets.push(offsets[offsets.length - 1] + h))
    const height = offsets[offsets.length - 1]
    const start = Math.min(scroll, height - 100)
    const end = start + 100
    log.record('Clamp scroll position', `Content height is ${height}px. Visible pixel interval: [${start}, ${end}).`)
    const first = heights.findIndex((_, i) => offsets[i + 1] > start)
    const last = offsets.findIndex(y => y >= end) - 1
    const begin = Math.max(0, first - overscan)
    const finish = Math.min(heights.length - 1, last + overscan)
    log.record('Locate intersecting rows', `Rows ${first + 1} through ${last + 1} overlap the viewport.`)
    log.record('Apply overscan', `Mount rows ${begin + 1}–${finish + 1} at offset ${offsets[begin]}px. Preserve total list height with spacers.`)
    return log.finish({ 'Visible rows': `${first + 1}–${last + 1}`, 'Mounted rows': finish - begin + 1, 'Top spacer (px)': offsets[begin], 'Bottom spacer (px)': height - offsets[finish + 1] }, 'Cumulative row heights locate the visible interval precisely. Overscan extends the mounted range and clamps it to the list boundaries.')
  },
}

const images: Experiment = {
  id: 'responsive-image-selection', title: 'Responsive image candidates',
  question: 'A responsive image occupies the viewport minus 32px, capped at 600px. Which source width meets that slot’s display density?',
  controls: [control('viewport', 'Viewport width (CSS px)', 240, 1000, 640), control('density', 'Device pixels per CSS pixel', 1, 3, 2)],
  run({ viewport, density }) {
    const log = trace()
    const widths = [320, 480, 640, 960, 1280, 1600]
    const slot = Math.min(viewport - 32, 600)
    const required = slot * density
    log.record('Evaluate source size', `Slot width ${slot} CSS px × density ${density} needs ${required} image pixels.`)
    let chosen = widths[widths.length - 1]
    for (const width of widths) {
      log.record('Evaluate ' + width + 'w', `This candidate supplies ${round(width / slot)} device pixels per CSS pixel.`)
      if (width >= required) { chosen = width; break }
    }
    return log.finish({ 'Slot width (CSS px)': slot, 'Requested pixels': required, 'Chosen source width': chosen, 'Density supplied': round(chosen / slot) }, 'This teaching policy chooses the smallest sufficient width, falling back to the largest available source. Real browsers may also weigh caching, network conditions, and user preferences.')
  },
}

const frames: Experiment = {
  id: 'frame-deadline-budget', title: 'Animation frame deadlines',
  question: 'At each rendering opportunity a frame performs script, layout, and paint. How many refresh deadlines are missed when the work exceeds one interval?',
  controls: [control('hz', 'Display refresh rate (Hz)', 30, 144, 60), control('script', 'Script work per frame (ms)', 1, 20, 9)],
  run({ hz, script }) {
    const log = trace()
    let opportunities = 0
    const layout = [2, 4, 8, 3, 5, 2]
    for (const [i, ms] of layout.entries()) {
      const work = script + ms + 2
      const intervals = Math.max(1, Math.ceil(work * hz / 1000))
      opportunities += intervals
      log.record(intervals > 1 ? 'Miss presentation deadline' : 'Present on time', `Frame ${i + 1}: ${script}ms script + ${ms}ms layout + 2ms paint. Present after ${intervals} refresh intervals.`)
    }
    return log.finish({ 'Frame budget (ms)': round(1000 / hz), 'Missed deadlines': opportunities - layout.length, 'Presentation time (ms)': round(opportunities * 1000 / hz) }, 'Each update starts at a refresh boundary and presents on the first boundary at or after completion. The model serializes the six frames and omits GPU overlap.')
  },
}

const wrap: Experiment = {
  id: 'greedy-line-wrapping', title: 'Greedy text line wrapping',
  question: 'Lay out a monospace sentence in fixed-width lines. What happens to a long word when emergency breaks are allowed?',
  controls: [control('width', 'Line width (character cells)', 6, 32, 12), control('breakWord', 'Break oversized words (0 off, 1 on)', 0, 1, 1)],
  run({ width, breakWord }) {
    const log = trace()
    const lines: string[] = []
    let current = ''
    function flush() {
      if (!current) return
      lines.push(current)
      log.record('Place line ' + lines.length, `“${current}” occupies ${current.length} of ${width} cells.`)
      current = ''
    }
    for (const word of ['Learn', 'how', 'containerqueries', 'choose', 'a', 'layout']) {
      if (current && current.length + 1 + word.length > width) flush()
      let remaining = word
      while (breakWord && remaining.length > width) {
        current = remaining.slice(0, width)
        flush()
        remaining = remaining.slice(width)
      }
      current += (current ? ' ' : '') + remaining
    }
    flush()
    return log.finish({ Lines: lines.length, 'Widest line (cells)': Math.max(...lines.map(line => line.length)), 'Overflowing lines': lines.filter(line => line.length > width).length }, 'This greedy monospace model first breaks at spaces, then optionally splits oversized words into cell-sized chunks. It omits shaping, hyphenation, and bidirectional text.')
  },
}

const anchoring: Experiment = {
  id: 'scroll-anchor-adjustment', title: 'Scroll anchor compensation',
  question: 'Content above a selected anchor changes in 40px rows. How much must the scroll offset move to hold the anchor at its previous viewport position?',
  controls: [control('rows', 'Rows added above anchor (negative removes)', -4, 8, 3), control('anchor', 'Enable scroll compensation (0 off, 1 on)', 0, 1, 1)],
  run({ rows, anchor }) {
    const log = trace()
    const startScroll = 120
    const oldY = 160
    const delta = rows * 40
    const newY = oldY + delta
    const requested = startScroll + (anchor ? delta : 0)
    const newScroll = Math.max(0, Math.min(800 + delta - 200, requested))
    log.record('Measure anchor before layout', `The anchor starts at document y=${oldY}px, ${oldY - startScroll}px below the viewport top.`)
    log.record('Apply content change', `The rows shift the anchor by ${delta}px to document y=${newY}px.`)
    log.record(anchor ? 'Compensate scroll' : 'Keep scroll offset', `Requested scroll offset ${requested}px clamps to ${newScroll}px within the revised content.`)
    return log.finish({ 'Scroll offset (px)': newScroll, 'Anchor viewport y (px)': newY - newScroll, 'Visual drift (px)': newY - newScroll - (oldY - startScroll) }, 'The model keeps one selected anchor in a 200px viewport. Compensation preserves its viewport position except when clamped by the scroll bounds.')
  },
}

export const rendering: Experiment[] = [
  cascade, flex, grid, containers, stacking, damage, shift, intersections, virtualList, images, frames, wrap, anchoring,
]
