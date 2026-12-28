# Visual template builder · Milestone 4

The following controls apply to Lisp templates. See [Fields and JavaScript views](FIELDS.md) for the F7 inspector, field designer and the clause controls used by JavaScript-style templates.

## Start in Firefox

Use Node 26, Firefox and Emacs with bundled Org. Run `npm ci` once, then start the synthetic studio workspace from this checkout.

```sh
npm run workspace -- examples/builder/workspace.json
```

Open the printed loopback URL in Firefox and enter the separate pairing code. Keep the terminal open. Press Enter there for a fresh code and Ctrl+C to stop. The [workspace manifest](../examples/builder/workspace.json) pins today to **17 September 2026**.

Press **F3** to build the current native template. Choose **F8 → New visual template** for a blank list, two columns, source groups with counts or an interactive Org day. Choose sources in the creation dialog. **Manage → Duplicate template** starts an independent draft from the current text. **Save** writes to the local managed template library. The launcher prints its location. Later launches use that library in preference to the example seeds.

![Chronological agenda with the column designer open](screenshots/agenda.png)

## Working in the panes

Select a heading or occurrence in **Preview**. The structure tree reveals its logical branch, including ancestors whose headings are hidden. The properties panel provides the heading or grouping rule, an example and links to the effective result format and sort. Select a clause in **Structure** to highlight the results in that branch and its descendants. Highlighting represents the scope of a rule. A child may override an inherited format. The active preview row retains its own selection.

Use the breadcrumbs to go up a level. **＋ Add here** inserts into the selected branch, even when you have selected a step within it. A **Section** has one heading. A **Group** makes a heading for each key. For another level under a group, add a **Branch** and group that branch. Siblings receive the same parent membership and run independently. **Expand** produces one occurrence per item. **Drill down** takes successive elements of a path. [See a drill-down](screenshots/drill.png).

Toggle each pane in the toolbar. Drag the separators or focus one and press Left or Right, with Shift for larger changes. The diagonal arrow maximizes a pane and **Restore** brings the others back. **Source** opens CodeMirror alongside the controls. **F3** switches between the builder and the text workspace. **F2** returns to the working outline.

| With Structure focused | Effect |
|---|---|
| Up, Down, Home, End | Select a visible item |
| Left, Right, Space | Go to parent, enter a branch or toggle its children |
| Enter | Focus properties |
| Insert or + | Search the insertion menu, then press Enter |
| Alt+Up / Down | Reorder steps or sibling branches |
| Alt+Right / Left | Nest under the previous sibling or move out one level |
| m | Choose a different parent for a step or branch |
| d, Delete | Duplicate a branch or request deletion |
| Ctrl+Z, Ctrl+Shift+Z | Undo and redo across committed visual and textual edits |
| Ctrl+Enter, Ctrl+Shift+Enter | Run immediately or validate and save |

Drag the label of a branch or step to the top or bottom edge of a peer to reorder. Drop in the middle of a parent to nest. [Example after reparenting](screenshots/reparent.png). A move that breaks a named dependency or would redirect it to another declaration is refused. Moving under a new parent intentionally changes the incoming records and inherited rules.

### Expressions and formatting

Use **Choose** beside a value to search fields, bindings, conditions, functions and imported helpers. **Value** adds a literal or list. **Wrap current** nests the current expression inside a call and keeps its arguments. Edit the resulting inputs recursively. Function details include a signature and insertion example. **Import org** at the view level makes the standard library available, normally with prefix `o/`. [Search a catalog](screenshots/catalog.png).

The small circle samples the expression on the selected preview item. The [probe](screenshots/probe.png) also accepts a retained source and record number. Its report distinguishes a skipped calculation, an absent value and a value on a different route. The angle brackets open the exact expression in Source. **F4** visits a diagnostic.

For rows, select **Result format**. Use **Columns**, set fixed width or flexible weight and minimum, choose alignment and overflow, then add text, fields or columns. **Multiline** adds another line. **Style** wraps content, **Conditional style** selects between styles, and **Conditional** switches content. Add named styles at the view level. Inner spans override only attributes they specify. [Style controls](screenshots/styles.png) use the existing theme colors and emphasis settings. A section's heading is edited on the section itself. For a group, use **Format heading**. Local result formats replace inherited ones. Sort keys extend the inherited order until **Ignore inherited sort** is enabled.

