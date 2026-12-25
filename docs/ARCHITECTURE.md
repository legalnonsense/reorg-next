# Architecture for a local recursive view engine

**Design proposal.** Make the first executable a pure projection from an ordered snapshot and a validated template to a tree, with diagnostics. A row can multiply without becoming a heading. A heading can summarize rows without owning their sources. The [execution rules](TEMPLATE-SEMANTICS.md) define the result independently of the host.

The [audit](REORG-AUDIT.md) and [behavior cases](BEHAVIOR.md) are the accepted reference. This document carries forward the approved identity, expansion, function and aggregation decisions. The stack, interchange format and operational defaults below are recommendations. No prototype compatibility is required.

## Stack decision

**Use strict TypeScript, compiled to ordinary ES modules.** Start with one platform-neutral library, a Node.js test runner with built-in assertions and JSON fixtures. Use the TypeScript compiler for checks and builds. No runtime framework, database, service or browser dependency in the evaluator. This makes the same evaluator usable headlessly and in a future Firefox worker. A local host can own files and communicate with Emacs independently of where preview runs.

| Candidate | Fit for these views | Cost and decision |
|---|---|---|
| TypeScript | Discriminated unions describe expressions and nodes. Sharing evaluation, validation and field descriptions with a keyboard-driven web editor reduces the risk of preview and execution disagreeing. JSON records require little translation. | Types disappear at runtime. Validate external values, enforce immutable ownership, limit numeric ranges and measure allocation under large products. Best default while semantics and authoring evolve together. |
| Rust | Enums and ownership suit snapshot isolation. Compact indexed rows and explicit allocation control would help if measured workloads are dominated by large expansions. Strong native file tooling. | Dynamic user fields still need runtime validation. Browser use adds a build and data boundary via WebAssembly or a local process. Named extensions need a host convention. Prefer if tight measured memory limits or native deployment dominate. |
| Python | Fast iteration on recursive transforms, easy local file/process integration and convenient user functions. Attractive for an Emacs-only local host. | A Firefox editor would typically need a running local service or a second runtime. Dynamic values and shared mutable containers need careful validation, and per-row objects can be costly. Prefer if most authoring and extensions move to Python. |

These tradeoffs have yet to be benchmarked. All three can implement the contract. Changing languages cannot fix a template whose requested output is itself enormous.

## Boundaries and data flow

1. The **host** resolves logical source names to authorized adapters. It obtains immutable snapshots in declared order, supplies explicit parameters and a fixed function catalog, and owns any index, active views and undo state.
2. The **engine** validates the template, evaluates it against those snapshots and returns ordered groups, leaves, summaries and diagnostics. It never opens a file, invokes an editor, reads the clock or stores global current-view state.
3. A **consumer** renders the result or requests a source operation using a returned reference. The host checks freshness and routes the request. Only a new snapshot changes projected data.

Use plain data at each boundary. Keep raw source bytes and backend handles with the adapter. An index may accelerate lookup but must be disposable. Rebuilding from the same ordered inputs, template, catalog and parameters must reproduce the same result.

The [daily workspace](DAILY.md) follows this boundary. An ordinary native view defines the dashboard. Browser filtering retains projection handles. The workspace resolves a handle to a revision-qualified source entry, asks the Org provider for a proposed edit, validates the staged snapshot and publishes it after installation. Quick capture names a writable destination and revision instead of a projected row. Neither path adds mutation primitives to template evaluation.

## Identity and immutable data

Use typed tuples or equivalent structured keys. Joining display strings loses boundaries, types and duplicates.

| Item | Required contents and lifetime |
|---|---|
| Source snapshot | Adapter namespace, stable source key, opaque revision, ordered records and optional origin map. A template alias resolves to a source without becoming its identity. Revision covers unsaved changes when the editor is authoritative. |
| Record | Record key = (adapter, source key, local ID). Retain immutable nested fields, source order and revision. A durable local ID survives ordinary edits. For ID-less data use an explicitly revision-local locator. Never create IDs on read or promise continuity after ambiguous moves. |
| Selected object | Prefer an adapter-supplied object key scoped to the record. Otherwise use the record and its original field/index path within the snapshot. Two equal tokens at different positions differ. Selecting the same clock through two tag branches still identifies one clock. |
| Origin | A field or element path, revision and optional one or more half-open byte spans in the original encoding, plus an opaque adapter locator if needed. A range can reference both endpoints. Derived days can point back to a range without acquiring an editable day token. |
| Binding | Producing node and step, alias, selected value, zero-based position in the evaluated collection, original path/position and object key when available, origin references and parent binding. Drill segments also carry their depth. This ordered chain retains outer objects after inner expansion. |
| Occurrence | Record reference, ordered template path including source introduction and sibling node IDs, binding chain, typed group path and scoped computed values. One row per route, even when labels and values match. |
| Result | Ordered groups with keys, label, summaries and children, plus leaves with occurrence reference and formatted text. Keep logical groups and summaries even where headings are hidden. The host can resolve every leaf back to its snapshot. |

