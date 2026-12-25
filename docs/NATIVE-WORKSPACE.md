# Native templates in Firefox · Milestone 3D.4

Press **F3** on a native template to open the [visual builder](BUILDER.md). Its source pane shares the editor, diagnostics and history described here.

## Try the agenda

Use Node 26, Firefox and Emacs with bundled Org. Install the development tools once with `npm ci`. Run this command from the checkout.

```sh
npm run workspace -- examples/workspace/native.json
```

Open the printed loopback address in Firefox and paste the terminal pairing code. This [manifest](../examples/workspace/native.json) uses synthetic records and fixes the host day to 10 January 2025.

- **Agenda · modern** opens on Friday 10 January with 25 occurrences. With the outline focused, press **n** and **p** for the next and previous day, or activate **Later** and **Earlier**. Press **a** to toggle archives. **F8** → **Return to today** resets the day. The template's `t` conflicts with the template picker and stays available through F8. Set the **files** parameter to `[]` to try the retained, navigable empty heading.
- Press **]** for **Agenda · legacy**. Open **Parameters**, set **date** to `2025-01-06` and apply. The view has 36 occurrences. Capital **F** and **B** work on the date heading. Lowercase **f** lists sources. The [compatibility notes](LANGUAGE-PRESENTATION.md) explain the differences between the two agendas.
- Press **t** to try the calendar, deadline, time report, interactive range and catalog examples. The regular `npm run workspace` demo also seeds a native Work list and Daybook alongside the existing JSON examples. A previously saved library keeps its own entries.

## Create, edit and save

Use **F8 → New Reorg view**, name it and select authorized sources. **Manage → New template** still creates JSON. **F2** switches between the outline and split editor. For a first view against the agenda fixture try this source.

```clojure
(view tasks
  (use org as o)
  (param files Sources (sources "org"))
  (from files)
  (where (o/open? record))
  (group status .todo)
  (measure n (count records))
  (heading (line (span emphasis key) "  " (text total.n)))
  (sort .title)
  (format (row (cell 14 right ellipsis (o/stem meta.source))
               (cell (flex 1 12) left wrap .title))))
```