## Seven views from a blank list

The [Firefox tests](../test/workspace/builder-browser.test.mjs) start each recipe with **Blank list**, both studio sources and **Import org**. They type names, text and numbers into the controls, select expressions from the catalogs, and save the generated native files. Opening Source for a screenshot does not change the draft. The names below are choices in the controls.

| View, source and screenshot | Build it visually | Verified outcome |
|---|---|---|
| [Chronological](../examples/builder/agenda.reorg) · [image](screenshots/agenda.png) | Expand `o/agenda-slots` as `slot`. Group by `slot.day`, order headings by key, sort results by `slot.time` then `.title`. Use a six-character right-aligned time column and a flexible title. | 25 occurrences. The first day runs from 09:00 through 16:00. Untimed entries follow concrete times. |
| [Task groups](../examples/builder/groups.reorg) · [image](screenshots/groups.png) | Filter with `o/todo?`. Group by `o/category` and order by key. Add a branch grouped by `.todo`. Order its headings using explicit ranks. | 27 tasks. Editorial, Events and Production each show NEXT, TODO, WAITING and then DONE. |
| [Calendar](../examples/builder/calendar.reorg) · [image](screenshots/calendar.png) | Expand agenda slots. Add three nested branches. Group each by the year, month or day function with `slot.day` as input. Order each level by key. | 25 occurrences across 2026 and 2027, with results at level four. |
| [Overdue](../examples/builder/deadlines.reorg) · [image](screenshots/deadlines.png) | Calculate `deadline` with `o/deadline`. Filter with less than, comparing `deadline.day` to `today`. Add AND with `o/open?`. Sort by the deadline day. | Two results, sign language interpreters followed by image credits. |
| [Clock report](../examples/builder/clocks.reorg) · [image](screenshots/clocks.png) | Expand a list of Plan and Review to repeat every record. Expand `o/clocks` as `clock`, group by category and sum `clock.minutes` by distinct clock objects into `minutes`. Add `duration` of `total.minutes` to the heading. | 14 occurrences of seven clocks. Editorial 4h 30m, Production 1h 25m, Events 1h 55m. |
| [Deep branches](../examples/builder/nested.reorg) · [image](screenshots/nested.png) | Create an In progress section filtered by `o/open?`. Nest source, category and status groups, then a Tasks section. Return to the view and add a Completed section filtered by `o/done?`. | Two independent root siblings, six visible levels, 27 occurrences. |
| [Interactive agenda](../examples/builder/interactive.reorg) · [image](screenshots/interactive.png) | Add a Date parameter, Date state initialized from it and three commands using Next day, Previous day and Today. Make a retained section with a date-label heading. Bind n, p and 0 there. Expand agenda slots, compare their day to the state and sort by time. | Three results on the 17th. The retained heading still handles navigation on the empty 21st. |

**Which total?** Each occurrence counts every incoming row in the bucket. Original records count once per qualified source record. Distinct objects count once per selected identity, even when a different expansion repeats it. In Editorial the first option counts six, the second counts three and the third counts three clocks. Choosing record identity would also combine separate clocks from the same record. The sample comparison uses the first visible measured bucket at a site when it directly contains up to 2,000 leaves, within 20,000 row and binding visits overall. It omits ambiguous or expensive comparisons. The engine always computes the requested measure independently.

## Edit the modern agenda

Run `npm run workspace -- examples/workspace/native.json` for the separate [agenda-cases workspace](NATIVE-WORKSPACE.md). Open **Agenda · modern**, press F3 and select **Schedule** in Preview. Change the heading to Timetable. Select its Filter and use **+ AND**. The new condition starts true, so membership is preserved until you choose a predicate. Change the time sort to descending. Move the section above Due. Toggle Source to inspect [the four synchronized panes](screenshots/modern.png). The regression test compares every saved byte against just those four changes, including the original helper definitions and untouched siblings.

## Source integrity and limits

