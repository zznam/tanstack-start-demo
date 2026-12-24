# TanStack Start Learning Lab

An interactive learning project with 15 TanStack topics and a Systems workbench with 210 executable experiments across sixteen tracks. The lessons cover typed routing, server functions, caching, optimistic concurrency, resilient parallel loading, idempotent mutations, cursor pagination, circuit breakers, and transactional event delivery. Built with React, TanStack Start, Vite, Tailwind CSS, and Nitro's Node server preset.

Inspired by the [TanStack Start announcement](https://tanstack.com/blog/tanstack-start-1-0). The articles are sample data, and this demo is not a production content platform.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fzznam%2Ftanstack-start-demo)

## Run locally

Use Node.js **22.18 or newer** and **pnpm 10.28.2**. Install dependencies from the lockfile before starting:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://localhost:3000`. For the production Node server:

```sh
pnpm build
pnpm start
```

The server defaults to port 3000; use `PORT=3001 pnpm start` to change it. `pnpm preview` also previews the generated Nitro bundle.

## Explore the demos

- `/`: searchable topic catalog with difficulty filters, estimated lesson times, prerequisites, completion controls, and a suggested next topic. Search, level, and hide-completed filters live in a validated URL so refresh, sharing, and browser history preserve the selection. Progress is versioned and saved only in this browser; blocked storage falls back to memory for the current visit. Corrupt progress is ignored. The Topics menu groups every lesson by level on desktop and mobile.
- `/gamification`: Learning Quest ties existing lesson completion to XP, levels, three quest tracks, and six achievement badges. Every lesson links directly to its own question through **Practice this lesson**. Knowledge collector unlocks after six distinct correct checks, and Full recall unlocks after all 15. The checks offer explanations, lesson links, and a one-time 50 XP reward per check. A rotating three-check daily challenge offers first-attempt scoring, explanations, lesson review links, and replay without duplicate XP. Its in-progress round resets on navigation, reload, or local midnight. Save checks to a personal practice list and focus on reviews due today. Correct reviews return after 1, 3, 7, then 14 days; early or repeated practice does not advance the schedule, and a missed answer resets it to today without removing earned XP. Older mastered checks start due for review. A selectable 28-day calendar shows correct checks and lesson links for each date. Focus practice on all checks, saved checks, due reviews, unmastered checks, or checks not practiced today; answer feedback stays visible as the queue updates. Configurable daily and weekly goals, local-calendar streaks, a seven-day activity view, and a personal-best streak track distinct correct checks. Weekly missions run Monday–Sunday, count days with at least one correct check, and retain your chosen 3-, 5-, or 7-day target; practice history and personal bests cover the last 366 days. Existing saved progress is preserved. Rewards remain local to this browser, tolerate corrupt storage, sync between tabs, and fall back to memory when storage is blocked. Undoing lesson completion removes its XP; repeat answers never multiply rewards. Practice does not mark lessons complete.
- `/updates`: recent app changes with links to the affected lessons and source history.
- `/features/routing`: validated URL search, categories, sorting, intent preloading, and interactive error/404 boundaries.
- `/features/routing/posts/1`: a real article detail route with server-backed likes and a back link that preserves search state. The filename's `routing_` keeps the detail page independent of the list component.
- `/features/server-functions`: create sample posts through validated POST server functions, update likes, and trigger an intentional server error.
- `/features/middleware`: client/server telemetry with an actual request ID, server processing interval, and browser round trip. The fixed identity token is an **authentication simulation**, not access control. Clock differences affect the displayed client/server timestamp delta.
- `/features/isomorphic`: compare a server function's server environment with a browser call to `createIsomorphicFn`. The browser call makes no RPC request.
- `/features/execution-modes`: compare route configurations. Open `/features/execution-modes/spa` for `ssr: false` or `/features/execution-modes/hybrid` for `ssr: 'data-only'`.
- `/features/streaming`: render the page shell while a separate 1500 ms simulated query resolves through `defer`, `Suspense`, and `Await`.
- `/features/server-context`: inspect the current request's URL and allowlisted headers. IP addresses are shown as unavailable when the adapter does not provide one; forwarded headers are not trusted automatically.
- `/features/agent-dx`: illustrative examples of type checking and the optional TanStack Intent workflow.
- `/features/caching`: real Router loader caching with project-specific `loaderDeps`, a 60-second freshness window, server mutations that deliberately leave cached snapshots unchanged, and scoped invalidation. Switch projects to observe cache reuse, then revalidate to reconcile the loader snapshot with the server.
- `/features/optimistic`: optimistic task changes with 800 ms of simulated server latency, rejected-write rollback, a real competing server edit, and atomic version checks in the in-memory store. Transport errors block further writes until a fresh read resolves the uncertain outcome.
- `/features/parallel`: compare sequential and parallel server service calls with measured timing bars. `Promise.allSettled` preserves successful results during optional failures; a required catalog failure blocks the core dashboard. Requests start only when the experiment is run.
- `/features/idempotency`: reserve sample seats with a stable request key, replay the original receipt, reject key/payload conflicts, send concurrent duplicates, and recover after an actual commit followed by a simulated response error. The URL preserves the request key and quantity through reloads. An uncertain response locks quantity changes and new keys until the same request is retried.
- `/features/pagination`: read one changing server feed through offset and composite timestamp/ID cursors. Insert or delete newest events between pages to expose repeats and skipped rows. Cursor validation binds the position to a workspace and feed generation; restart recovers from invalid or expired cursors. Page-size changes restart traversal.
- `/features/resilience`: shipping quotes with bounded retries, a total deadline, a circuit breaker, and recovery probes. Five failure scenarios run on the server with a deterministic virtual clock; controls compare policy choices and the event trace explains each decision. No carrier API is called.
- `/features/outbox`: a $49 order-to-invoice workflow with direct publishing versus an atomic order/outbox commit. Six scenarios cover healthy delivery, producer rollback, post-commit crashes, acknowledgement loss, consumer rollback, and poison events. Toggle consumer deduplication to observe duplicate invoices. The model uses fresh in-memory snapshots in one invocation, not a database or queue.
- `/about`: project and ecosystem background.

On the initial request, default SSR runs the loader and component on the server. `data-only` runs the loader there but renders the component in the browser. `ssr: false` runs both in the browser. **Later client navigations run route loaders in the browser**; `createServerFn` is the boundary that keeps server work on the server. Bot requests may wait for all deferred content instead of receiving the progressively streamed response a browser receives.

## Systems workbench

Open `/workbench` to search titles, questions, experiment IDs, tracks and input labels. Words can match in any order across fields. Try **allowance watermarks** and use **Back to search results** after a run to return to the same query and track. Each experiment opens at `/workbench/<experimentId>` with a runnable model, adjustable integer inputs, outcome metrics, and a decision trace.

For example, open `/workbench/quorum-intersection` and choose **Pin as baseline**. With five replicas, three write acknowledgements and three read responses guarantee at least one shared replica. Lower write acknowledgements to two and choose **Run experiment**. The minimum overlap drops to zero, and the trace shows a read returning the older version. Share the resulting URL to reproduce both the current run and its baseline.

At `/workbench/bm25-length-normalization`, set length normalization to 0. The 90-word manual ranks first because it mentions “router” seven times. Set normalization to 10 (a BM25 coefficient of 1.0) and run again. The 12-word note now ranks first with just two mentions.

Pinned comparisons show signed differences for numeric metrics, flag text changes and keep metrics unique to either run visible. The first differing trace step shows both events. **Swap runs** reverses the comparison while keeping the sweep settings.

Use **Parameter sweep** to vary one input while keeping the others at their last run values. Choose a metric to compare up to eight samples, including both endpoints and the current value. Choose **Inspect run** on a sample to see its full trace. The URL preserves the selected input and metric along with the current experiment settings.

For example, open `/workbench/rice-quotient-remainder` with its default samples. Sweep **Remainder width k (bits)** and compare **Payload bits**. Moving from zero remainder bits to two cuts the payload from 25 bits to 18. The trace shows how the shorter unary prefix for the final sample offsets the cost of the fixed remainder bits.

Choose **Second input** to compare two controls in a matrix of up to five rows and five columns. Each axis includes its endpoints and current run value. The other controls keep their last run values. Select a cell to open its trace and compare it with the pinned baseline. Sharing the URL preserves the selected axes, metric, inputs and baseline.

For a reproducible example, open `/workbench/convex-minkowski-sum?sweep=width&against=radius&measure=Footprint%20area` and pin the default run. A rectangle of width 4 swept by a diamond of radius 2 covers 40 square units. Select row 4, column 0. Its zero-radius brush covers 8 square units, with 40 still shown as the baseline.

| Track | Experiments | Models |
| --- | ---: | --- |
| Data systems | 14 | MVCC snapshot reads, write-ahead log recovery, snapshot write skew, LSM tombstone compaction, B+ tree range scans, memory-bounded hash joins, rendezvous shard migration, Bloom filters, external merge sorting, zone-map pruning, wait-for graph deadlocks, run-length encoding, SQL window frames, count-min sketches |
| Distributed systems | 14 | Quorum intersection, vector clocks, fencing tokens, causal delivery, push gossip, consistent hashing, observed-remove sets, Merkle range repair, two-phase commit recovery, Raft election voting, Chandy–Lamport snapshots, monotonic session reads, accrual failure detection, checkpoint barrier alignment |
| Scheduling and capacity | 14 | Deficit round robin, first-fit placement, earliest-deadline-first scheduling, autoscaler stabilization, work stealing, deadline-aware admission, token-bucket rate limiting, critical-path analysis, priority inheritance, size-or-time microbatching, dominant resource fairness, reservation-safe backfilling, AIMD concurrency control, rolling update budgets |
| Stream processing | 12 | Event-time watermarks, session window merging, temporal table enrichment, checkpoint replay and sink commits, consumer partition rebalancing, bounded sequence reordering, changelog materialization, credit-based flow control, timed event pattern matching, distinct visitor estimation, reservoir sampling, interval stream joins |
| Memory management | 13 | Two-level address translation, address-space-tagged TLBs, CLOCK page replacement, working-set demand, copy-on-write forks, buddy allocation, slab size-class reuse, first-fit heap coalescing, NUMA first-touch placement, generational write barriers, mark-compact pointer repair, Cheney copying collection, set-associative cache conflicts |
| Search and retrieval | 13 | BM25 document ranking, reciprocal rank fusion, positional phrase matching, edit-distance correction, synonym graph expansion, posting-list intersection with skips, diversity-aware reranking, quantized vector ranking, character n-gram matching, frequency-ranked prefix completion, Rocchio relevance feedback, precision and recall thresholds, drill-sideways facet counts |
| Compilers and runtimes | 13 | Longest-match tokenization, operator precedence parsing, lexical binding and closures, constant propagation and folding, liveness-based dead-code elimination, linear-scan register allocation, loop-carried SSA phi nodes, peephole bytecode rewriting, profile-guided inlining, loop-invariant code motion, branching bytecode interpretation, polymorphic inline caches, profile-guided block layout |
| Graph algorithms | 13 | Weighted shortest paths, topological build waves, strongly connected components, maximum flow and minimum cuts, bipartite worker matching, minimum spanning trees, bridge detection, random-surfer link ranking, conflict graph coloring, Euler walks, transitive reduction, exact multi-stop tours, farthest-first depot placement |
| Browser rendering | 13 | Cascade layer resolution, Flex shrink redistribution, Fractional grid track sizing, Nested container query selection, Stacking context paint order, Clipped repaint damage, Layout shift impact and distance, Intersection observer thresholds, Variable-height list windowing, Responsive image candidates, Animation frame deadlines, Greedy text line wrapping, Scroll anchor compensation |
| Encoding and compression | 13 | Canonical Huffman codes, LZ77 sliding-window matches, LZW dictionary growth, Burrows–Wheeler block transform, Move-to-front rank coding, Rice quotient and remainder coding, ZigZag signed varints, Arithmetic interval coding, Delta-of-delta timestamps, Frame-of-reference bit packing, UTF-8 scalar encoding, Hamming single-error correction and double-error detection, XOR shard erasure recovery |
| Software verification | 13 | Pairwise test generation, Decision independence evidence, Boundary-value testing, Mutation testing a discount, Coverage-preserving suite selection, Finite-state invariant checking, Partial-order reduction, Delta debugging an editor trace, Shrinking a failed round-trip property, Contract refinement, Generated state-machine coverage, Flaky-test retry probability, Metamorphic tests for a median |
| Observability | 13 | Histogram tail latency, Multi-window error budget alerts, Trace retention under a fixed budget, Exclusive span wall time, Metric label cardinality budgets, Counter rates across restarts, Robust latency anomaly scores, Traffic-weighted service indicators, Alert hold time and missing telemetry, Alert notification coalescing, Cross-host clock calibration, Online log template discovery, Retention rollups and hidden peaks |
| Numerical methods | 13 | Bracketed root bisection, Adaptive Simpson integration, Finite-precision pivoting, Conjugate gradient iterations, Power iteration and spectral gap, Barycentric interpolation near endpoints, Euler stability for decay, Velocity Verlet energy tracking, Finite differences and cancellation, Householder weighted least squares, Quasi-Monte Carlo disk area, Golden-section minimization, Interval range subdivision |
| Computational geometry | 13 | Monotone-chain convex hull, Winding-number point location, Closed line-segment intersection, Polygon half-plane clipping, Ear clipping a concave polygon, Bounded Voronoi cell, Divide-and-conquer closest pair, Rotating-calipers diameter, Delaunay diagonal legalization, Adaptive Bézier flattening, Douglas–Peucker path simplification, Convex Minkowski sum, Minimum enclosing disk |
| Concurrent programming | 13 | Condition variable wakeups, Reusable worker barriers, Reader–writer lock admission, False sharing between counters, Buffered channels and rendezvous, Parallel exclusive prefix scan, Floating-point reduction order, Shared and private histograms, Fork–join grain size, Read-copy-update grace periods, Compare-and-exchange contention, Co-ranked parallel merge, Nested waits in a thread pool |
| Digital signal processing | 13 | Tone folding under sampling, Windowing and spectral leakage, PCM quantization and overload, Echo from an impulse response, One-pole filter settling, Anti-alias filtering before decimation, Pitch ambiguity in autocorrelation, Overlap-add reconstruction gain, Rational resampling phases, Haar wavelet detail shrinkage, Adaptive reference-noise cancellation, Mid-side stereo and mono cancellation, Compressor attack and release |

Each run executes a deterministic simulation in a server function using a fresh sample workload. Trace positions represent model events or virtual time. Each control displays its accepted range. The server applies the experiment's defaults for missing or out-of-range inputs and ignores unknown controls.

## Data and hosting limits

Post data is shared by visitors to a single server process, kept in memory, and capped at 100 posts. It resets on restart and is not synchronized between instances. Input lengths and whitespace are validated on the client and server. Use a database, authentication, and abuse controls before adapting mutations for real user data.

Caching and optimistic labs use disposable workspaces named by a UUID in the URL. The server keeps at most 200 workspaces, removes entries after 30 minutes of inactivity, and evicts the least recently used entry at capacity. Reloads preserve a workspace while its server entry exists; restarting the server resets it. The URL is a demo identifier, not an authorization boundary: anyone with it can operate on the same sample data. Workspaces contain only seeded demo values. Reloading also creates a fresh browser Router cache. Real deployments need durable, appropriately scoped storage and database-level conditional writes for concurrency control.

Each advanced lesson includes prerequisites, executable controls, a source pattern, a practice challenge with a revealable explanation, and links to official documentation. Timing estimates describe learning time; service delays are explicitly simulated.

Every topic includes inline completion controls and a link to the next lesson. Completion updates the same browser-local progress and XP used by the catalog and Learning Quest, and can be undone. The navigation menu closes when the route changes, including keyboard navigation and browser history.

Use **Download** on the home page to back up lesson and practice progress. **Restore** previews a file up to 1 MB. **Merge progress** combines completed lessons, mastered checks, saved checks and practice days while keeping this browser’s goals. The latest review wins, with the earlier due date breaking same-day ties. **Replace all** asks for confirmation before overwriting progress and goals. Download a fresh backup if the browser reports a temporary save.

If browser storage becomes unavailable after progress has loaded, the app keeps its last known progress for the current visit. Unsaved work in that tab is protected from storage changes in other tabs, and completion controls display a temporary-save notice. A later successful edit saves that tab's progress again; while saving is blocked, reloads or closing the tab can lose unsaved changes. Normal cross-tab synchronization continues when storage is available. Article creation also preserves draft edits made while an earlier submission is still pending.

The idempotency and pagination pages offer isolated server walkthroughs for serverless hosting: each sequence runs against a fresh store within one invocation. They demonstrate concurrent duplicates, response-loss recovery, payload conflicts, and insertion/deletion pagination drift without claiming cross-request persistence. The live workspaces below them are intended for a single-process server. Mutations include the generation observed when loading the workspace; a different instance or expired workspace rejects the write before its side effect, and the UI pauses live writes. Cursor reads likewise reject a different generation. Production concurrency requires durable shared storage.

The live idempotency and pagination labs share a separate store capped at 100 disposable workspaces with the same 30-minute idle expiry and least-recently-used eviction. Each holds 20 sample seats (at most 20 successful receipts) and at most 40 feed events. Idempotency records last only as long as that workspace; they do not survive process restarts or coordinate multiple instances. The demo commits synchronously in one process; a real service needs a durable transaction, unique scoped keys, authenticated access, and a retention policy. Cursor encoding is not authorization. Keyset traversal uses immutable sort keys and does not provide a database snapshot or a database performance benchmark.

The runnable configuration targets Node/Nitro. Hosting examples describe options; they do not switch adapters or prove deployment compatibility. Browser theme choice survives reloads when storage is available and remains usable when storage is blocked. Production builds omit the developer-tools UI and stack-trace control.

## Validation

Interactive inputs and buttons stay natively disabled while the page prepares its event handlers, then enable together. A short readiness message explains the wait. This prevents pre-hydration typing, filter edits, and RPC clicks from being accepted and lost. Lessons and ordinary links remain readable and navigable without JavaScript; interactive controls explain that JavaScript is required.

```sh
pnpm check       # regenerate routes, strict TypeScript, data regression tests
pnpm build       # production client and SSR bundles
pnpm exec playwright install chromium firefox webkit  # once, for browser tests
pnpm test:e2e    # production server; Chromium desktop/mobile, Firefox, WebKit
pnpm test:e2e:chromium  # faster desktop and touch-mobile feedback
pnpm test:e2e:report    # open the latest HTML report
pnpm audit
```

`pnpm verify` runs the checks, build, and browser tests in sequence. Port 3100 must be free. Browser tests exercise page rendering, accessibility scans, search/detail navigation, create/like RPCs, middleware telemetry, request metadata, error states, themes with blocked storage, selective SSR response contents, progressive streaming, topic discovery and progress persistence, gamification rewards and undo, quiz feedback and one-time XP, daily goals and midnight rollover, challenge scoring/replays and keyboard flow, focused-practice queues and empty states, spaced-review scheduling and miss recovery, saved-check lists and cross-tab sync, 28-day history selection and lesson navigation, weekly goals and Monday rollover, saved-progress migration, cross-tab practice sync and blocked storage, cache reuse/invalidation, optimistic rollback and conflict recovery, uncertain transport failures, parallel service degradation, idempotent retries after lost responses, concurrent deduplication, cursor/offset drift during mutations, pagination recovery, shipping retry budgets, circuit transitions, scenario transport recovery, atomic outbox writes, acknowledgement-loss redelivery, consumer deduplication, and retained failed events. The all-pages check derives lesson routes from the catalog. Advanced pages are checked in dark mode and at 320, 768, 1280, and 1920 pixels. Failures retain screenshots and traces under `test-results/`; the HTML report is in `playwright-report/`.

Additional regressions cover lesson completion without returning to the catalog, keyboard/history menu dismissal, edits made during a pending article submission, and preserving existing progress when storage reads or writes fail mid-visit and another tab changes its saved data.

The workbench model tests run with `pnpm test`. They check algorithm outcomes and boundary cases for all sixteen tracks. The browser suite exercises search, track filtering, pinned comparisons, one- and two-input sweeps, URL replay, invalid settings, unknown experiments, and narrow-screen accessibility. [Workbench browser tests](tests/e2e/workbench.spec.ts)

The complete suite also checks keyboard skip navigation, cross-tab theme changes, clipboard recovery, literal rendering of submitted article text, recovery from failed route loaders, actual two-tab edit conflicts, committed writes with lost responses, sold-out receipt replay, and empty/exhausted feeds. Daily-challenge results can open the exact check in the practice workshop with keyboard focus; recovering a missed answer keeps the original round score and awards mastery XP only once.

The [E2E guide](tests/e2e/README.md) maps journeys to suites and explains focused runs, test isolation, and failure artifacts. GitHub Actions runs the same checks and build for pull requests and main-branch pushes. Pull requests run the desktop and mobile Chromium projects and `main` adds Firefox and WebKit, with one isolated job per browser project and uploaded HTML reports and traces. CI rejects focused tests and flaky retries; locally tests run without retries.

The targeted `postcss-selector-parser` override patches the parser used by Tailwind Typography. Keep it until Typography adopts a patched parser, then remove it and rerun the build and accessibility/browser checks.

The `seroval` override selects patched version 1.6.11 for every transitive copy, fixing [GHSA-f86p-h4j2-7qgj](https://github.com/lxsmnsyc/seroval/security/advisories/GHSA-f86p-h4j2-7qgj). Remove it once the dependency tree resolves entirely to patched versions without the override. CI runs `pnpm audit --audit-level=moderate` before browser installation and verification.

## Source layout

Both `pnpm generate-routes` and `pnpm build` must reproduce the committed `src/routeTree.gen.ts` byte-for-byte. The CLI configuration mirrors TanStack Start's type-registration footer; the Vite plugin supplies that footer itself, so its additional user footer is empty. CI checks the generated file after both commands. When changing routes, regenerate and commit the route tree; do not edit it by hand. A future Start upgrade that changes the footer must update the CLI configuration and regenerate the file together.

- `src/routes/`: file-based routes; `src/routeTree.gen.ts` is generated.
- `src/utils/serverFns.ts`: server RPC entry points.
- `src/utils/postSchemas.ts`: shared form and URL validation.
- `src/utils/postStore.server.ts`: bounded demo store with independent snapshots.
- `src/utils/learningTopics.ts` and `useLearningProgress.ts`: shared curriculum, search, and local completion state.
- `src/components/LessonProgress.tsx` and `src/utils/browserProgressStore.ts`: shared lesson completion controls and resilient browser-local storage snapshots.
- `src/utils/gamification.ts` and `useGameProgress.ts`: knowledge checks, deterministic rewards, validated local practice history, daily challenges, focused practice, weekly missions, saved checks, spaced-review schedules, activity history, and browser subscriptions.
- `src/utils/labServerFns.ts` and `labStore.server.ts`: validated advanced RPCs and bounded workspace state.
- `src/utils/parallelLab.ts`: measured service orchestration, with an injectable clock for deterministic regression tests.
- `src/utils/workbench/` contains the sixteen experiment collections, model contracts, registry, and validated run and catalog server functions. `src/routes/workbench.tsx` renders the catalog and `src/routes/workbench_.$experimentId.tsx` renders individual runs.
- `src/utils/reliabilityModels.ts`, `reliabilityServerFns.ts`, and `reliabilityStore.server.ts`: validated idempotency and pagination contracts, real server mutations, and bounded disposable storage.
- `src/utils/resilienceLab.server.ts` and `resilienceServerFns.ts`: bounded shipping-policy simulation and its validated server entry point. `ScenarioRunner` displays metrics and an expandable event trace.
- `src/utils/outboxLab.server.ts` and `outboxServerFns.ts`: atomic producer/consumer model, bounded relay attempts, and validated delivery scenarios. Production examples show the SQL transaction and unique-key requirements.
- `src/utils/catalogSearch.ts` and `recentChanges.ts`: shareable catalog filters and curated app updates.
- `src/utils/middleware.ts`: timing and simulated identity middleware.
- `src/components/`: shared shell, clipboard feedback, themes, and error views.
- `tests/`: data tests and production browser regressions.

TanStack Intent is optional. The Agent DX page illustrates its workflow; this checkout does not include generated `AGENTS.md` or `CLAUDE.md` integration files. Check the [Intent documentation](https://tanstack.com/intent) before configuring it for your agent.
