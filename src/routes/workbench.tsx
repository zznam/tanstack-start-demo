import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowRight, Search } from 'lucide-react'
import { Highlight } from '../components/Highlight'
import { catalogSchema, experimentMatches, tracks } from '../utils/workbench/search'
import { loadExperiments } from '../utils/workbench/serverFns'

export const Route = createFileRoute('/workbench')({
  validateSearch: catalogSchema,
  loader: () => loadExperiments(),
  staleTime: Infinity,
  head: () => ({ meta: [{ title: 'Systems workbench | TanStack Learning Lab' }] }),
  component: WorkbenchCatalog,
})

function WorkbenchCatalog() {
  const catalog = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const query = search.q?.trim() ?? ''
  const groups = catalog.filter(group => !search.track || group.track === search.track).map(group => ({
    ...group, entries: group.entries.filter(entry => experimentMatches(entry, group.track, query)),
  }))
  const count = groups.reduce((sum, group) => sum + group.entries.length, 0)
  return (
    <div className="demo-page space-y-8">
      <header>
        <h1 className="demo-title">Systems workbench</h1>
        <p className="demo-muted max-w-2xl">Choose an experiment, change its inputs, and follow each decision. Pin a run to compare how a different policy or workload changes the result.</p>
      </header>
      <section className="demo-panel grid gap-4 sm:grid-cols-2" aria-label="Find experiments">
        <label className="font-semibold">Search experiments
          <span className="relative block mt-2">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 size-4" />
            <input type="search" placeholder="Title, track, question or input" maxLength={120} className="demo-input" value={search.q ?? ''} onChange={e => {
              const q = e.target.value || undefined
              void navigate({ search: prev => ({ ...prev, q }), replace: true, resetScroll: false })
            }} />
          </span>
        </label>
        <label className="font-semibold">Track
          <select className="demo-select mt-2" value={search.track ?? ''} onChange={e => {
            const track = tracks.find(item => item === e.target.value)
            void navigate({ search: prev => ({ ...prev, track }), resetScroll: false })
          }}>
            <option value="">All tracks</option>
            {tracks.map(track => <option key={track}>{track}</option>)}
          </select>
        </label>
      </section>
      <p role="status" className="text-sm demo-muted">{count} {count === 1 ? 'experiment' : 'experiments'} found</p>
      {(query || search.track) && <Link to="/workbench" search={{}} className="demo-button demo-button-secondary">Clear filters</Link>}
      {groups.filter(group => group.entries.length).map(group => (
        <section key={group.track} aria-label={group.track}>
          <h2 className="text-2xl font-bold mb-4">{group.track}</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {group.entries.map(item => (
              <li key={item.id} className="demo-card">
                <Link to="/workbench/$experimentId" params={{ experimentId: item.id }} search={query ? { q: query, track: search.track } : {}} className="inline-flex items-center gap-2 font-bold">
                  <span><Highlight text={item.title} query={query} /></span><ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                </Link>
                <p className="demo-muted text-sm mt-2"><Highlight text={item.question} query={query} /></p>
                {query && (
                  <p className="demo-muted mt-2 text-xs">
                    Inputs · <Highlight text={item.inputs.join(' · ')} query={query} />
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