The [builder index](../src/workspace/builder.ts) addresses forms in the current native reader document. It is discarded on source changes. Visual controls propose range edits. The existing compiler validates the complete candidate against the pinned libraries before dispatch. CodeMirror receives one isolated transaction per change, with the same history and draft listener as typing. Moving a form carries contiguous leading comments and its trailing line comment. A blank line separates detached comments. Splices preserve untouched raw bytes and retain original separators inside moved code. The builder never serializes a reconstructed view.

The worker associates each row with a compiler site on the successful draft. These offsets are separate from occurrence identity and unavailable on a stale preview. The existing selection restoration uses qualified record, route and object identities. Duplicated, indistinguishable siblings have independent handles. If a later edit makes a match ambiguous, selection may reset. Reparenting changes the logical route.

- **Invalid drafts** stay in CodeMirror. A syntax or static error pauses visual editing. Runtime failures keep the last successful preview marked stale. Use Source or Undo to recover. [Invalid draft](screenshots/invalid.png) · [Conflicting save](screenshots/conflict.png). A conflicting save preserves the external file. Use Save As to keep a second copy.
- **Text-only work** includes defining arbitrary functions, editing argument lists, writing `let` bindings and maps, changing import aliases, authoring library exports and defining custom comparators. Existing calls can be chosen visually. Standard collection operations provide callback bodies with preset arguments. Existing comparator keys can be edited visually. Large individual expressions with over 128 immediate items use a source excerpt. A protected expression can be wrapped or moved intact. Destructive changes through comments or opaque code require Source.
- **Scope and types** are checked by the language. Renaming a referenced declaration has no automatic cascade. Use Source for a coordinated rename. Completion uses authorized observed shapes and known transformations. Dynamic results can have fields the catalog cannot infer. Data-dependent errors are reported by the preview worker. JSON templates keep their JSON editor.
- **Scale** was checked with [100,000 synthetic records](screenshots/large.png) in a virtualized projection. The structure tree is for authored forms and is not virtualized.

## Correctness and usability review

After the seven creation workflows, a separate pass challenged the editing boundaries with hand-authored synthetic inputs. The following regressions are covered in the [builder tests](../test/workspace/builder.test.mjs) and [Firefox scenarios](../test/workspace/builder-browser.test.mjs).

| Challenge | Result and correction |
|---|---|
| Move a filter above its expansion, or between parents with different declarations of the same name | The compiler rejects the missing dependency. The builder checks for changed bindings before a move that could otherwise compile. |
| Move a commented section across CRLF and LF boundaries, save, undo, save, redo | Range copies preserve original separators. The history effect restores them after a save changes the draft's base. The custom function, anonymous function and local binding stay intact. |
| Select a field whose name contains delimiters, or a numeric object key | Field insertion now uses quoted lookups for these paths. A test projects the original value and verifies that the name cannot inject another clause. |
| Change a nested style, then edit its condition | The style argument now has an explicit selector. Formatting controls follow content positions and stay out of a comparison's operands. |
| Switch templates with the outline focused | The keyboard handler previously consulted a cleared projection. It now follows only navigation keys on a live model. The tests also fail on uncaught Firefox page errors. |
| Drag branches and move a filter using the keyboard | Pointer capture handles reparenting across rows. The destination picker makes cross-parent moves possible without dragging. |
| Replace a saved file externally while editing, or introduce invalid syntax | Firefox keeps the in-memory draft and does not overwrite the external revision. Undo recovers from incomplete syntax with the prior preview available. |

## Reproduce the checks

Run `npm run typecheck`, `npm test`, `npm run test:language`, `npm run test:org`, `npm run test:backend` and `npm run test:workspace`. The workspace suite uses real headless Firefox, temporary profiles, loopback and synthetic test libraries. The [source tests](../test/workspace/builder.test.mjs) also replay the seven exports in an isolated copy of the example workspace.

For intentional screenshot and example updates only, run the following commands. The capture run overwrites the tracked images and seven example templates. Ordinary test runs compare the authored files to the checked-in examples.

```sh
npm run build:workspace
REORG_CAPTURE=1 node --test --test-isolation=none test/workspace/builder-browser.test.mjs
```
