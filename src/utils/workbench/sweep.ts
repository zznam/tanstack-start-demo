import type { Control, Experiment, Result, SweepResult } from './types.ts'

export function sweepInputs(
  model: Experiment,
  control: Control,
  values: Record<string, number>,
  current: Result,
  requestedMetric?: string,
): SweepResult {
  const width = control.max - control.min
  const intervals = Math.min(6, width)
  const samples = new Set([values[control.key], control.min, control.max])
  for (let i = 1; i < intervals; i++) {
    samples.add(control.min + Math.round((i * width) / intervals))
  }
  const runs = [...samples]
    .sort((a, b) => a - b)
    .map((input) => ({
      input,
      metrics: input === values[control.key] ? current.metrics : model.run({ ...values, [control.key]: input }).metrics,
    }))
  const metricLabels = [
    ...new Set([...current.metrics.map((m) => m.label), ...runs.flatMap((r) => r.metrics.map((m) => m.label))]),
  ]
  const metricLabel = requestedMetric && metricLabels.includes(requestedMetric) ? requestedMetric : metricLabels[0]
  return {
    controlKey: control.key,
    metricLabels,
    metricLabel,
    rows: runs.map(({ input, metrics }) => ({
      input,
      value: metrics.find((m) => m.label === metricLabel)?.value ?? null,
    })),
  }
}
