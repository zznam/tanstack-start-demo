import type { Control, Experiment, Result, SweepResult } from './types.ts'

function sampleRange(control: Control, current: number, maxIntervals: number) {
  const width = control.max - control.min
  const intervals = Math.min(maxIntervals, width)
  const samples = new Set([current, control.min, control.max])
  for (let i = 1; i < intervals; i++) samples.add(control.min + Math.round((i * width) / intervals))
  return [...samples].sort((a, b) => a - b)
}

export function sweepInputs(
  model: Experiment,
  control: Control,
  values: Record<string, number>,
  current: Result,
  requestedMetric?: string,
  second?: Control,
): SweepResult {
  const primary = sampleRange(control, values[control.key], second ? 3 : 6)
  const columns = second ? { controlKey: second.key, inputs: sampleRange(second, values[second.key], 3) } : undefined
  const columnInputs = columns?.inputs ?? [0]
  const currentColumn = second ? columnInputs.indexOf(values[second.key]) : 0
  const labels = new Set(current.metrics.map((metric) => metric.label))
  const runs = primary.map((input) =>
    columnInputs.map((column, index) => {
      if (input === values[control.key] && index === currentColumn) return current.metrics
      const settings = { ...values, [control.key]: input }
      if (second) settings[second.key] = column
      const { metrics } = model.run(settings)
      for (const metric of metrics) labels.add(metric.label)
      return metrics
    }),
  )
  const metricLabels = [...labels]
  const metricLabel = requestedMetric && labels.has(requestedMetric) ? requestedMetric : metricLabels[0]
  return {
    controlKey: control.key,
    metricLabels,
    metricLabel,
    columns,
    rows: runs.map((run, i) => {
      const cells = run.map((metrics) => metrics.find((metric) => metric.label === metricLabel)?.value ?? null)
      return { input: primary[i], value: cells[currentColumn], ...(columns && { cells }) }
    }),
  }
}
