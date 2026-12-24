import { createFileRoute, Link, notFound, useRouterState } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import { compareMetrics } from '../utils/workbench/comparison'
import { loadExperimentRun } from '../utils/workbench/serverFns'
import { ParameterSweep } from '../components/ParameterSweep'
import { experimentSearchSchema } from '../utils/workbench/search'

export const Route = createFileRoute('/workbench_/$experimentId')({
  validateSearch: experimentSearchSchema,
  loaderDeps: ({ search: { inputs, baseline, sweep, against, measure } }) =>
    ({ inputs, baseline, sweep, against, measure }),
  loader: async ({ params, deps }) => {
    if (params.experimentId.length > 100) throw notFound()
    const experiment = await loadExperimentRun({ data: { id: params.experimentId, ...deps } })
    if (!experiment) throw notFound()
    return experiment
  },
  head: ({ loaderData }) => ({ meta: [{ title: (loaderData?.title ?? 'Experiment') + ' | Systems workbench' }] }),
  component: ExperimentPage,
})

function ExperimentPage() {
  const { id, track, title, question, controls, values, report, comparison, sweep } = Route.useLoaderData()
  const { q, track: filter } = Route.useSearch()
  const navigate = Route.useNavigate()
  const pending = useRouterState({ select: state => state.isLoading })
  const runKey = JSON.stringify([id, values])
  const metrics = compareMetrics(report.metrics, comparison?.metrics ?? [])
  const changed = metrics.filter(metric => metric.change !== 'Unchanged').length
  return (
    <div className="demo-page space-y-6 wrap-anywhere">
      <header>
        <Link to="/workbench" search={q ? { q, track: filter } : { track }} className="inline-flex items-center gap-2 text-sm mb-5">
          <ArrowLeft aria-hidden="true" className="size-4" />{q ? 'Back to search results' : track + ' experiments'}
        </Link>
        <h1 className="demo-title">{title}</h1>
        <p className="demo-muted max-w-2xl">{question}</p>
      </header>
      {/* Reloads must use the run URL, even when a browser remembers earlier edits. */}
      <form autoComplete="off" className="demo-panel" key={runKey} onSubmit={e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const inputs = Object.fromEntries(controls.map(c => [c.key, Number(form.get(c.key))]))
        void navigate({ search: prev => ({ ...prev, inputs }), resetScroll: false })
      }}>
        <fieldset disabled={pending} className="space-y-5">
          <legend className="text-xl font-bold">Experiment inputs</legend>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {controls.map(c => (
              <label key={c.key} className="text-sm font-semibold">
                {c.label}{c.unit && ' (' + c.unit + ')'}
                <input type="number" name={c.key} defaultValue={values[c.key]} required min={c.min} max={c.max} step={1} className="demo-input mt-2" />
                <span className="demo-muted text-xs font-normal">{c.min} to {c.max}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-3 items-center">
            <button type="submit" className="demo-button">Run experiment</button>
            <button type="button" className="demo-button demo-button-secondary" onClick={e => {
              const form = e.currentTarget.form!
              for (const c of controls) (form.elements.namedItem(c.key) as HTMLInputElement).value = String(c.initial)
              void navigate({ search: prev => ({ ...prev, inputs: undefined }), resetScroll: false })
            }}>Run defaults</button>
          </div>
        </fieldset>
      </form>
      <section className="demo-panel space-y-4" aria-labelledby="outcome-heading" aria-busy={pending}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="outcome-heading" className="text-xl font-bold">Run outcome</h2>
          <button type="button" className="demo-button demo-button-secondary" disabled={pending} onClick={() => void navigate({
            search: prev => ({ ...prev, baseline: comparison ? undefined : values }), resetScroll: false,
          })}>{comparison ? 'Remove baseline' : 'Pin as baseline'}</button>
        </div>
        <p className="text-sm demo-muted"><strong>Run inputs</strong> · {controls.map(c => c.label + ' = ' + values[c.key]).join(' · ')}</p>
        {comparison && <p className="text-sm demo-muted"><strong>Pinned inputs</strong> · {controls.map(c => c.label + ' = ' + comparison.values[c.key]).join(' · ')}</p>}
        {comparison && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-sm font-semibold">{changed} of {metrics.length} metrics changed from baseline</p>
            <button type="button" className="demo-button demo-button-secondary" disabled={pending}
              onClick={() => void navigate({
                search: prev => ({ ...prev, inputs: comparison.values, baseline: values }), resetScroll: false,
              })}>Swap runs</button>
          </div>
        )}
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {metrics.map(metric => (
            <div key={metric.label} className="rounded-xl border border-[var(--line)] p-3">
              <dt className="flex flex-wrap justify-between gap-2 text-sm demo-muted">
                <span>{metric.label}</span>
                {comparison && <span className="font-semibold tabular-nums">
                  <span className="sr-only">Change from baseline </span>{metric.change}
                </span>}
              </dt>
              <dd className="text-lg font-bold">{metric.value ?? '—'}</dd>
              {comparison && <dd className="text-sm demo-muted">Baseline: {metric.baseline ?? '—'}</dd>}
            </div>
          ))}
        </dl>
        <p>{report.takeaway}</p>
        {comparison && <TraceDifference />}
      </section>
      <details className="demo-panel">
        <summary className="cursor-pointer font-bold">Decision trace ({report.steps.length})</summary>
        <ol className="mt-4 divide-y divide-[var(--line)]">
          {report.steps.map((step, index) => (
            <li key={index} className="py-3 grid gap-2 sm:grid-cols-[4rem_1fr]">
              <span className="font-mono text-sm demo-muted"><span className="sr-only">Trace position </span>{step.at}</span>
              <div><strong>{step.action}</strong><p className="text-sm demo-muted mt-1">{step.detail}</p></div>
            </li>
          ))}
        </ol>
      </details>
      <ParameterSweep
        experimentId={id} controls={controls} values={values} sweep={sweep} pending={pending}
        onChange={(key, measure, against) => void navigate({
          search: prev => ({ ...prev, sweep: key, measure, against }), resetScroll: false,
        })}
      />
    </div>
  )
}

function TraceDifference() {
  const { traceDifference: difference } = Route.useLoaderData()
  if (!difference) return <p className="text-sm demo-muted">Both runs have identical traces.</p>
  return (
    <div className="space-y-2 border-t border-[var(--line)] pt-4">
      <h3 className="font-bold">First trace difference at step {difference.step}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['current', 'baseline'] as const).map(side => {
          const step = difference[side]
          return (
            <div key={side} className="text-sm">
              <strong>{side === 'current' ? 'Current run' : 'Baseline'}</strong>
              <p className="demo-muted">{step ? step.at + ' · ' + step.action + ' · ' + step.detail : 'Trace ended'}</p>
            </div>
          )
        })}
      </div>
    </div>
  )
}
