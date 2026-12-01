import assert from 'node:assert/strict'
import test from 'node:test'
import { rendering } from '../src/utils/workbench/rendering.ts'

function run(id: string, settings: Record<string, number> = {}) {
  const model = rendering.find(item => item.id === id)
  assert.ok(model, id)
  const defaults = Object.fromEntries(model.controls.map(c => [c.key, c.initial]))
  const { metrics, steps } = model.run({ ...defaults, ...settings })
  return { m: Object.fromEntries(metrics.map(item => [item.label, item.value])), steps }
}

test('the cascade resolves layer before specificity and uses source order to break ties', () => {
  const winner = (layer: number, id: number) => run('cascade-layer-resolution', { layer, id }).m['Computed color']
  assert.equal(winner(0, 1), 'Orange')
  assert.equal(winner(1, 0), 'Orange')
  assert.equal(winner(1, 1), 'Blue')
  assert.equal(winner(2, 0), 'Blue')
})

test('flex shrink respects minima, conserves pixels and distributes unfrozen shrink by scaled base', () => {
  for (let width = 120; width <= 440; width++) {
    for (let factor = 1; factor <= 4; factor++) {
      const { m } = run('flex-shrink-freezing', { width, factor })
      const a = Number(m['First width (px)'])
      const b = Number(m['Middle width (px)'])
      const c = Number(m['Last width (px)'])
      assert.ok(a >= 140 && a <= 180 && b >= 40 && b <= 120 && c >= 0 && c <= 100)
      assert.ok(Math.abs(a + b + c - Math.min(400, Math.max(180, width))) < 0.002)
      assert.equal(m['Overflow (px)'], Math.max(0, 180 - width))
    }
  }
  assert.deepEqual(run('flex-shrink-freezing', { width: 360, factor: 1 }).m, {
    'First width (px)': 162, 'Middle width (px)': 108, 'Last width (px)': 90, 'Overflow (px)': 0,
  })
  assert.equal(run('flex-shrink-freezing', { width: 270, factor: 2 }).m['Middle width (px)'], 56.471)
})

test('fractional grid solves the flexible fraction, freezes its minimum and exposes overflow', () => {
  const layout = (width: number, minimum: number, gap: number) => run('fractional-grid-sizing', { width, minimum, gap }).m
  assert.deepEqual(layout(400, 0, 10), { 'Middle width (px)': 100, 'Last width (px)': 200, 'Overflow (px)': 0 })
  assert.deepEqual(layout(400, 120, 10), { 'Middle width (px)': 120, 'Last width (px)': 180, 'Overflow (px)': 0 })
  assert.deepEqual(layout(120, 160, 24), { 'Middle width (px)': 160, 'Last width (px)': 0, 'Overflow (px)': 168 })
})

test('container name filtering precedes inclusive breakpoint comparisons', () => {
  const layout = (shell: number, named: number) => run('nested-container-queries', { shell, named }).m['Card layout']
  assert.equal(run('nested-container-queries', { shell: 501, named: 0 }).m['Query width (px)'], 250.5)
  assert.equal(layout(479, 0), 'Stacked')
  assert.equal(layout(480, 0), 'Compact row')
  assert.equal(layout(359, 1), 'Compact row')
  assert.equal(layout(360, 1), 'Expanded')
  assert.equal(layout(720, 0), 'Expanded')
})

test('positive local z-index cannot outrank a higher sibling context and ties follow tree order', () => {
  const top = (context: number, tooltip: number) => run('stacking-context-order', { context, tooltip }).m['Topmost box']
  assert.equal(top(2, 8), 'Toolbar')
  assert.equal(top(0, 3), 'Toolbar')
  assert.equal(top(0, 4), 'Tooltip')
})

test('repaint region subtracts overlap and clips old and new bounds separately', () => {
  const dirty = (move: number, clip: number) => run('clipped-repaint-damage', { move, clip }).m['Dirty pixels']
  const stationary = run('clipped-repaint-damage', { move: 0, clip: 160 })
  assert.deepEqual(stationary.m, { 'Dirty pixels': 0, 'Overlapping pixels': 800, 'Visible new pixels': 800 })
  assert.equal(stationary.steps.at(-1)?.action, 'Skip repaint')
  assert.equal(dirty(1, 160), 41 * 20)
  assert.equal(dirty(50, 160), 80 * 20)
  assert.equal(dirty(50, 65), 45 * 20)
  assert.equal(dirty(100, 20), 10 * 20)
})

test('layout shift multiplies clipped impact area by normalized distance and respects input exclusion', () => {
  const score = (distance: number, recent: number) => run('layout-shift-score', { distance, recent }).m
  assert.equal(score(2, 0)['Shift score'], 0)
  assert.equal(score(100, 0)['Impact fraction'], 0.375)
  assert.equal(score(100, 0)['Shift score'], 0.094)
  assert.equal(score(150, 0)['Impact fraction'], 0.281)
  assert.equal(score(150, 1)['CLS contribution'], 0)
  assert.equal(score(150, 1)['Shift score'], score(150, 0)['CLS contribution'])
  assert.equal(score(200, 0)['Impact fraction'], 0.188)
})

