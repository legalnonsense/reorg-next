# Reorg template language design

**Approved architecture.** Author views as a small Lisp with a fixed vocabulary for the tree, ordinary lexical functions for calculations, and explicit commands for changing view state. Keep the projection engine. Give JSON v1 and the new syntax a common checked execution plan. Keep each document in the form the author wrote.

Start with [the translated working agenda](../examples/proposed/agenda-cases.reorg), [capabilities and differences](LANGUAGE-CAPABILITIES.md) and [the specification](LANGUAGE-SPEC.md). The examples double as design fixtures. Stage 3D.3 runs [programmable views](LANGUAGE-RUNTIME.md) with [rich presentation and explicit actions](LANGUAGE-PRESENTATION.md) headlessly. [Stage 3D.4](NATIVE-WORKSPACE.md) integrates both languages into the Firefox workspace. [Milestone 4](BUILDER.md) brings forward the visual builder independently of the Stage 5 language proposals.

## What the language should make easy

```lisp
(view priorities
  (from ["queue"])
  (sort .rank)
  (format .title)
  (branch
    (group states .state)
    (order (rank ["Wait" "New"] key))
    (sort .title))
  (section hot "Hot"
    (where .hot)
    (sort (desc .title))
    (format (upper .title))))
```

The author sees two independent questions, the inherited sort and the one formatting override. `.title` reads the original. A selected object has its own short name. The visible tree follows the nested forms. No generated IDs or function registry suffixes are needed.

The less obvious test is writing `(find timed-now? candidates)` once, then filtering and formatting the same object, sorting by a different selection, and never multiplying the row. That is why shortening JSON keys alone would miss the point. The current JSON has much of the projection structure. The programming model, provenance through collection operations, state and presentation need extensions.

## Alternatives

