import { dataSystems } from './dataSystems.ts'
import { distributed } from './distributed.ts'
import { scheduling } from './scheduling.ts'
import { streams } from './streams.ts'
import { memory } from './memory.ts'
import { retrieval } from './retrieval.ts'
import { compilers } from './compilers.ts'
import { graphs } from './graphs.ts'
import { rendering } from './rendering.ts'
import { encoding } from './encoding.ts'
import { verification } from './verification.ts'
import { observability } from './observability.ts'
import { numerical } from './numerical.ts'
import { geometry } from './geometry.ts'
import { concurrency } from './concurrency.ts'
import { signals } from './signals.ts'
import { firstDifference } from './comparison.ts'
import { sweepInputs } from './sweep.ts'
import { tracks } from './search.ts'
import type { Control, Experiment } from './types'

const modelsByTrack: Record<(typeof tracks)[number], Experiment[]> = {
  'Data systems': dataSystems,
  'Distributed systems': distributed,
  'Scheduling and capacity': scheduling,
  'Stream processing': streams,
  'Memory management': memory,
  'Search and retrieval': retrieval,
  'Compilers and runtimes': compilers,
  'Graph algorithms': graphs,
  'Browser rendering': rendering,
  'Encoding and compression': encoding,
  'Software verification': verification,
  'Observability': observability,
  'Numerical methods': numerical,
  'Computational geometry': geometry,
  'Concurrent programming': concurrency,
  'Digital signal processing': signals,
}
const groups = tracks.map(track => ({ track, experiments: modelsByTrack[track] }))

export const catalog = groups.map(({ track, experiments }) => ({
  track,
  entries: experiments.map(({ id, title, question, controls }) => ({
    id, title, question, inputs: controls.map(control => control.label),
  })),
}))

function resolveInputs(controls: Control[], requested: Record<string, number> = {}) {
  return Object.fromEntries(controls.map(({ key, initial, min, max }) => {
    const value = requested[key]
    return [key, Number.isSafeInteger(value) && value >= min && value <= max ? value : initial]
  })) as Record<string, number>
}

export function runExperiment(
  id: string, inputs?: Record<string, number>, baseline?: Record<string, number>,
  options: { sweep?: string; against?: string; measure?: string } = {},
) {
  for (const { track, experiments } of groups) {
    const model: Experiment | undefined = experiments.find(item => item.id === id)
    if (!model) continue
    const values = resolveInputs(model.controls, inputs)
    const baseValues = baseline && resolveInputs(model.controls, baseline)
    const report = model.run(values)
    const pinned = baseValues && model.run(baseValues)
    const control = model.controls.find(item => item.key === options.sweep)
    const second = model.controls.find(item => item.key === options.against && item.key !== control?.key)
    return {
      track, id, title: model.title, question: model.question, controls: model.controls, values,
      report,
      sweep: control ? sweepInputs(model, control, values, report, options.measure, second) : undefined,
      comparison: baseValues && pinned ? { values: baseValues, metrics: pinned.metrics } : undefined,
      traceDifference: pinned ? firstDifference(report.steps, pinned.steps) : undefined,
    }
  }
  return null
}
