import { Download, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { localDay } from '../utils/gamification'
import {
  backupFileName,
  createBackup,
  parseBackup,
  mergeBackup,
  type RestoredProgress,
} from '../utils/progressBackup'
import {
  readGameProgressRaw,
  replaceGameProgress,
} from '../utils/useGameProgress'
import {
  readLearningProgressRaw,
  replaceLearningProgress,
} from '../utils/useLearningProgress'

/**
 * Progress lives only in this browser, so offer a file to carry it to another browser or
 * keep it safe before clearing site data.
 */
export function ProgressBackup() {
  const input = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const [preview, setPreview] = useState<RestoredProgress | null>(null)
  const [reading, setReading] = useState(false)
  const current = () => ({ learning: readLearningProgressRaw(), game: readGameProgressRaw() })

  const download = () => {
    const today = localDay()
    const backup = createBackup(
      current(),
      new Date(),
      today,
    )
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = backupFileName(today)
    link.click()
    URL.revokeObjectURL(url)
    setMessage({ tone: 'ok', text: 'Backup downloaded.' })
  }

  const restore = async (file: File | undefined) => {
    if (!file) return
    setPreview(null)
    setMessage(null)
    if (input.current) input.current.value = ''
    if (file.size > 1024 * 1024) {
      setMessage({ tone: 'error', text: 'Choose a progress backup of 1 MB or less.' })
      return
    }
    setReading(true)
    try {
      const result = parseBackup(await file.text(), localDay())
      if (result.ok) setPreview(result.value)
      else setMessage({ tone: 'error', text: result.error })
    } catch {
      setMessage({ tone: 'error', text: 'Could not read this file. Try selecting it again.' })
    } finally {
      setReading(false)
    }
  }

  const apply = (mode: 'merge' | 'replace') => {
    if (!preview) return
    if (mode === 'replace' && !window.confirm('Replace all progress and goals in this browser with this backup?')) return
    const result = mode === 'merge' ? mergeBackup(current(), preview, localDay()) : preview
    const learningSaved = replaceLearningProgress(result.learningRaw)
    const gameSaved = replaceGameProgress(result.gameRaw)
    setPreview(null)
    const { topics, mastered } = result.summary
    setMessage(learningSaved && gameSaved ? {
      tone: 'ok',
      text: `Restored ${topics} topics and ${mastered} mastered checks.`,
    } : {
      tone: 'error',
      text: 'Some progress is saved for this visit only. Download a backup before leaving.',
    })
  }

  return (
    <div className="mt-4 border-t border-[var(--line)] pt-4">
      <p className="text-xs font-semibold demo-muted mb-2">Back up your progress</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="demo-button demo-button-secondary text-xs"
          onClick={download}
        >
          <Download className="size-4" />
          Download
        </button>
        <button
          type="button"
          className="demo-button demo-button-secondary text-xs"
          disabled={reading}
          onClick={() => input.current?.click()}
        >
          <Upload className="size-4" />
          Restore
        </button>
        <input
          ref={input}
          type="file"
          disabled={reading}
          accept="application/json,.json"
          className="sr-only"
          aria-label="Restore progress from a backup file"
          onChange={(event) => void restore(event.target.files?.[0])}
        />
      </div>
      {preview && (
        <section aria-label="Backup preview" className="mt-3 space-y-2 text-sm">
          <p role="status">Backup contains {preview.summary.topics} completed topics, {preview.summary.mastered} mastered checks and {preview.summary.practiceDays} practice days.</p>
          <p className="demo-muted">Merge keeps your goals and combines progress. Replace overwrites all progress and goals.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="demo-button" onClick={() => apply('merge')}>Merge progress</button>
            <button type="button" className="demo-button demo-button-secondary" onClick={() => apply('replace')}>Replace all</button>
            <button type="button" className="demo-button demo-button-secondary" onClick={() => setPreview(null)}>Cancel</button>
          </div>
        </section>
      )}
      {message && (
        <p
          role={message.tone === 'error' ? 'alert' : 'status'}
          className={`text-xs mt-2 ${message.tone === 'error' ? 'text-red-600' : 'demo-muted'}`}
        >
          {message.text}
        </p>
      )}
    </div>
  )
}