Compare the same workload, including the real agenda, in-browser editing and eventual structural editing. The DSL alternative uses indentation, named blocks and infix expressions such as `where priority == "A" or any(active, onDay)`. The scripting alternative embeds Starlark with constructors such as `section("hot", where=hot, children=...)` and script functions taking a context. Its standard design offers functions, comprehensions and host-provided built-ins, with finite iteration and restrictions on recursion. See the [Starlark language specification](https://github.com/bazelbuild/starlark/blob/master/spec.md#overview). Assessments below are engineering judgments. No interpreter was installed or benchmarked.

| Criterion | Small Lisp with structural forms | Declarative DSL + embedded expressions | Embedded Starlark |
|---|---|---|---|
| Expressiveness | Lexical closures, higher-order calls, bounded recursion, keyed subtree builders. Deliberate limit on effects | Excellent tree notation. Needs a second design for helpers, nested callbacks, modules and generated branches | Strong data construction, functions and comprehensions. Must design the entire domain API, value and absence semantics |
| Readability | Familiar to this author. One rule for nesting. Deeply nested expressions need named helpers and indentation | Most approachable for short views. Mixing statement blocks, expressions and callbacks complicates larger views | Familiar control flow, more record/context plumbing. Control flow can obscure the resulting tree |
| Implementation and maintenance | Own a reader, resolver, evaluator and tooling. Small grammar and no macro expander | Own indentation recovery, precedence, embedded expression parser and interfaces between them | Reuse a runtime if compatible. Maintain runtime bridge, callbacks, data conversion, packaging and tooling parity |
| Performance | Compile paths and scope once, interpret small functions per row. Bound iteration and comparison work | Direct lowering of structural clauses is cheap. Embedded evaluation costs similar to Lisp | Runtime-dependent. Per-row cross-runtime calls, copies and provenance translation need measurement |
| Safety | Closed value types and effects, metered interpreter. Must meter every built-in | Tightest if expressions stay simple. Similar work once arbitrary helpers arrive | Host controls bindings. Resource accounting, cancellation, loaders and host escape boundaries still need design |
| Errors | One span tree. Report call, definition, step, argument and record | Excellent clause errors. Expression offsets and embedded failures must map back | Script stack helpful, but validating the returned tree can lose the originating call site |
| Completion | Expected argument positions, visible names and known expansion shapes even on incomplete lists | Best keyword discovery. Need coordinated completions across grammars | Standard syntax tools help less with dynamically assembled nodes or narrowed record shapes |
| Interactive evaluation | Evaluate a subform at its actual phase with immutable inputs | Good for clause-by-clause previews. More work for embedded local variables | Typically rerun a builder or reconstruct its environment for a local probe |
| Visual builder | Structural nodes directly editable, functions as expression regions, generated instances traced to their definition | Strongest mapping for static trees. Same generator problem for dynamic trees | General script output has no unique editable inverse |
| Serialization | One lossless source tree with comments. Serialize only explicitly representable v1 subsets | Straightforward static text round trip with an indentation-aware tree | Preserve original script. Serializing its returned objects loses control flow and closures |
| User extensions | Shared functions, styles and parameterized branches in the same language | Often grows into a second scripting language or relies on host additions | Rich module model. Provide controlled imports and adapters for project-specific types |
| Independence | Pure TypeScript implementation, no Emacs or Org primitives | Equally independent with generic field access | Independent of Org and Emacs, subject to runtime availability in workers, browser tools and future desktop host |

**Choose the first option.** Lisp and the DSL are both good structural candidates. The author's repeated predicates, data selection, lexical helpers and desire to define functions make one expression syntax valuable. The DSL would win for mostly fixed reports with a few filters. A full scripting runtime would be more attractive if scripting unrelated application behavior were in scope. Here it would still need a portable tree language for tooling and a way to track source objects through arbitrary script values. Retain the small dialect boundary. No macros, host evaluation, user reader extensions, mutable global variables, unbounded loops or general package manager.

### How much shorter?

Count Unicode scalar values including newlines. JSON is the current [demo](../examples/workspace/workspace.json), then the same input reserialized without whitespace using UTF-8 and literal Unicode. The last column is the formatted proposal. All six use the same demo policies. None requires a separate user library.

| Demo | JSON as saved | Compact JSON | Proposed |
|---|---:|---:|---:|
| Agenda | 1,244 | 693 | 349 |
| Status | 1,011 | 539 | 266 |
| Category | 1,518 | 764 | 376 |
| Calendar | 2,607 | 1,076 | 563 |
| Hours | 1,268 | 703 | 363 |
| Paths | 1,700 | 725 | 381 |
| **Total** | **9,348** | **4,500** | **2,298** |

For [B](BEHAVIOR.md#b-independent-branches-scope-and-ordering), the Elisp example block is 300 characters without fences. [siblings.reorg](../examples/proposed/siblings.reorg) is 255 including source selection. These measurements quantify authoring length. Behavioral equivalence requires separate tests. Elisp can be shorter still through private functions and implicit adapter fields. The [full translation](../examples/proposed/agenda-cases.reorg) pays an explicit cost to define the legacy timestamp selectors, formatting conventions and compatibility switches. It removes nested data quoting, repeated selection loops and keymap plumbing. Extract those functions into a shared library once a second view needs them. There is no complete comparable JSON v1 program with the current catalog. Measuring a skeleton without navigation and formatting would be misleading.

## Execution architecture

```text
JSON v1 text ── duplicate-aware reader ─────┐
                                           ├─ resolved plan ── existing projection traversal
.reorg text ── lossless tree ── typed AST ──┘         ↑                  ↓
                     ↕                        authorized inputs       rows + presentation
            editor range changes              libraries + state       diagnostics + handles
                                                                          ↓
                                             checked state proposal ← explicit command
```

### Source and plan

1. Keep one lossless concrete syntax tree per revision. Retain comments, trivia, original number/string spellings, line endings and incomplete/error nodes. CodeMirror positions are UTF-16. Convert through the draft's line-ending map. Keep adapter byte ranges separate. Share the tolerant reader with the host. The host requires a complete valid tree and checks limits independently.
2. Derive a typed, source-linked abstract syntax tree (AST). Use distinct forms for declarations, row steps, partition, summary, order, presentation, child constructors and actions. Resolve symbols to slots, imports and catalog entries. Tag expressions with allowed contexts, inferred type, nullability and dependencies including selected values. Type-check static structure before looking at rows. Keep a dynamic check when only the data can decide. An absent optional field in one snapshot cannot invalidate a reusable template.
3. Instantiate parameters, state, definitions, source lists and keyed child shapes once per run. Bind `.title` to the record slot, `event.kind` to a selected value, `total.n` to the innermost completed summary, `(sort (desc .title))` to an ordered criterion. Capture references in inherited expressions where written. Generate internal node/step handles. Give each plan instruction a source span and, when instantiated, both definition and insertion sites.
4. Initially lower the exact common subset into [Template v1](../src/model.ts) and test through `project`. For instance `(expand event .events)` gives a generated step with `as: "event"` and `expand: ["get","r","events"]`. Resolve catalog aliases like `include` to `include@1` in the pinned demo profile. Preserve actual v1 evaluation, arities and null rules. Only use this lowering when behavior matches, including selection identity. A simple `not (missing? x)` can lower to the existing lazy conditional. Avoid inventing fake host functions to represent closures or action dispatch.
5. For the rest, separate [plan construction](../src/plan.ts) from [traversal](../src/index.ts) internally. Keep one typed plan and traversal. Preserve the public JSON API. Add a language entry point accepting source text, declared inputs, an immutable module set, limits and cancellation. Interpret resolved expression instructions using indexed lexical frames with explicit call stacks. No source generation or recompilation inside row loops. Fast paths can follow profiling. The visual builder edits the authored tree only.

| Existing assumption | Minimal plan change and reason |
|---|---|
| Static source arrays and at least syntactic child count available | Resolve authorized lists before projection. Carry terminal intent even when constructors yield zero children. Otherwise an empty generator exposes every parent record |
| Expressions are JSON lookups and registered pure calls | Add lexical calls, closures, lazy forms, typed data constructors and controlled sequence operations. Propagate dependency summaries through call graphs to guard record reductions |
| A collection has one base address | Carry element references through selection and reordering. Keep constructed identities and contributing origins separately |
| One comparator per direction | Add resolved comparator to a criterion. Precompute keys once and meter comparison calls. Preserve stable sorting for plain criteria |
| Groups arise only from keys and are pruned by descendant leaf count | Allow a named section's one bucket on empty input, explicit retention and visible-child tracking. Keep JSON pruning unchanged |
| Format functions and headings produce strings | Allow a validated presentation tree plus searchable text. Retain distinct heading kind and foldability. Store command descriptors separately from rendering |
| Preview inputs are text, snapshots, catalog and optional parameters | Add immutable state, day, source descriptors, dependency revisions, profile and identity context. Keep actions outside projection |

**Construction boundary.** Static nesting covers agenda cases. A reusable definition may describe a whole subtree, including other mounts, and a config expression may choose or repeat it. See [generated](../examples/proposed/generated.reorg). An arbitrary function returning arbitrary nodes would need a second validation pass, a source map for unbounded generated code and a policy for reverse editing. Restrict construction to the typed forms. Keep data-dependent structure in group and drill. Reconsider only with a concrete unexpressible example.

### Preserving identity across transformations and edits

The [current compiler](../src/expressions.ts) tracks source arrays and derived creation sites, including saved history and route arrays. It copies results of trusted functions. On one synthetic clock of 45 minutes, expand two tags first, then expand the original collection and sum distinct clocks. The current result is 45. Passing the collection through a trusted `copy@1` returning its argument in that same second step gave 90, with no origin on either selection. That is a concrete limitation of using this interface for provenance-preserving language functions. Leave the v1 copy contract intact.

- Carry a reference alongside a value, including primitives. A filtered or sorted vector needs a compact index map to its original elements. A direct source vector can use the existing base plus index. A returned nested vector keeps its original location. Allocate new element identities at constructors once, independently of how often a stored result is read. Preserve input paths, source spans, derived flags and repetition ordinals through selection. Distinct-object aggregates consume those identities. The [selection rules](LANGUAGE-SPEC.md#selection-and-identity) define when a new identity is intended. Use bounded interned references so recursive calls do not recursively stringify histories.
- Separate a document's stable library entry, persistent syntax sites, concrete instances and evaluation-local result handles. For a new document assign opaque sites once. Keep the site map in editor/managed-library metadata with the exact text revision. Reuse unchanged syntax subtrees through range edits. On reparse match first by unchanged mapped range and kind, then unique named site within matched parent, then unambiguous unchanged structure. Keep a moved unique subtree's site. An ambiguous duplicate, copy or incompatible replacement gets a fresh site. Diagnostic offsets, labels, line numbers and array positions alone are unsafe keys.
- Compose generated instance identity from generator site, typed key, mount chain and definition site. Include the full instance route, source introduction site, qualified record, ordered binding tokens and typed group paths in occurrence identity. Same source, two mount sites means two selectable appearances. Preserve focus across label-only edits. Invalidate derived matches if the producer or its dependencies changed, including changed call bodies or parameters. Fall back to a surviving ancestor, neighbor then first row. Across source revisions retain the workspace's conservative durable-ID policy. Reopening portable text without metadata reconstructs fresh sites. Session bookmarks need no portability guarantee.
- JSON documents keep exact template, node and step IDs, `note`, versioned calls and namespace-qualified references, including those impossible to spell as ordinary language identifiers. Never re-key a JSON plan during normal use. Keep a source map from lowered sites to original paths. Reject duplicate keys and ambiguous IDs. Check collisions at the table boundary. A browser row handle authorizes nothing by itself.

### Serialization and compatibility

**Canonical for editing is the saved source document in its declared format.** Canonical for *execution* is the checked plan. Serialized JSON remains a portable supported input, a protocol encoding and an optional export of the representable subset. It cannot serve as the sole source of truth for lexical code, comments, generator definitions or actions.

- Give library entries a format and language edition. Existing entries default to JSON v1. Pin the function profile and transitive library identities and revisions in the workspace/export manifest. Resolve libraries only by authorized logical names. A portable bundle contains the original view, referenced library texts and manifest, without credentials, source paths, personal state or site metadata. Require the recipient to map aliases and approve libraries. Never fetch missing code. Report mismatched revisions at the import with a deliberate update option.
- Save the exact draft bytes after successful validation. No pretty-print on save. Keep existing conflict checks. A visual change is a source-range edit transaction. Keep untouched bytes and attached comments. Preserve unsupported syntax as a read-only region. Refuse an edit crossing such a boundary. Malformed or unsupported code remains repairable as text. Never publish an incomplete plan.
- Offer explicit **Save a converted copy** later. Convert only after proving representability of lookups, scope, null handling, catalog, identity-sensitive references and options. Generate IDs on v1 export. Refuse conversion when comments, notes, exact IDs visible via route/history, unusual names, missing functions, state, rich output or generated code cannot be carried faithfully. Report the blocking forms and preserve the original. An expanded preview is never a serialization of its authoring program.

## Execution and resource limits

Keep [source and projection workers](../src/workspace/coordinator.ts) separate. The source worker owns frozen batches and a small authorized descriptor list. Populate Org descriptors from allowlisted file metadata during the batch and public names supplied by the host. Expose file metadata alongside the snapshot for empty files, where the current record-only interface has no fields to read. Other adapters can provide their own descriptors. The projection worker reads only the batch, approved descriptors, supplied documents and immutable inputs. A headless caller supplies the same values. Editing or switching views, changing the day, selecting a source alias or probing an expression never launches Emacs. Rereading requires explicit reload or a separately authorized external refresh. Never reopen a path supplied by a template.

**Project, then interact.** A projection produces immutable rows, labels and action references. A user command is a separate request with current entry, job, handle, target index and transition name. Resolve the target on the worker, verify it is still bound, evaluate assignments against one old state, then project the candidate. Publish by comparing all captured revisions, including focus/selection for targeted actions. Apply state and result atomically, once. Reject stale or duplicate request IDs. Serialize transitions. A failure leaves the previous view and state intact. A stale preview is visibly marked and cannot dispatch commands. See [state semantics](LANGUAGE-SPEC.md#actions-and-state).

**Cache inputs.** Use exact entry and source text, format/edition, site-map revision, catalog and library graph revisions, typed parameters including absence, state values, pinned day/zone, authorized snapshot and descriptor generation, and evaluation options/limits. Reuse the small result cache. Keep selection, scroll, themes and fold state outside it. Identical content may reuse a result under fresh request and state revision tokens. Never reuse authorization or mutable UI handles. Discard obsolete completions even on A→B→A switches. Check the dependency graph for cycles. On a library edit, validate affected views against an explicit staged graph. Commit a library revision independently, invalidate dependents and show clients which dependency changed. No silent substitution of a different revision.

**Authority.** The reader accepts data and declared forms only. No JavaScript or Elisp evaluation, reflection, prototypes, network, shell, dynamic loading, filesystem APIs or reads of ambient time. Unknown form, module and command names fail closed. Give the language only explicitly reviewed deterministic built-ins, without passing a host object to a function. Keep functions, command references, style tokens and templates disjoint from arbitrary data. Keys such as `"__proto__"` are data in own-key maps. Render all data as text. A worker limits resource use. It does not grant safety to unrestricted host code. Keep the authenticated [workspace boundaries](WORKSPACE.md#localhost-and-file-boundaries) for previews, imports, probes and storage.

**Proposed initial ceilings** per run, shared by all branches, calls and imports. The old limits still apply to existing JSON. Calibrate new counters on the synthetic benchmarks before release.

| Resource | Default and charge |
|---|---|
| Source and analysis | 1 MiB UTF-8 per document, 4 MiB across up to 32 documents, 256 syntax nesting levels, 250,000 syntax nodes total. Enforce while reading, including recovery. Reject cyclic imports and mount graphs |
| Construction and recursion | 4,096 instantiated nodes. 64 combined structural and consumed drill levels including root. At most 128 active user function frames, including callbacks. No tail-call exception |
| Projection | Preserve 100,000 generated seeds plus expansion results combined and 150,000 emitted outline rows including headings. Additionally cap logical buckets plus emitted leaves at 200,000 before packing to bound hidden fan-out |
| Work | 20 million units. Charge one per instruction, field hop, row-step visit, drill advance, bucket membership, sequence element visited, comparison, or callback dispatch, cumulatively. Charge string scanning/comparison and copying per 32 code units rounded up, including built-ins. Use bounded or chunked algorithms. Charge before work, including rejected rows, generation and failed predicates |
| Allocation | 2 million new vector entries, map entries, frames and presentation nodes combined. 32 MiB cumulative new UTF-8 string payload, 256 KiB per rendered item. Preflight sizes or grow incrementally. Count logical output even when represented by shared references |
| Host backstop | 16 MiB encoded outline including actions and diagnostics, 15 seconds projection plus packing, 768 MiB worker old-generation limit. Handle worker exit without discarding source batch. These independent backstops allow additional process memory outside the worker heap |
| Probe | One explicit source reference or occurrence and expression. 100,000 extra work units, 20 displayed items, 32 KiB response and 1 second after any required replay. Replay uses the ordinary run budget |

Poll cancellation before phases, every 1,024 charged work units at most, and around allocations, sorting, import resolution and packing. Chunk large native operations or reject the size before starting. In the workspace use the existing shared cancellation flag, with termination and reconnection for unresponsive workers. Host-side deadlines also cover preparation. Return a structured error with code, exceeded counter, limit, consumed work, source range, invocation chain and relevant input context. Keep the prior successful result. Cancellation is distinct from a syntax error or a partial answer.

**Why bounded functions suffice.** Arbitrary pure helpers can compose, recurse over bounded structured data, close over values and pass other functions to selectors, folds and comparators. Selection, grouping and recursive traversal already live in the engine. No need for unrestricted loops, mutation or external services. Prefer transforms to pairwise comparators and `find` to expanding then discarding. Evaluate independent row helpers before fan-out. With axis lengths a, b and c a seed can create a + ab + abc new rows. Sibling work adds, path visits scale with total consumed segments, and peer sorting costs O(n log n) comparisons per bucket. Deep prefix copies and long keys cost more than a count of leaves suggests. Meter and measure them.

The [3A measurements](WORKSPACE.md#verification-and-measurements) at 10,000 headings were 18,209 ms cold, 1,232 ms uncached switch and 44 ms median / 45 ms p95 cached switch on the recorded setup. These predate this proposal. Keep compact transport and exact cache hits. Benchmark analysis, evaluation, presentation packing, measurement and first frame separately. Never infer language performance from text length.

## Rendering and accessibility

Use the [presentation value contract](LANGUAGE-SPEC.md#presentation-values) unchanged in every renderer. A shared row formatter can return a fixed-width status cell, right-aligned category and flexible title, or several lines. The projection chooses structure and styles. A renderer maps theme tokens to local colors, fonts and high-contrast treatments. A text-only consumer flattens the same values with meaningful action labels.

- Extend [the compact table](../src/workspace/table.ts) with an explicit row kind and optional presentation and action references. Keep cheap plain strings for ordinary rows, one logical text for search/copy/accessibility, parent and exclusive subtree end for navigation. Encode repeated styles and layouts once if measurements justify it. A retained empty heading has heading semantics even when its subtree length is one. It has no children to fold.
- Preserve [visible preorder and folding](../src/workspace/outline.ts) and the constant-height path for ordinary lists. For variable heights keep an estimated height per exposed item, prefix sums with point updates (for example a Fenwick tree), and search offsets to obtain window bounds in O(log n). Measure mounted blocks at actual width and zoom. Batch adjustments per frame, anchoring the top item by restoration key and intra-row pixel offset. Rebuild on folding, invalidate by layout width, font, theme and zoom. Never reproject for a resize. Page moves operate on pixels and arrows on logical items. End and reveal use estimates then correct after measurement.
- Follow the [workspace tree contract](WORKSPACE.md#keyboard-contract). Keep one tree tab stop, mount the active path and correct sibling metadata before moving active descendant. Expose full text, explicit expanded state on parents only and non-color labels for meaningful status. A clipped cell remains searchable. Hit testing an action selects the row and uses the same checked command as the keyboard. Expose selected actions in the F8 menu with labels, effective chords and disabled reasons. Return focus to the row or a surviving ancestor. No per-cell tab stops or shortcuts while typing. Announce state changes and errors once.
- A command bound to a hidden branch follows the logical route even when two leaves have the same displayed parent. A heading-only binding never leaks down that route. In [agenda cases](../examples/proposed/agenda-cases.reorg), uppercase F on the date is different from lowercase f for Sources. Enter and i stay reserved. Report collisions with workspace, browser or platform commands instead of silently taking them over.

## Editing experience

1. **Create.** Choose New → Reorg view, give a name and pick authorized aliases. Start with a small flat view using `(format (text meta.id))` or a selected field. Show an optional example picker by capability. Keep New JSON available. F2 toggles the existing split editor. Retain the [draft model](../src/workspace/drafts.ts), [CodeMirror state](../web/Editor.svelte), undo history and conflict-checked [store](../src/workspace/store.ts).
2. **Discover.** Use the shared reader for indentation, folding, bracket matching, syntax highlighting and tolerant partial trees. Ctrl+Space offers clauses in the current phase, record fields after a dot, selected element fields after `event.` and enclosing groups, bindings and metrics where valid. After `(expand event .events)` infer event fields. After `(expand slot event.slots)` suggest day and time. Follow selector and computed shapes, including return constraints. Narrow by alias and predicates. Mark fields observed only on some sources or samples. Avoid exposing unauthorized names or interpreting a truncated observed catalog as a full schema.
3. **Understand.** Show argument names, types, active parameter, doc string, origin, examples and null/identity behavior on completion or keyboard help. For `find` show predicate input, first-match behavior, Missing on no match and absence of row multiplication. Offer go-to-definition for local or exported helpers. Show the effective inherited rule and its source site. Keep structural and function documentation generated from the same versioned descriptions used by the resolver.
4. **Probe.** From F8 choose Evaluate expression. Use the selected output occurrence if its route passes the site. Otherwise choose an authorized source and sample record, including filtered-out input, and a branch or binding index. Replay through the chosen site on retained snapshots, including the full bucket for group expressions. Show the actual phase, values, types, ancestors, source paths, iteration index, and the reason for any skipped lazy arm. A probe of a subexpression in a callback uses a specific invocation. No evaluating an unavailable name with a guessed first record. Show transition proposals without committing them.
5. **Inspect intermediate results.** Offer counts before/after each step, reasons for exclusion, selected indices and origins, first few values, comparison keys and distinct units per measure. Retain only bounded trace samples or replay on demand. The current worker discards full trees after packing. Resolve a target on replay by exact job inputs plus occurrence handle and check its match. Reject stale probes. No whole snapshots sent to the browser for completion.
6. **Recover and preview.** Highlight the smallest offending token or form. Show related definitions, inferred and expected shape, possible replacements and the first failing record when relevant. Examples include “event is bound after this filter”, “heading needs a bucket value, try total.n” and “clock was rebuilt by map, use filter to preserve selected objects”. F4 / Shift+F4 navigate problems. Keep syntax feedback immediate, the current 180 ms debounce after IME composition, Ctrl+Enter for immediate Run, Ctrl+Shift+Enter for validated Save. Cancel superseded jobs, keep the last good tree marked stale, and let warnings coexist with results.
7. **Switch representations.** A future structural pane selects an AST node by its syntax site, edits the same draft with a minimal text patch and uses the same diagnostics and preview. Selecting a generated instance reveals both the mount and definition. Edit its parameters or definition, with impact preview for other uses. Arbitrary functions stay editable as text. Do not infer code from a rendered example. Refuse destructive rewrites of unrecognized regions. Mode switches never save or evaluate actions.

## Examples and acceptance data

Use [workspace.json](../examples/workspace/workspace.json)'s two synthetic Org files as **studio**, in manifest order with CATEGORY inheritance, and enable the documented demo profile. The first eight rows pair complete proposed views with current JSON of the same basename. Counts are leaves / displayed items before folding, including headings in the second number. I measured these eight baselines by running the existing adapter, `project` and `flatten`. They are expectations for the language. Compare the entire tree including membership and order.

| View | Input | Required observation |
|---|---|---|
| [Chronological agenda](../examples/proposed/agenda.reorg) | studio | 25 / 36. First day Monday, 14 September 2026 |
| [Status](../examples/proposed/status.reorg) | studio | 27 / 31. DONE 4, NEXT 7, TODO 12, WAITING 4 |
| [Category then status](../examples/proposed/category.reorg) | studio | 27 / 42. Editorial 12, Events 9, Production 6 |
| [Calendar](../examples/proposed/calendar.reorg) | studio | 25 / 42. 2026 then 2027, months by number, days within month |
| [Category clocks](../examples/proposed/hours.reorg) | studio | 7 / 10. 270, 115, 85 distinct minutes in category order |
| [Deep paths](../examples/proposed/paths.reorg) | studio | 30 / 75. Hidden source remains on logical route. Terminal tags group after drill |
| [Briefing](../examples/proposed/briefing.reorg) | studio | 9 / 11. Two studio WAITING, seven NEXT across both files. Forward computation and reset sort |
| [Tag index](../examples/proposed/tag-index.reorg) | studio | 48 / 66. Check uppercase path, `tags #0` and untagged fallback. Repeat with custom separator |
| [Task list](../examples/proposed/tasks.reorg) | studio | 23 open tasks, flat by title |
| [Library](../examples/proposed/studio-tools.reorg) and [work list](../examples/proposed/work-list.reorg) | studio | NEXT, TODO, WAITING, DONE and Follow up. 31 leaves, last four multiline. Unknown states alphabetic after known states |
| [Dynamic hierarchy](../examples/proposed/generated.reorg) | studio | Three keyed sections with 7, 4, 12 records and category subtrees. Changing state list order moves existing instances |
| [Interactive date](../examples/proposed/date-navigation.reorg) | studio | Four visits on Sep 14. `n` shows four on Sep 15, `p` returns, `0` resets. Keep controls on an empty date |
| [Axes](../examples/proposed/axes.reorg) / [independent expansions](../examples/proposed/multiple-views.reorg) | [work](../examples/proposed/data.json) | 12 assignments from 1 record, first 2025-01-04/Ada/a. Independent version has 6 + 2 leaves |
| [Drill](../examples/proposed/drill.reorg) / [path filter](../examples/proposed/path-filter.reorg) | [routes](../examples/proposed/data.json) | A/B/C/red p, A/B/blue q, A/red r, root blue s. Filtered version retains p and q with uppercase groups |
| [Sibling branches](../examples/proposed/siblings.reorg) | [queue](../examples/proposed/data.json) | Wait [zz], New [bb, cc, aa], Hot [ZZ, DD, AA] |
| [Flat non-Org catalog](../examples/proposed/catalog.reorg) | [items](../examples/items.json) | x/Map, y/Atlas, y/Map. No Org backend |
| [Calendar totals](../examples/proposed/calendar-summary.reorg) | [notes](../examples/notes.json) | 2025 / January / seven day headings. Day 4 has two visits to one record |
| [Selected dates](../examples/proposed/selected-dates.reorg) | notes | Earliest day Jan 1 once, then 8 independent slots including Jan 4 twice and derived Jan 8 |
| [Distinct clock report](../examples/proposed/clocks.reorg) | notes | 4 leaves, 2 clocks, 180 displayed vs 90 distinct minutes. Each tag has 90 |
| [Complete agenda cases](../examples/proposed/agenda-cases.reorg) | [cases](../examples/proposed/cases/expected.json) | [Full oracle](LANGUAGE-CAPABILITIES.md#synthetic-equivalence-oracle), including all seven sections, formatting, navigation and alternate field interpretations |

## Implementation sequence and executable gates

Gates 1 through 3 are implemented in [the language suite](../test/language/). Add the remaining gates with their implementations. Use the existing strict TypeScript, Node test harness, isolated Org batch and Firefox harness. Each increment must leave `npm test`, `npm run test:org`, `npm run test:workspace` and `npm run typecheck` passing. Run `npm run test:language` separately for native source and differential coverage.

### 1. Headless structural subset

- Build the reader, syntax-site map, resolver and v1 subset lowering. Parse all proposed files, including the library. Require identical source bytes after a no-op save, including a variant with a BOM, CRLF, non-BMP text, inline comments and mixed whitespace. Delete a closing delimiter and verify a bounded error range and usable later completions. Reject extra forms, duplicate declarations, malformed paths and reader execution syntax.
- Run the six original demos plus catalog, drill and axes against matching JSON or the explicit expectations above. For paired views compare ordered labels, parent links, visibility, raw keys, qualified records, normalized node/step mapping, bindings, paths, origin spans, totals and text. Ignore only generated handles and spelling changes declared by the pairing. Reproject twice with frozen source data. Assert stable keys and byte-identical unchanged inputs. Existing JSON templates retain their exact IDs, semantics, diagnostics and output.
- Reject multiple expansion operands, scalar expansion, later binding references, cyclic computed fields, heading access to a row and duplicate source resolutions. Require the corresponding source range and a fix suggestion even with zero input rows where statically decidable. Report unsupported valid language features explicitly during rollout.

### 2. Pure functions, typed collections and source selection

- Introduce the shared plan boundary, expression interpreter, metering, import resolver, configuration, date catalog and provenance-preserving selections together. No unmetered script stage. Run the remaining JSON pairings and the flat or grouped data examples that require no sections, presentation values or generators. Require `(if false (/ 1 0) 7)` → 7, null distinct from Missing, lexical capture surviving a nested call, recursive factorial of 5 → 120 and runaway recursion rejected at frame 129. Reject a selection-dependent record sum hidden inside a closure. A comparator always returning 1 fails. Equal ranks preserve source order.
- With one 45-minute clock and two tags, expand tags then expand the collection through a user identity function, reverse, passing filter, or a saved pre-expansion value. Each yields 90 by rows, 45 by object. Join the same vector twice and require ordinals 0 and 1, one distinct clock. Map to newly constructed objects after fan-out and expect 90 by object. Map once before fan-out and expect 45. Repeat with two equal clocks at distinct paths, saved history and route, then reorder and filter nested slots. Check paths, endpoint spans and independent output identities.
- Assert 2024-01-31 plus one month → Feb 29, 2025-01-31 → Feb 28, 00:10 minus 20 minutes → 23:50 with offset −1. Reject invalid dates and format directives. Run the date-selector and membership expressions from [cases](LANGUAGE-CAPABILITIES.md#synthetic-equivalence-oracle) in isolation on the same synthetic inputs before introducing presentation. Confirm filtering an empty source by descriptor works. Reject an unapproved alias and conflicting revisions of one resolved source. No Emacs call for changed parameters.
- Attempt unknown host calls, paths as imports, cyclic dependencies, stale library pins and command forms inside predicates. Require rejection before any effect. Force each resource limit with smaller test limits, including exponential string growth, repeated comparator calls, large hidden buckets and cancelled short-circuit scans. Verify complete failure, retained snapshots and successful next run.

### 3. Presentation and explicit actions

- Add structured rows, named sections with retention, state transactions and command descriptors headlessly. Implement the shared library import and the static view features before executing work-list and date-navigation. Require the full cases oracle and branch contract. Run all remaining nongenerated examples. Check every leaf against the field selection, padding, punctuation and style rules, including a typed command scope for the date heading. Verify archived-only, scheduled-only, no-match, missing time, duplicate token, midnight, range-only and requested-day-equals-real-day variants. No private function or personal data is an oracle.
- Exercise a two-field swap to prove simultaneous assignment. Reject duplicate writes, a failure in the second calculation, and a successful update whose projection exceeds a limit. State, saved text and outline must stay unchanged on failure. Send two actions against one revision, switch entries and deliver an old success last. At most the still-valid transaction commits. Replaying a target after a reload must fail.
- Check the text rendering of the library row, styles, grapheme-safe truncation, right alignment, wrapping and action names. Search for text clipped by the viewport. Keep heading kind independent of child count.

### 4. Usable workspace and author tools

- Add the language mode, parameter controls, catalog, library pinning, preview, persistence, probes, variable-height rendering and F8 actions. In real Firefox create, type, complete and save a new view without a pointer. Verify parameter help, F4 ranges across imports, probes of A1's 14:00 match and different sort key, blocked stale commands, preserved invalid drafts, save conflicts, switch undo and bookmarks. Confirm B/F only on the selected date heading and literal typing in the editor. Test focus and names with keyboard and assistive technology.
- Change one label and insert an unrelated sibling. Require the same selected source occurrence, folding and scroll anchor. Duplicate an identical subtree and require independent handles. Force an ambiguous external move and expect conservative fallback. Perform a synthetic visual range edit on one clause with comments around it. Undo restores the exact bytes. JSON still round-trips as JSON.
- Repeat [workspace gates 9, 12 and 13](WORKSPACE.md#executable-acceptance-criteria) with the new language and a mixed-height variant. Reverse reply order, edit a library during a probe, cancel during sort, trigger timeout, then switch back. Zero extra reader launches. Report actual timings and size for 100 / 1,000 / 10,000 headings. Target p95 under 50 ms for keyboard paint and 150 ms for cached switching. For a 100,000-item list verify bounded mounted rows, End, fold/search/reveal, active ancestry and stable anchoring after zoom and pane resize.

### 5. Keyed construction and portability

- Add typed subtree definitions and generators after static structure and provenance are sound. Check [generated](../examples/proposed/generated.reorg), reorder keys, mount twice, generate zero children, disable a conditional branch and collide two keys. Expect stable matched instances, separate routes, no accidental leaves for zero output, and deterministic rejection of duplicate keys and recursive mounts. Verify definition and invocation locations.
- Load a portable view and libraries into a second synthetic workspace with different alias mappings. Require explicit authorization and equal logical output. Prove that a blocked conversion preserves its original. A future visual editor must reveal a generated instance's origin without writing the expansion back.

**Priority.** Stages 1–4 deliver the author's essential agenda and an editable, safe language. Stage 5 adds the recommended construction facilities and bundle exchange. Defer a graphical builder, automatic JSON conversion, custom bullets, locale packs, capture host integration, incremental projection and any source-editing API. No dependency on a particular desktop package or an occurrence-inspector pane.

## Decisions approved for 3D

Native `.reorg` source is the canonical authoring format. Keep JSON v1 compatible. Preserve source text independently of the execution plan. No arbitrary Elisp execution from templates or unrestricted host-language evaluation. Approve bounded recursion, lexical closures, higher-order functions, shared libraries and keyed dynamic subtree construction, with the execution limits above. Defer macros.

**Stage 3D.2 stops at gate 2.** The [headless runtime](LANGUAGE-RUNTIME.md) provides a standard Org library with explicitly selectable local and subtree clock totals. Keep these policies outside the projection engine.

**Modern agenda policy.** The [modern example](../examples/language/agenda-modern.reorg) enables scheduled and clock fields by default, orders schedules by displayed occurrence time, allows selection of the carry-over cutoff date and retains a date section for navigation even when no records qualify. Use a retained section with membership filters, since an absent group cannot supply a heading. These decisions supersede the original defaults only for that modern example. Preserve [agenda-cases](../examples/proposed/agenda-cases.reorg) and its [oracle](../examples/proposed/cases/expected.json) separately as legacy equivalence fixtures.

### Stage 3D.1 implementation boundary at `ef19714`

The [reader tests](../test/language/reader.test.mjs) check recovery by requesting a list-head completion after a missing bracket. This uses the syntax tree alone. For field completion and Firefox editing see [Stage 3D.4](NATIVE-WORKSPACE.md). The [compiler tests](../test/language/compiler.test.mjs) cover native source ranges and validation without rows. Native validation supplies the known types of record IDs and history metadata to the expression compiler. JSON v1 retains its original checks. The [differential tests](../test/language/differential.test.mjs) pair the six original studio views, briefing and catalog with JSON, aligning structural handles and briefing's `line` to `line-text` rename on a copy.

The [reader](../src/language/reader.ts) retains the token stream and nested forms. The [compiler](../src/language/index.ts) resolves lexical slots directly to typed v1 expressions and template nodes. A separate interpreter and second permanent AST are unnecessary for this subset. Validate using the v1 planner with alias placeholders, then resolve the actual snapshots through the ordinary engine. Duplicate or unavailable aliases expose an optional operand path on the thrown error, preserving the original JSON diagnostic. The [shared demo profile](../src/demo-functions.ts) retains v1 helper semantics. Full civil validation, computed collection constructors, richer function metering and state are outside gate 1.

Handles are deterministic across equivalent runs, comments, spacing and changes to presentation. Repeated names are qualified in the v1 route and anonymous sites use structural order. A structural edit that renumbers like sites can change their handles. Persistent edit reconciliation and a visual site map belong to later editor work. The reader bounds a document at 1 MiB UTF-8, 256 levels and 250,000 tokens including trivia. Projection uses the existing engine limits. Stage 3D.2 adds a worker watchdog to the headless CLI and replaces the v1-only expression lowering.
