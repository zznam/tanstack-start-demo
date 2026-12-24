import { z } from 'zod'

export const tracks = [
  'Data systems', 'Distributed systems', 'Scheduling and capacity', 'Stream processing',
  'Memory management', 'Search and retrieval', 'Compilers and runtimes', 'Graph algorithms',
  'Browser rendering', 'Encoding and compression', 'Software verification', 'Observability',
  'Numerical methods', 'Computational geometry', 'Concurrent programming', 'Digital signal processing',
] as const
export const catalogSchema = z.object({
  track: z.enum(tracks).optional().catch(undefined),
  q: z.string().max(120).optional().catch(undefined),
})

export function experimentMatches(
  entry: { id: string; title: string; question: string; inputs: string[] },
  track: string,
  query: string,
) {
  const searchable = [track, entry.id, entry.title, entry.question, ...entry.inputs].join(' ').toLowerCase()
  return query.toLowerCase().split(/\s+/).every(word => searchable.includes(word))
}

// A run URL contains only small integer settings. The experiment owns the
// accepted keys and their individual bounds.
const settings = z.record(z.string().max(64), z.number().int()).refine(value => Object.keys(value).length <= 16)
export const runSearchSchema = z.object({
  inputs: settings.optional().catch(undefined),
  baseline: settings.optional().catch(undefined),
  sweep: z.string().min(1).max(64).optional().catch(undefined),
  against: z.string().min(1).max(64).optional().catch(undefined),
  measure: z.string().min(1).max(120).optional().catch(undefined),
})

// Keep the return path separate from the settings sent to the simulation.
export const experimentSearchSchema = runSearchSchema.extend({
  q: catalogSchema.shape.q,
  track: catalogSchema.shape.track,
})