| In the editor | Effect |
|---|---|
| Ctrl+Space | Complete a clause, field, binding, parameter, style, function or exported helper. Try `.ti` and `o/`. Use arrows and Enter to accept. |
| F8 → Go to definition | Jump to a local definition or open the pinned library read-only. Escape returns to the caller. |
| F4 / Shift+F4 | Navigate errors and warnings. Imported errors identify the library line and mark the caller or import when available. |
| Ctrl+F | Find and replace source. Use **/** in the outline to search full logical rows, including clipped text. |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo in this draft. |
| Ctrl+Enter | Run immediately, including while Live is paused. |
| Ctrl+Shift+Enter | Validate this exact draft against the current generation and save it. |
| F8 → Evaluate expression | Examine the expression at the caret or the selected subexpression on the selected occurrence. |
| F8 → Focus outline | Operate on the result without leaving split mode. |

The editor uses the [native reader](../src/language/reader.ts) for syntax, matching delimiter pairs, indentation, folding and syntax diagnostics. [Completion](../src/workspace/native-language.ts) follows lexical declarations and common selectors through observed paths. After `(expand event .events)`, try `event.`, then `(expand slot event.slots)` and `slot.`. Field catalogs have the same bounds as the JSON editor. They can be incomplete, and a suggested field can be Missing. Arbitrary helper return types are not inferred. The signature strip shows argument context and documentation. **Reference** searches the vocabulary and opens authorized modules.

Live runs after 180 ms of inactivity and waits for composition to finish. Later edits cancel older jobs. A bad draft leaves the previous outline marked stale and disables its actions. Drafts, undo, scroll and folds survive template switches in the window. Save or copy drafts before closing. The [managed store](../src/workspace/store.ts) writes raw UTF-8 under opaque IDs with `.reorg` or `.json` extensions. An omitted format in an older index means JSON. Comments, whitespace, BOM and unchanged line endings survive native saves. Revert and Save As handle revision conflicts. Original example files remain untouched.

## Inspect an expression

In the legacy view on 6 January, search the outline for `2:00pm` and select the A1 occurrence. Press F2, find `(find timed-now? candidates)` in the editor and use **Evaluate** on that call. The selected token has time `14:00`. Inspect `(agenda-key candidates range-days)` on the same occurrence. The key contains `2025-01-10`. Formatting and sorting really use different expressions.

[Probes](../src/workspace/probe.ts) replay the checked program using the same snapshot, parameters and state. They match the row, logical route, enclosing group paths and selection history, including duplicate ordinals. The dialog shows a phase path, type, sampled values and available origin paths. For filtered records choose a source and one-based record number in the dialog and evaluate the filter. A site outside that route can have no value. Short-circuited arms report why they were skipped. A command form previews its proposed parameters, state and occurrence count without applying the transition.

The inspector samples up to 20 matching evaluations in execution order, bounds nested values and limits the report to 32 KiB. It does not provide an unrestricted REPL or a complete trace of every callback. The ordinary replay limits apply, with a separate 100,000-event and one-second inspection guard.

## Host and renderer

- A trusted launch manifest supplies `templates` with `name`, `file` and optional `format` (`reorg` or `json`). A `.reorg` filename selects native mode by default. The launcher pins `org`, `studio-tools` and any configured `libraries` map of logical names to local files. Paths are relative to the manifest. Restart to approve changed library contents. Optional `today` supplies the civil day. Otherwise the launcher captures the local day at startup.
- **Parameters** accepts plain or JSON-quoted strings, ISO dates, HH:MM times, JSON booleans and numbers, JSON arrays for Strings and Sources, and `null` for explicitly nullable inputs. Clear a field for its default. Applying parameters initializes state. Compatible edits and switches retain state in memory. Saving a template does not persist session state.
- Only initial loading and explicit source reload can invoke Emacs. The [worker](../src/workspace/project.ts) validates and indexes the immutable native batch once on demand per projection worker. Standalone projection still charges for ingesting caller data. Each worker evaluation gets fresh runtime accounting for traversal, expressions and newly constructed values. The existing 15-second watchdog, 768 MiB worker old-generation limit, cancellation flag and 16 MiB packed output limit remain. A worker timeout can reconnect to the retained batch.
- [Commands](../src/workspace/native.ts) use scoped menus, checked against the exact successful job, row index and restoration key on replay. The worker resolves the target. The browser cannot supply a replacement record or executable code. Guards, writes and the candidate projection must succeed before the new outline appears. Old actions expire on replacement or a generation change. A probe never publishes a new view.
- [Rich rows](../web/Rich.svelte) use the portable [presentation model](LANGUAGE-PRESENTATION.md). A single logical string supplies the accessible name and search text. CSS grid positions columns using the actual font. Fixed and minimum widths use character units. Flexible tracks divide surplus space by weight. Layout can differ from headless grapheme counts. Inline actions also appear in F8. Reserved and conflicting chords stay menu-only.
- Plain lists keep the constant-height path. Mixed lists use [prefix heights](../src/workspace/heights.ts) and batched measurements of the mounted rows. The active path stays mounted. Resizing remeasures the window without running the template. [Restoration keys](../src/workspace/sites.ts) use logical ancestry and local sibling identity. Ambiguous repeated sites get separate revision-specific keys. An ambiguous edit can fall back to an ancestor, neighbor or first row. There is no persistent visual site map.

## Verification and measurements

```sh
npm run typecheck
npm test
npm run test:language
npm run test:org
npm run test:backend
npm run test:workspace
npm run bench:workspace -- --native
npm run bench:workspace -- --mixed
```

The [worker tests](../test/workspace/native.test.mjs) cover replay, deadlines, cancellation, pins, ambiguity, exact saves and source selection. [Firefox tests](../test/workspace/native-browser.test.mjs) cover authoring, imported errors, scope, date changes and a 100,000-record mixed outline. The latter checks End, folded search, active ancestry, mounted row count, pane resizing and a larger root font. Tests use temporary profiles and synthetic data. Keyboard focus and ARIA attributes were checked in Firefox. A physical screen reader and actual browser zoom were not tested.

[Benchmark](../test/workspace/benchmark.mjs) on Ryzen 7 3700X, Node 26.15.0, Firefox 162.0.1, Emacs 29.4.50 and Org 9.6.15. The plain view expands events and slots and sorts by day. The mixed view gives every other result a styled title and second line. Times are milliseconds. Cold includes pairing completion, Org reading, snapshot transfer, validation, projection, packing and two animation frames. The uncached switch reverses sort on the same batch. Warm projection is worker time within that switch, including compilation. Bytes are the decoded outline payload.

| Rows | Headings | Cold | Initial projection with indexing | Initial packing | Uncached switch | Warm projection | Bytes |
|---|---:|---:|---:|---:|---:|---:|---:|
| Plain | 100 | 949 | 27.5 | 1.3 | 42 | 4.2 | 6,583 |
| Plain | 1,000 | 1,889 | 147.4 | 10.3 | 59 | 26.3 | 65,985 |
| Plain | 10,000 | 18,453 | 1,259.2 | 73.8 | 328 | 219.3 | 677,987 |
| Mixed | 100 | 996 | 35.7 | 1.5 | 39 | 5.8 | 15,327 |
| Mixed | 1,000 | 1,925 | 177.5 | 9.1 | 83 | 31.9 | 153,929 |
| Mixed | 10,000 | 18,491 | 1,384.8 | 72.9 | 448 | 298.1 | 1,562,431 |

At 10,000 headings, 30 cached switches had median / p95 of 44 / 46 ms plain and 45 / 62 ms mixed. For 100 ArrowDown moves during an explicit source reload the corresponding times were 31 / 32 ms and 30 / 32 ms. The harness measures from keydown to the second animation frame after the expected DOM change. These observations meet the 150 ms switch and 50 ms movement p95 targets on this machine. Peak host RSS across the benchmark process reached roughly 1.1 GiB during the staged reload. The cold load and resident memory are still substantial.
