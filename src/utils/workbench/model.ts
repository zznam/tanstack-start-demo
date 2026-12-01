import type { Control, Result } from './types.ts'

export function control(key: string, label: string, min: number, max: number, initial: number): Control {
  return { key, label, min, max, initial }
}

export function report(metrics: Record<string, number | string>, steps: Result['steps'], takeaway: string): Result {
  return { metrics: Object.entries(metrics).map(([label, value]) => ({ label, value })), steps, takeaway }
}

export function recordStep(steps: Result['steps'], action: string, detail: string) {
  steps.push({ at: steps.length + 1, action, detail })
}

export function trace() {
  const steps: Result['steps'] = []
  return {
    record(action: string, detail: string) {
      recordStep(steps, action, detail)
    },
    finish(metrics: Record<string, number | string>, takeaway: string) {
      return report(metrics, steps, takeaway)
    },
  }
}