test('edge contact changes intersection state at zero area and threshold crossings add entries', () => {
  const zero = run('intersection-thresholds', { threshold: 0, step: 20 })
  assert.equal(zero.m['Queued entries'], 3)
  assert.equal(zero.steps[1].action, 'Queue observer entry')
  assert.match(zero.steps[1].detail, /0% visible, intersecting: true/)
  assert.equal(zero.steps[2].action, 'Retain previous state')
  const threshold = run('intersection-thresholds', { threshold: 50, step: 20 })
  assert.equal(threshold.m['Queued entries'], 5)
  assert.equal(threshold.steps[2].action, 'Queue observer entry')
  assert.match(threshold.steps[2].detail, /50% visible/)
})

test('virtual lists respect half-open row boundaries, clamped scroll positions and asymmetric overscan at the edges', () => {
  const rows = (scroll: number, overscan: number) => run('variable-height-virtual-list', { scroll, overscan }).m
  assert.deepEqual(rows(0, 0), { 'Visible rows': '1–3', 'Mounted rows': 3, 'Top spacer (px)': 0, 'Bottom spacer (px)': 536 })
  assert.equal(rows(24, 0)['Visible rows'], '2–4')
  assert.deepEqual(rows(540, 5), rows(640, 5))
  assert.deepEqual(rows(640, 5), { 'Visible rows': '14–16', 'Mounted rows': 8, 'Top spacer (px)': 320, 'Bottom spacer (px)': 0 })
})

test('responsive image selection handles exact widths, caps the slot, and falls back to the largest candidate', () => {
  const select = (viewport: number, density: number) => run('responsive-image-selection', { viewport, density }).m
  assert.equal(select(352, 1)['Chosen source width'], 320)
  assert.equal(select(353, 1)['Chosen source width'], 480)
  assert.deepEqual(select(632, 3), select(1000, 3))
  assert.deepEqual(select(632, 3), { 'Slot width (CSS px)': 600, 'Requested pixels': 1800, 'Chosen source width': 1600, 'Density supplied': 2.667 })
})

test('refresh-boundary presentation includes exact deadline equality and counts multiple skipped ticks', () => {
  const frame = (hz: number, script: number) => run('frame-deadline-budget', { hz, script }).m
  assert.equal(frame(50, 10)['Missed deadlines'], 0)
  assert.equal(frame(50, 11)['Missed deadlines'], 1)
  assert.equal(frame(100, 20)['Missed deadlines'], 12)
  assert.equal(frame(100, 20)['Presentation time (ms)'], 180)
})

test('greedy wrapping keeps words intact unless emergency breaks are enabled and preserves all text', () => {
  for (let width = 6; width <= 32; width++) {
    for (const breakWord of [0, 1]) {
      const { m, steps } = run('greedy-line-wrapping', { width, breakWord })
      const lines = steps.map(step => step.detail.match(/“(.+)”/)![1])
      assert.equal(lines.join('').replaceAll(' ', ''), 'Learnhowcontainerquerieschoosealayout')
      assert.equal(m['Overflowing lines'], !breakWord && width < 16 ? 1 : 0)
      assert.equal(m.Lines, lines.length)
      if (breakWord) assert.ok(Number(m['Widest line (cells)']) <= width)
    }
  }
})

test('scroll anchoring compensates positive or negative changes until clamped by the top boundary', () => {
  for (let rows = -4; rows <= 8; rows++) {
    const on = run('scroll-anchor-adjustment', { rows, anchor: 1 }).m
    assert.equal(on['Visual drift (px)'], Math.min(0, 120 + rows * 40))
    assert.equal(on['Scroll offset (px)'], Math.max(0, 120 + rows * 40))
    assert.equal(run('scroll-anchor-adjustment', { rows, anchor: 0 }).m['Visual drift (px)'], rows * 40)
  }
})

test('all rendering controls support finite integer domains and produce deterministic observable changes', () => {
  assert.equal(new Set(rendering.map(e => e.id)).size, 13)
  for (const model of rendering) {
    const defaults = Object.fromEntries(model.controls.map(c => [c.key, c.initial]))
    for (const c of model.controls) {
      assert.ok([c.min, c.max, c.initial].every(Number.isSafeInteger))
      assert.ok(c.min < c.max && c.min <= c.initial && c.initial <= c.max)
      const reports = new Set<string>()
      for (let n = c.min; n <= c.max; n++) {
        const result = model.run({ ...defaults, [c.key]: n })
        assert.ok(result.steps.length > 0 && result.steps.length <= 50)
        assert.ok(result.metrics.every(m => typeof m.value === 'string' ? m.value.trim() : Number.isFinite(m.value)))
        reports.add(JSON.stringify(result))
      }
      assert.ok(reports.size > 1, model.id + '/' + c.key)
      assert.deepEqual(model.run(defaults), model.run(defaults))
    }
  }
})
