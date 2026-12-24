import { Link } from '@tanstack/react-router'
import type { Control, SweepResult } from '../utils/workbench/types'

type Props = {
  experimentId: string
  controls: Control[]
  values: Record<string, number>
  sweep?: SweepResult
  pending: boolean
  onChange: (key?: string, measure?: string, against?: string) => void
}

export function ParameterSweep({ experimentId, controls, values, sweep, pending, onChange }: Props) {
  const control = controls.find((item) => item.key === sweep?.controlKey)
  const columns = sweep?.columns
  const second = controls.find((item) => item.key === columns?.controlKey)
  return (
    <section className="demo-panel space-y-4" aria-labelledby="sweep-heading" aria-busy={pending}>
      <h2 id="sweep-heading" className="text-xl font-bold">
        Parameter sweep
      </h2>
      <p className="text-sm demo-muted">
        Vary one input to compare up to eight samples.
        {controls.length > 1 && ' Add a second input to compare up to five values on each axis.'}
        {' Each range includes the endpoints and current value.'}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="min-w-0 text-sm font-semibold">
          Input to vary
          <select autoComplete="off"
            className="demo-select mt-2"
            disabled={pending}
            value={sweep?.controlKey ?? ''}
            onChange={(e) => {
              const key = e.target.value
              if (!key) onChange()
              else onChange(key, sweep?.metricLabel, second?.key === key ? undefined : second?.key)
            }}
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
            <select autoComplete="off"
              className="demo-select mt-2"
              disabled={pending}
              value={sweep.metricLabel}
              onChange={(e) => onChange(sweep.controlKey, e.target.value, second?.key)}
            >
              {sweep.metricLabels.map((label) => (
                <option key={label}>{label}</option>
              ))}
            </select>
          </label>
        )}
        {sweep && controls.length > 1 && (
          <label className="min-w-0 text-sm font-semibold">
            Second input
            <select autoComplete="off"
              className="demo-select mt-2"
              disabled={pending}
              value={second?.key ?? ''}
              onChange={(e) => onChange(sweep.controlKey, sweep.metricLabel, e.target.value || undefined)}
            >
              <option value="">Single input</option>
              {controls
                .filter((item) => item.key !== sweep.controlKey)
                .map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      {sweep && control && second && columns && (
        <div className="space-y-2">
          <p className="text-sm demo-muted">
            Select a value to inspect that run. Rows vary {control.label}. Columns vary {second.label}.
          </p>
          <div role="region" aria-label="Two-input sweep results" tabIndex={0} className="overflow-x-auto">
            <table className="w-full min-w-max text-left text-sm">
              <caption className="sr-only">
                {sweep.metricLabel} by {control.label} and {second.label}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="max-w-44 px-2 py-2">
                    {control.label}
                  </th>
                  {columns.inputs.map((input) => (
                    <th scope="col" className="px-2 py-2" key={input}>
                      {input}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sweep.rows.map((row) => (
                  <tr key={row.input} className="border-t border-[var(--line)]">
                    <th scope="row" className="px-2 py-2">
                      {row.input}
                    </th>
                    {columns.inputs.map((input, index) => {
                      const result = row.cells?.[index] ?? 'Unavailable'
                      const current = row.input === values[control.key] && input === values[second.key]
                      return (
                        <td key={input} className="px-2 py-2 max-w-48 wrap-anywhere align-top">
                          {current ? (
                            <strong>
                              {result}
                              <span className="block text-xs">Current run</span>
                            </strong>
                          ) : (
                            <Link
                              to="/workbench/$experimentId"
                              params={{ experimentId }}
                              search={(prev) => ({
                                ...prev,
                                inputs: { ...values, [control.key]: row.input, [second.key]: input },
                              })}
                              resetScroll={false}
                              aria-label={`Inspect ${control.label} ${row.input}, ${second.label} ${input}: ${result}`}
                            >
                              {result}
                            </Link>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {sweep && control && !second && (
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
