export interface Control {
  key: string
  label: string
  min: number
  max: number
  initial: number
  unit?: string
}

export interface Result {
  metrics: { label: string; value: string | number }[]
  steps: { at: number; action: string; detail: string }[]
  takeaway: string
}

export interface Experiment {
  id: string
  title: string
  question: string
  controls: Control[]
  run: (values: Record<string, number>) => Result
}

export interface SweepResult {
  controlKey: string
  metricLabels: string[]
  metricLabel: string
  columns?: { controlKey: string; inputs: number[] }
  rows: { input: number; value: string | number | null; cells?: (string | number | null)[] }[]
}
