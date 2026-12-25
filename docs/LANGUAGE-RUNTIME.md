# Headless programmable views · Stage 3D.2

For Stage 3D.3 see [presentation, sections and commands](LANGUAGE-PRESENTATION.md). The scope and counts below describe Stage 3D.2.

The [edition 1 specification](LANGUAGE-SPEC.md) describes the whole language. This increment stops after [gate 2](LANGUAGE-DESIGN.md#2-pure-functions-typed-collections-and-source-selection). JSON v1 and native views share a planner and a recursive projection traversal. For the integrated Firefox application see [Stage 3D.4](NATIVE-WORKSPACE.md).

## Run against a retained batch

After `npm run build`, run this as a module from the checkout. The host supplies the entire library allowlist and reads the two synthetic files once.

```js
import {readFileSync} from 'node:fs'
import {readOrg, orgLibraryInputs} from './dist/org/index.js'
import {compileReorg, projectReorg} from './dist/language/index.js'

const text = readFileSync('libraries/org.reorg','utf8')
const libraries = {org:{text,revision:'1'}}
const pins = {org:'1'}
const program = compileReorg(`(view visit
  (use org as o)
  (param day Date (today))
  (from (sources "org"))
  (expand slot (o/on-date (o/agenda-slots record) day))
  (sort slot.time .title)
  (format (concat (coalesce slot.time "—") " " .title)))`, {libraries,pins})
const batch = await readOrg({
  studio:'examples/workspace/studio.org', events:'examples/workspace/events.org'
})
const {snapshots, descriptors} = orgLibraryInputs(batch, {
  studio:'studio.org', events:'events.org'
})
for (const day of ['2026-09-14','2026-09-15']) {
  const {tree} = projectReorg(snapshots,program,{descriptors,params:{day}})
  console.log(day,tree[0].children.map(row=>row.text))
}
```

Supply `today` as a checked YYYY-MM-DD string to use the default. Without it, an actual call to `today` fails. The caller chooses the civil date in its intended zone. There is no implicit clock. Parameters are checked on each invocation. A parameter without a supplied value or default is Missing. Use `(Nullable String)` to accept explicit null. `Sources` checks every name before filtering. `(sources)` uses the host alias map's own-key order. Use an explicit vector when order matters for integer-like aliases. From and append expressions cannot read a row.

A library is a document such as `(library math (export twice) (defn twice [x] "Double x." (* x 2)))`. Import it with `(use math as m)` and call `(m/twice 21)`. Each allowed entry supplies text and a nonempty host revision. Give changed text a new revision. When supplied, pins must cover every reachable module including transitive dependencies. The compiled program retains resolved definitions. Supplying a replacement library map or pins during projection checks the recorded revisions. Recompile to use new versions. No lookup by path or runtime loading. Only explicit own exports are visible to importers.

`program.resolver.descriptions` lists module, name, parameters, inferred signature, documentation and export status for declared functions. `program.resolver.revisions` records the dependency graph's versions. Static checks cover declarations, both conditional arms, arities, direct parameter constraints, known operand shapes and callback signatures. Dynamic checks handle unknown record fields, polymorphic calls and values returning from closures. Inference is conservative. It does not prove general recursive return types. Diagnostics include the responsible module, half-open UTF-16 offsets, one-based line and column, and available call or import ranges. Expression failures on a row retain its qualified record and selection indices.

## Ordinary Org helpers

The [Org library](../libraries/org.reorg) contains documented Reorg functions. The [adapter](../src/org/index.ts) supplies normalized data and two pieces of information that cannot be recovered from an isolated heading.

* File descriptors publish only the host's public name and file-wide STATUS and CATEGORY properties, even for empty files. If no public name is supplied, the alias is used. The existing record fields remain available as supplied by the adapter.
* `orgLibraryInputs` walks the retained records in reverse physical order and accumulates valid child minutes by parent ID. It adds `descendantClockMinutes` on fresh record wrappers. The original snapshot, source revision and locations stay intact. Use the enriched set consistently for all aliases of a source. A raw snapshot without the extra field yields Missing for the subtree total.

| Question | Functions in the org module |
|---|---|
| Which planning entry? | `planning`, `scheduled`, `deadline`, `closed` return the first matching written token. |
| Which ordinary timestamps? | `active` and `inactive` select singles. `ranges` takes an activity boolean and returns pairs. Clock and planning entries stay separate. |
| Which calendar occurrences? | `slots` flattens stored slots. `agenda-slots` selects scheduled, deadline, active and range events. `on-day?`, `on-date`, `first-on`, `timed-on` and `earliest` distinguish membership, all matches, written order and earliest day. `raw` removes token delimiters. |
| Which duration? | `clocks`, `clock-minutes`, `local-minutes`, `subtree-minutes`. The adapter decides reported versus civil duration. Open or unusable clocks contribute zero to totals. Overlapping subtrees must not be summed as independent work. |
| Which workflow and context? | `todo?`, `done?`, `open?`, `archived?`, `property`, `local-property`, `tags`, `local-tags`, `tagged?` and `category` use adapter classification and inheritance. |
| Which source? | `source`, `filename`, `stem`, `active-source?`. Active means an exact lowercase STATUS match on an Org descriptor. |

### Agenda equivalence without presentation

Run `npm run demo:language -- --cases examples/language/agenda-membership.reorg`. The [membership view](../examples/language/agenda-membership.reorg) uses named transparent scopes to identify the seven branches. The [test](../test/language/org-library.test.mjs) checks every ordered ID against the [oracle](../examples/proposed/cases/expected.json). It checks 36 baseline leaves, 30 with archives hidden, 38 with the two legacy switches enabled, and 23 on each adjacent date supplied as a parameter. Source filtering, the first timed stamp, archive day, completion status, range interiors and the 45-minute clock are tested separately. The requested date and pinned real day have distinct jobs in the legacy schedule and carry-over rules. The modern policy and actual navigation remain deferred.

Of the twelve non-presentation helpers used for selection and ordering in [agenda-cases](../examples/proposed/agenda-cases.reorg), nine move out of the view. These are `active-file?`, `planning`, `ordinary?`, `matches?`, `singles`, `pairs`, `raw`, `on-day?` and `timed-now?`. Their original forms total 859 Unicode scalars, counting each opening through closing parenthesis. The new view retains `ci`, `one` and `agenda-key`. This is a reduction from twelve local selection/order definitions to three. It excludes formatting helpers, state and presentation, and does not count the shared library as free code.

All 23 proposed documents round-trip. Fourteen execute unchanged. Eight studio views (agenda, status, category, calendar, hours, paths, briefing and tag-index) plus catalog are compared with JSON. The pairings normalize structural handles, briefing's line to line-text and the tag index's drill binding trail to path. The remaining executable examples are tasks, axes, drill, path-filter and clocks. [Selected dates without sections](../examples/language/selected.reorg) additionally checks the earliest stored day and eight individual visits. The original selected-dates, calendar-summary, studio-tools, work-list, agenda-cases, date-navigation, generated, siblings and multiple-views still require later features. No presentation forms are silently discarded.

## Execution and identity

The [resolver](../src/language/resolve.ts) links lexical slots and declared modules. The structural plan carries native instruction indices plus the engine references used for dependency ordering, scope validation and selection tracking. An expression capturing a selection remains selection-dependent even inside a callback or unused conditional arm. This intentionally rejects unprovable record sums. The [interpreter](../src/language/interpreter.ts) drives an explicit instruction stack. A user call extends the closure's saved frames. A fresh machine, parameter frame, collection index and budget are used for each run.

A direct input vector has a base path. Selectors rearrange indexed positions. Nested vectors keep their own positions. Repeating one original position gets ordinals 0 and 1 within that row. A constructor creates positions at evaluation time. A map adds the input position as separate contributor evidence when available. For example a clock copied by map has a fresh key, and `binding.contributor` can still point to its source bytes. This is not a general inverse edit or a trace of every operand. Explicitly constructed vectors do not claim original element identity. Derived IDs use producer site and occurrence context with a local construction counter. Definition values use evaluation-local construction order. There is no persistent reconciliation across structural edits. JSON v1's trusted extension copy contract is unchanged.

The [budget](../src/language/runtime.ts) exposes lowerable ceilings in `options.limits`. Source graph limits are 32 documents, 4 MiB total and 250,000 tokens including trivia, with at most 1 MiB and 256 levels per document. Defaults allow 4,096 nodes, 128 active function frames, 20 million work units, 2 million entries including input copies, 32 MiB charged strings, 200,000 logical buckets plus leaves, 150,000 visible rows, 256 KiB per item and 16 MiB of visible text. `maxRows` and `maxDepth` bound seeds plus expansion results and combined depth at 100,000 and 64. Work includes expression dispatch, field hops, traversal, collection scans, comparisons and string processing. Counters are conservative engineering limits. They are not exact heap measurements. Cancellation is cooperative. An individual native operation can complete before cancellation is observed.

The [CLI worker](../language-worker.mjs) also enforces 768 MiB old-generation space, a 15-second watchdog per analysis and projection/packing phase, and a 16 MiB packed plain-text outline including warnings. The source batch is acquired by the host between phases. Direct synchronous library callers supply their own process isolation and deadline when needed. Only successful projections return an outline. The interpreter has no host evaluation, module discovery, filesystem, network or shell functions.

## Verification and timings

Run `npm test`, `npm run test:language`, `npm run test:org`, `npm run test:workspace` and `npm run typecheck`. The dedicated backend suite is included in the Org suite. The [program tests](../test/language/programs.test.mjs) exercise callbacks, civil boundaries, imports, runtime limits and recovery. The [identity tests](../test/language/identity.test.mjs) cover saved contexts, equal clocks, nested selectors, per-row ordinals, and maps before and after expansion. With two tags and one 45-minute clock, selectors give 90 displayed and 45 distinct minutes. Mapping after expansion gives 90 distinct minutes. Mapping once before expansion gives 45.

A separate review found that direct function constraints could be lost on empty data, lambda-valued constants could initialize too early, unrelated branches could renumber mapped positions, and shared nested vectors could grow exponentially in logical size. Regression tests cover each. Further checks include timeout recovery, comparator contradictions and cancellation. A comparator's self, reverse and adjacent checks cannot establish global transitivity.

Run `npm run bench:language` to reproduce the [benchmark](../test/language/benchmark.mjs). Node 26.15.0 on Linux x64, synthetic immutable headings, median milliseconds of 11 alternating runs after four warm-ups. Each pair must produce identical full trees. Timings include snapshot validation, planning, projection and native metering. They exclude initial text compilation, Org reading, worker startup, packing and rendering. The direct view reads a title. The grouped view orders status groups and sorts titles, invoking a native user function for the same uppercase label and concatenation as JSON.

| Headings | Direct JSON | Direct native | Ratio | Grouped JSON | Grouped native | Ratio |
|---:|---:|---:|---:|---:|---:|---:|
| 100 | 0.358 | 0.573 | 1.60× | 0.437 | 0.952 | 2.18× |
| 1,000 | 2.503 | 3.731 | 1.49× | 3.627 | 7.855 | 2.17× |
| 10,000 | 27.089 | 41.126 | 1.52× | 44.928 | 91.645 | 2.04× |

These measurements characterize this host and workload. They are not release thresholds.
