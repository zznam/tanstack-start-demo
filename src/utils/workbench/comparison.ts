import type { Result } from './types.ts'

type Value = string | number

function difference(current?: Value, baseline?: Value) {
  if (current === undefined) return 'Baseline only'
  if (baseline === undefined) return 'New in this run'
  if (current === baseline) return 'Unchanged'
  if (typeof current !== 'number' || typeof baseline !== 'number') return 'Changed'
  const delta = current - baseline
  if (!Number.isFinite(delta)) return 'Changed'
  return (delta > 0 ? '+' : '') + Number(delta.toPrecision(12))
}

export function compareMetrics(current: Result['metrics'], baseline: Result['metrics']) {
  const after = new Map(current.map(metric => [metric.label, metric.value]))
  const before = new Map(baseline.map(metric => [metric.label, metric.value]))
  return [...new Set([...after.keys(), ...before.keys()])].map(label => ({
    label,
    value: after.get(label),
    baseline: before.get(label),
    change: difference(after.get(label), before.get(label)),
  }))
}

// Compare the ordered trace, since several events can share a timestamp.
export function firstDifference(current: Result['steps'], baseline: Result['steps']) {
  for (let index = 0; index < Math.max(current.length, baseline.length); index++) {
    const a = current[index]
    const b = baseline[index]
    if (!a || !b || a.at !== b.at || a.action !== b.action || a.detail !== b.detail) {
      return { step: index + 1, current: a ?? null, baseline: b ?? null }
    }
  }
  return null
}
