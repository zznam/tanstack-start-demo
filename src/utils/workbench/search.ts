import { z } from 'zod'

export const tracks = [
  'Data systems', 'Distributed systems', 'Scheduling and capacity', 'Stream processing',
  'Memory management', 'Search and retrieval', 'Compilers and runtimes', 'Graph algorithms',
] as const
export const catalogSchema = z.object({
  track: z.enum(tracks).optional().catch(undefined),
  q: z.string().max(120).optional().catch(undefined),
})

// A run URL contains only small integer settings. The experiment owns the
// accepted keys and their individual bounds.
const settings = z.record(z.string().max(64), z.number().int()).refine(value => Object.keys(value).length <= 16)
export const runSearchSchema = z.object({
  inputs: settings.optional().catch(undefined),
  baseline: settings.optional().catch(undefined),
})
