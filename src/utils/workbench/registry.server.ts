import { dataSystems } from './dataSystems.ts'
import { distributed } from './distributed.ts'
import { scheduling } from './scheduling.ts'
import { streams } from './streams.ts'
import type { Control, Experiment } from './types'

const groups = [
  { track: 'Data systems', experiments: dataSystems },
  { track: 'Distributed systems', experiments: distributed },
  { track: 'Scheduling and capacity', experiments: scheduling },
  { track: 'Stream processing', experiments: streams },
] as const

export const catalog = groups.map(({ track, experiments }) => ({
  track,
  entries: experiments.map(({ id, title, question }) => ({ id, title, question })),
}))

function resolveInputs(controls: Control[], requested: Record<string, number> = {}) {
  return Object.fromEntries(controls.map(({ key, initial, min, max }) => {
    const value = requested[key]
    return [key, Number.isSafeInteger(value) && value >= min && value <= max ? value : initial]
  })) as Record<string, number>
}

export function runExperiment(id: string, inputs?: Record<string, number>, baseline?: Record<string, number>) {
  for (const { track, experiments } of groups) {
    const model: Experiment | undefined = experiments.find(item => item.id === id)
    if (!model) continue
    const values = resolveInputs(model.controls, inputs)
    const baseValues = baseline && resolveInputs(model.controls, baseline)
    return {
      track, id, title: model.title, question: model.question, controls: model.controls, values,
      report: model.run(values),
      comparison: baseValues ? { values: baseValues, metrics: model.run(baseValues).metrics } : undefined,
    }
  }
  return null
}
