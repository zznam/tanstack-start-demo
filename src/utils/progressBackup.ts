import { z } from 'zod'
import { parseGameProgress } from './gamification.ts'
import type { GameProgress } from './gamification.ts'
import { parseProgress } from './learningTopics.ts'
import type { TopicId } from './learningTopics.ts'

export const BACKUP_APP = 'tanstack-start-learning-lab'
export const BACKUP_VERSION = 1

export type ProgressBackup = {
  app: typeof BACKUP_APP
  version: typeof BACKUP_VERSION
  exportedAt: string
  learning: { version: 1; completed: TopicId[] }
  game: GameProgress
}

export type RestoredProgress = {
  /** Values ready to write back to each browser store. */
  learningRaw: string
  gameRaw: string
  summary: { topics: number; mastered: number; practiceDays: number }
}

/**
 * Bundles both browser stores into one file. Each part is re-parsed first, so corrupt
 * or unknown entries never reach the backup.
 */
export function createBackup(
  stored: { learning: string; game: string },
  now: Date,
  today: string,
): ProgressBackup {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    learning: { version: 1, completed: parseProgress(stored.learning) },
    game: parseGameProgress(stored.game, today),
  }
}

export function backupFileName(today: string) {
  return `tanstack-learning-progress-${today}.json`
}

// Reject damaged stores before the tolerant local parsers can turn them into empty progress.
const ids = z.array(z.string())
const stores = z.object({
  learning: z.object({ version: z.literal(1), completed: ids }),
  game: z.object({
    version: z.literal(1),
    mastered: ids,
    saved: ids,
    dailyGoal: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    weeklyGoal: z.union([z.literal(3), z.literal(5), z.literal(7)]),
    practiceDays: z.record(z.string(), ids),
    reviews: z.record(z.string(), z.object({
      stage: z.number().int().min(0).max(4),
      lastReviewed: z.string(),
      due: z.string(),
    })),
  }),
})

/**
 * Validates an uploaded backup. Rejects files from other apps or future versions outright;
 * inside a valid file, unknown topics, questions and out-of-range days are dropped by the
 * same parsers the app uses for its own storage.
 */
export function parseBackup(
  text: string,
  today: string,
): { ok: true; value: RestoredProgress } | { ok: false; error: string } {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, error: 'This file is not valid JSON.' }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { ok: false, error: 'This file is not a progress backup.' }
  const data = value as Record<string, unknown>
  if (data.app !== BACKUP_APP)
    return { ok: false, error: 'This file is not a progress backup.' }
  if (data.version !== BACKUP_VERSION)
    return {
      ok: false,
      error: 'This backup was made by a different version of the lab.',
    }
  const parsed = stores.safeParse(data)
  if (!parsed.success)
    return { ok: false, error: 'The backup has incomplete or unsupported progress data.' }
  const completed = parseProgress(JSON.stringify(parsed.data.learning))
  const game = parseGameProgress(JSON.stringify(parsed.data.game), today)
  return { ok: true, value: restored(completed, game) }
}

function restored(completed: TopicId[], game: GameProgress): RestoredProgress {
  return {
    learningRaw: JSON.stringify({ version: 1, completed }),
    gameRaw: JSON.stringify(game),
    summary: {
      topics: completed.length,
      mastered: game.mastered.length,
      practiceDays: Object.keys(game.practiceDays).length,
    },
  }
}

function union<T>(left: T[], right: T[]) {
  return [...new Set([...left, ...right])]
}

export function mergeBackup(
  stored: { learning: string; game: string },
  backup: RestoredProgress,
  today: string,
): RestoredProgress {
  const completed = union(parseProgress(stored.learning), parseProgress(backup.learningRaw))
  const local = parseGameProgress(stored.game, today)
  const imported = parseGameProgress(backup.gameRaw, today)
  for (const [day, questions] of Object.entries(imported.practiceDays)) {
    local.practiceDays[day] = union(local.practiceDays[day] ?? [], questions)
  }
  // Prefer the latest review. On the same day, a miss takes priority.
  for (const id of Object.keys(imported.reviews) as (keyof GameProgress['reviews'])[]) {
    const next = imported.reviews[id]!
    const current = local.reviews[id]
    if (!current || next.lastReviewed > current.lastReviewed ||
        (next.lastReviewed === current.lastReviewed && next.due < current.due))
      local.reviews[id] = next
  }
  local.mastered = union(local.mastered, imported.mastered)
  local.saved = union(local.saved, imported.saved)
  return restored(completed, local)
}
