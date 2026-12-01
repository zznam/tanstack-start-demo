import { Link } from '@tanstack/react-router'
import type { Control, SweepResult } from '../utils/workbench/types'

type Props = {
  experimentId: string
  controls: Control[]
  values: Record<string, number>
  sweep?: SweepResult
  pending: boolean
  onChange: (key?: string, measure?: string) => void
}

export function ParameterSweep({ experimentId, controls, values, sweep, pending, onChange }: Props) {
  const control = controls.find((item) => item.key === sweep?.controlKey)
  return (
    <section className="demo-panel space-y-4" aria-labelledby="sweep-heading" aria-busy={pending}>
      <h2 id="sweep-heading" className="text-xl font-bold">
        Parameter sweep
      </h2>
      <p className="text-sm demo-muted">
        Vary one input while holding the others at their run values. Large ranges show up to eight samples, including
        the endpoints and current value.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="min-w-0 text-sm font-semibold">
          Input to vary
          <select
            className="demo-select mt-2"
            disabled={pending}
            value={sweep?.controlKey ?? ''}
            onChange={(e) => onChange(e.target.value || undefined)}
          >
            <option value="">Select an input</option>
            {controls.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {sweep && (
          <label className="min-w-0 text-sm font-semibold">
            Metric to compare
            <select
              className="demo-select mt-2"
              disabled={pending}
              value={sweep.metricLabel}
              onChange={(e) => onChange(sweep.controlKey, e.target.value)}
            >
              {sweep.metricLabels.map((label) => (
                <option key={label}>{label}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {sweep && control && (
        <table className="w-full table-fixed wrap-anywhere text-left text-sm">
          <caption className="sr-only">
            {sweep.metricLabel} by {control.label}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="py-2 pr-3">
                {control.label}
                {control.unit && ' (' + control.unit + ')'}
              </th>
              <th scope="col" className="py-2 pr-3">
                {sweep.metricLabel}
              </th>
              <th scope="col" className="py-2">
                Run
              </th>
            </tr>
          </thead>
          <tbody>
            {sweep.rows.map((row) => (
              <tr key={row.input} className="border-t border-[var(--line)]">
                <th scope="row" className="py-2 pr-3 tabular-nums">
                  {row.input}
                </th>
                <td className="py-2 pr-3">{row.value ?? 'Unavailable'}</td>
                <td className="py-2">
                  {row.input === values[control.key] ? (
                    'Current run'
                  ) : (
                    <Link
                      to="/workbench/$experimentId"
                      params={{ experimentId }}
                      search={(prev) => ({ ...prev, inputs: { ...values, [control.key]: row.input } })}
                      resetScroll={false}
                      aria-label={'Inspect run with ' + control.label + ' set to ' + row.input}
                    >
                      Inspect run
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
