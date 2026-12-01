import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { catalog, runExperiment } from './registry.server'
import { runSearchSchema } from './search'

export const loadExperiments = createServerFn({ method: 'GET' }).handler(() => catalog)
export const loadExperimentRun = createServerFn({ method: 'GET' })
  .validator(runSearchSchema.extend({ id: z.string().min(1).max(100) }))
  .handler(({ data }) => runExperiment(data.id, data.inputs, data.baseline, data))