A leaf key uses template ID, route, record key, ordered selection tokens and group path. A selection token includes producer and object key plus the repetition ordinal for repeated selections of that same object at that step. Use position when no stable key exists. A group key uses its parent route, node ID and typed key, including each repeated drill level. Formatting and sort rank never enter identity. Keep revision and evaluation generation alongside keys for freshness. A stable key can help restore focus but cannot authorize an edit. After regrouping try the same record and surviving object keys, then nearest visible ancestor.

Keep source values immutable at ingestion, using owned validated data and read-only types. Freeze recursively in tests. Share records, ancestor paths and bindings across rows. Never copy an entire source object per leaf. Derived objects without an origin get deterministic evaluation-local identity from the expression site, input occurrence and output element path. A later expansion must reuse that identity. A function rebuilding objects from values cannot infer source identity by equality. Preserve direct source selections for anything that needs editing or deduplication across branches.

## Templates and extensions

Use one versioned JSON tree for portable text and visual editing. Explicit node and step IDs survive reordering. Expressions are tagged data with lexical references. The [portable example](TEMPLATE-SEMANTICS.md#portable-template-and-visual-editing) defines the interchange subset. JSON is verbose for manual authoring, but avoids maintaining a second parser and an editor-only model. Validate shape, references, function signatures, binding scope and dependency cycles before projecting. Keep a resolved plan transient and regenerate it from the document.

Use a small interpreter with explicit conditionals and named calls. A catalog entry declares a versioned name, parameter and result types, documentation and a trusted pure implementation. Pass only explicit immutable arguments. Declare time, zone and other context as parameters. Do not load code from a template. The host must trust registered implementations to honor purity. Unknown functions survive editing and block evaluation with a diagnostic. Share computed expressions through template definitions before adding new built-ins. Arbitrary Elisp, legacy import and a plugin runtime are deferred.

The same scope information can drive keyboard completion and previews of selected objects, inherited sort rules and counts. Keep drafts separate from the last valid result. Template switching can reuse source snapshots. One-line capture and opening an original entry are host commands, independent of template evaluation.

## Adapter contract and write boundary

[Milestone 5](ORG-EDITING.md#write-boundary) implements these operations for explicitly writable local Org files, including revision-checked subtree transfers between two files. [Correctness review](ORG-EDITING-REVIEW.md) covers failure recovery and limits.

| Operation | Contract |
|---|---|
| Describe | Declare namespace, field shapes, optional common mappings and capabilities such as locate, create or edit. Read-only is the default. |
| Snapshot | Given a host-resolved source, return complete ordered records, revision and available origins. Report ambiguous IDs. No hidden writes. A change notification only requests a fresh snapshot. |
| Locate | Resolve a record and optional selected object/field at an expected revision. Return a precise target, a choice of underlying targets, or a stale, ambiguous or unsupported result. |
| Prepare edit | Given an explicit operation, target, expected revision and proposed value, return a reviewable change with affected spans and expected old contents or an equivalent backend transaction. Include native side effects. |
| Apply | Recheck the revision and expected target under the backend's write protocol. Commit one undoable change or report a conflict without applying a stale patch. Return the authoritative snapshot or request a reread. |

Start with a single source per transaction. Preserve original encoding, line endings and unrelated bytes. An atomic rename alone cannot prevent an intervening writer. Use a backend with coordinated revision checks, or return a proposed patch for explicit reconciliation when safe application is unavailable. Avoid competing buffer and disk writers. On external change retain the user's draft, reload and resolve again. Never replay an offset against a different revision. Undo belongs to the authoritative writer and triggers the same reread and refresh as any edit.

For [case E](BEHAVIOR.md#e-two-files-one-edit), distinguish two Review records even if the local ID strings collide. Flag an ambiguous unqualified ID and refuse automatic cross-file resolution. A tag edit in A invalidates every active view using A, including views where A was previously filtered out. Reparse the whole affected source first because other records may inherit changed properties. A removed occurrence is a normal result. A computed label has no implicit inverse.

### Optional Emacs backend

**Evaluate Emacs first for Org fidelity, keep it optional.** Native parsing and operations are attractive for planning, inherited properties, repeat completion and undo in a live buffer. [Case D](BEHAVIOR.md#repetition-is-separate-from-display) provides isolated evidence for completion. It does not establish lossless file editing. A separate parser offers easier deployment without Emacs but would need its own compatibility evidence for these operations.

Test an isolated Emacs process with explicit Org settings and synthetic input behind the same adapter contract. Exchange versioned data and named operations only. Convert buffer positions to original byte spans, checking Unicode, CRLF and narrowing. Compare before/after bytes, undo, stale edits and all intended completion side effects. For an already edited buffer, require an explicitly connected session as sole writer or refuse the write. Startup cost, configuration variance and synchronization are the tradeoffs. Prefer read-only support until these checks pass. No Emacs process belongs in the first milestone.

## Rebuilding, cost and tests

**Test against observable output.** Pair the hand-specified fixture trees with invariant checks on small generated inputs. Adding a sibling must leave every original branch unchanged. Changing only a label must preserve membership and keys. With no filters, each path in a drill must terminate exactly once per input occurrence. For adapter tests, compare byte differences against the allowed spans as well as checking the resulting tree.

**Rebuild affected views fully first.** Publish a result only if the source revisions, template revision and request generation still match. Cancel superseded previews. Sorting, group movement, distinct totals and inherited inputs make partial updates easy to get wrong. If measurements justify incremental work, first reuse unchanged record projections, then rebuild affected buckets and ancestors. Maintain the full evaluator as the oracle, including for edits that remove the last member of a group.

For one record, sequential independent axes of lengths 2, 3 and 2 produce 12 rows. Nested dependent arrays cost the sum of their actual child lengths. Sibling work adds. Count intermediate rows as well as leaves. Grouping and simple reductions take expected linear work per level with keyed buckets. Distinct reductions need space per unique key. Sorting a bucket of size n costs O(n log n) comparisons. Precompute sort keys once. Shared paths save memory, but materializing every binding path for export still costs the total path length.

Use explicit depth and work budgets with deterministic failure, and cancellation between steps. Filter early when the author requests it. Never move a filter across a binding or summary silently. Measure rows per step, distinct keys, peak memory and latency on synthetic fan-out and deep paths before adding caching or streaming. Truncating a preview must never silently change totals.

## First executable milestone

**One headless projection library and fixture suite.** Inputs are in-memory source snapshots, a version 1 template and a small fixed catalog. Output is a serializable ordered tree with raw keys, summaries, text, record keys, binding histories, origin references and diagnostics. Use only the operations exercised below. No source parsing, actual writes, UI, database, legacy importer, standalone combination operator or incremental cache.

Acceptance requires one repeatable test command with these checks.

1. [A–C and F](BEHAVIOR.md#a-expansion-and-binding) match the [specified projections](TEMPLATE-SEMANTICS.md#projection-examples). Verify six person/tag leaves, seven sibling leaves, four drill terminals, two after the named filter and three JSON leaves. Compare order, depth, bindings and distinct occurrence keys, including equal tags and identical sibling definitions with different IDs.
2. Project supplied structured time data flat and as year/month/day. Require eight leaves, seven days, two separately targeted same-day events and a generated day linked to its range. Verify 12 three-axis leaves and clock totals of 180 by occurrence versus 90 by object.
3. Test qualified fields from two sources, computed dependencies, lazy conditionals, missing versus null, stable ties and local source append. Reject ambiguous expansion, duplicate node IDs, unknown functions, cycles, invalid scalar expansion and exceeded limits with the specified locations.
4. Round-trip the portable example through parse, one tree edit, serialize and reparse. Assert structural equality to the edited tree, unchanged IDs and the expected new output.
5. Project frozen inputs twice with identical results. Replace P's tags with one value and expect two leaves while the old tree retains six. Replay E's snapshots in memory for 6 → 5 → 4 → 5 → 6 leaves. Compare each to a fresh run and verify no change to B. Source mutation and undo mechanics remain adapter tests.

Stop when these pass. The milestone tests the engine's expressive power without committing to a particular editor or Org writer.
