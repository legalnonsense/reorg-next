# Reorg Next

A keyboard-driven local workspace and a headless TypeScript library for projecting immutable, structured records into recursive views. One record can appear in multiple branches with different selected values, ordering and text.

## Launch the Firefox workspace

Use Node.js 26, npm, Firefox and Emacs with bundled Org and native JSON support. From the checkout run `npm ci` once to install development tools. Then run

```sh
npm run workspace
```

Open the printed loopback URL in Firefox and paste the separate pairing code. Keep the terminal open. Each code works once for two minutes. Press Enter in the terminal for a fresh code after a page refresh or an hour of API inactivity. Pairing another window revokes the previous session. Stop with Ctrl+C.

The [demo library](examples/workspace/workspace.json) loads two synthetic Org files. Try the chronological agenda, tasks by status, category and status, yearly calendar, clock totals and project paths. Project paths hides the intermediate source headings. [Briefing](examples/workspace/briefing.json) shows computed fields, conditional formatting and independent branches. [Tag index](examples/workspace/tag-index.json) combines expansion, drill-down, history and a fallback for untagged headings.

| With the outline focused | Action |
|---|---|
| `t`, then type and press Enter | Choose a template by name |
| `[` / `]` | Previous / next template |
| Up, Down, Home, End, Page Up, Page Down | Move through visible rows |
| Left / Right, Space | Fold or visit parent, open or visit child, toggle |
| Shift+Left / Shift+Right, `-` / `+`, `*` | Fold/open subtree, fold/open all, open siblings |
| `/`, Enter / Shift+Enter, Escape | Search all rows, reveal next / previous match, leave search |
| `f`, `r`, Escape | List sources and warnings, reload sources, cancel pending work |
| `d`, F8 | Switch light/dark theme, search commands |

Shortcuts live in [commands.ts](web/commands.ts). Selection, folds and scroll stay with each template in the current window. Browsing, changing templates and running template commands reuse the loaded Org data. The two most recent successful outlines are cached. Other switches reuse the same snapshots. There is no automatic file watcher.

### Manage the day

Run `npm run daily` on Linux for a writable **Daily**, **All entries** and **Inbox** workspace. Each launch makes a fresh temporary copy of three synthetic Org files and dates the example for today. The terminal prints the path for reopening that copy. Writes require `/usr/bin/python3` and a filesystem supporting atomic rename exchange.

Press **q** to capture a task, type its title and press Enter. Select either appearance in Daily, then **s** to reschedule, **!** to set priority or **x** to complete. **a** or right-click opens all actions. Use **F3** to customize the dashboard. Completion uses isolated Org. If you rely on personal hooks, configure `externalCompletion` and finish those tasks in Emacs.

[Daily guide and file configuration](docs/DAILY.md) · [Dashboard screenshot](docs/screenshots/daily-dashboard.png) · [Correctness and data-loss review](docs/DAILY-REVIEW.md)

### Edit Org entries

Files open read-only by default. To try [entry editing](docs/ORG-EDITING.md) on Linux, use a temporary copy of the [synthetic workspace](examples/editing/workspace.json). Writes require `/usr/bin/python3` and a local filesystem supporting atomic rename exchange.

```sh
work=$(mktemp -d)
cp examples/editing/* "$work/"
npm run workspace -- "$work/workspace.json"
```

In Firefox, select a task and press **Enter**. **F6** switches between local fields and the CodeMirror Org draft. **Ctrl+S** saves to disk and refreshes the view. **i** starts an entry. Use **Undo save** to reverse a saved change. Use **F8** for commands.

To use your own files, set `"editable": true` individually on their Org manifest entries. Read the [write requirements, conflict handling and cross-file limitations](docs/ORG-EDITING.md#write-boundary) first.

### Build a view visually

Run `npm run workspace -- examples/builder/workspace.json` to open [seven views created entirely in Firefox](docs/BUILDER.md#seven-views-from-a-blank-list). Press **F3** on a native view, or **F8 → New visual template** to start from scratch. Select an item in the preview to find its branch. Use **＋ Add here** for filters, groups, calculations, formatting and commands. Toggle **Source** to work on the same draft in CodeMirror.

[Builder guide, keyboard controls and screenshots](docs/BUILDER.md) · [Four-pane agenda](docs/screenshots/modern.png) · [Interactive day](docs/screenshots/interactive.png)

### Edit a template

Choose **F8 → New Reorg view** to write a native template. For the [interactive agenda examples](docs/NATIVE-WORKSPACE.md), run `npm run workspace -- examples/workspace/native.json`. Try **n** and **p** on the date heading, **Parameters** to change inputs, and **Evaluate** in the editor to inspect an expression on the selected record.

Press **F2** to edit the selected template. Try **Manage → Duplicate template**, give the draft a name and change a label. The right pane updates after 180 ms of inactivity. Click Live to pause. If evaluation fails, the previous successful outline stays visible with a stale marker. The Problems panel selects the offending source range. Warnings still allow preview and save.

| In Edit | Action |
|---|---|
| Ctrl+Space, arrows, Enter | Complete a key or expression token, including function signatures and field paths |
| Ctrl+F, Ctrl+Z, Ctrl+Shift+Z | Search and replace, undo, redo |
| Ctrl+Enter, Ctrl+Shift+Enter | Run immediately, validate and save |
| F4, Shift+F4 | Select the next or previous problem |
| Tab, Shift+Tab | Move between controls, editor, splitter and outline |
| Left / Right on splitter, Shift for larger steps | Resize panes. Home and End move to bounds. Enter maximizes the preview. |
| F8 | Find commands including Focus outline, Restore equal panes and Template language |
| F2 | Return to Work without losing the draft |

Drag the divider or use either pane’s maximize button. **Reference** lists properties, functions and available source fields. **Manage** creates, duplicates, renames, deletes, reverts or copies a draft. New and duplicate entries are unsaved. Save As validates a new copy and keeps the original draft. A dot marks unsaved changes. Switching templates preserves invalid drafts too. Save or copy them before closing or refreshing the window.

### Where templates live

The first save, persisted rename or delete seeds a private directory next to the manifest. The default is `examples/workspace/.reorg-workspace.json.templates/`. The terminal prints the exact directory. Its `index.json` maps names to opaque IDs, with raw UTF-8 templates in `<id>.json` or `<id>.reorg`. Subsequent launches use that library. Template management leaves original example files and source data untouched. A conflicting disk change blocks replacement. Use **Save As** to keep both versions or **Revert to disk** to discard the draft after confirmation.

Pass a trusted local manifest to choose different files. This example needs no Emacs.

```sh
npm run workspace -- examples/workspace/catalog-workspace.json
```

Paths are relative to the manifest. Supply a `name` and a `templates` array of saved `{name,file}` entries. Use `org` for an alias map of paths or `{file,key?,settings?,editable?}` objects and/or `snapshots` for an array of JSON files containing [alias-to-snapshot maps](examples/items.json). Aliases must be unique. Specify settings per Org file. Use trusted local directories. Restart after changing the manifest or configured settings. Template files in the manifest seed the library once. Source reload replaces the complete data generation only after a successful read.

Run `npm run test:workspace` for outline, host and real headless Firefox tests. Run `npm run bench:workspace` for synthetic Firefox timings. Both require loopback access. Set `FIREFOX` to the browser executable if it is outside `/usr/bin/firefox`. See [workspace implementation and limitations](docs/WORKSPACE.md#milestone-3c-implementation).

## Headless library

Use Node.js 26 and npm. TypeScript and the Node type declarations are development dependencies. The compiled engine has no runtime dependencies.

```sh
npm ci
npm test
npm run typecheck
npm run demo -- examples/items.json examples/catalog.json
npm run demo -- examples/notes.json examples/clocks.json
```

`npm test` builds and runs the core suite without Emacs. `npm run typecheck` checks both the platform-neutral engine and Node adapter without emitting files. After `npm run build` you can also run `./demo.mjs sources.json template.json`. It prints the outline on stdout and diagnostics on stderr. Exit codes are 0 for success, 1 for input or projection errors and 2 for incorrect usage.

The [clock example](examples/clocks.json) shows two clocks under two tags. The four displayed occurrences total 180 minutes. The two distinct clocks total 90.

## Native .reorg templates

Native `.reorg` is the canonical authoring format. Stage 3D.3 adds [structured presentation and interactive commands](docs/LANGUAGE-PRESENTATION.md) to the headless interpreter. Stage 3D.4 adds [native CodeMirror editing, rich Firefox previews and commands](docs/NATIVE-WORKSPACE.md) alongside JSON v1. From the checkout with Node 26 and the development tools installed, try

```sh
npm run demo:language -- examples/items.json examples/proposed/catalog.reorg
npm run demo:language -- examples/proposed/data.json examples/proposed/drill.reorg
npm run demo:language -- --studio examples/proposed/agenda.reorg
npm run demo:language -- examples/notes.json examples/language/selected.reorg
npm run demo:language -- --cases examples/proposed/agenda-cases.reorg
npm run demo:language -- --cases examples/language/agenda-modern.reorg
npm run demo:language -- --studio examples/proposed/work-list.reorg
npm run test:language
npm run bench:language
```

The JSON demos and benchmark need no Emacs. `--studio` and `--cases` load the bundled synthetic Org fixtures through the isolated batch adapter. The language tests also use that adapter. The CLI allowlists the bundled [Org](libraries/org.reorg) and [studio-tools](examples/proposed/studio-tools.reorg) libraries, reads inputs only, prints a plain outline and writes diagnostics to stderr. Templates cannot open files.

After `npm run build`, use the headless API with the [items snapshot](examples/items.json) or your own alias map.

```js
import { readReorg, printReorg, compileReorg, projectReorg } from './dist/language/index.js'
import snapshots from './examples/items.json' with { type: 'json' }

const source = '(view catalog (from ["items"]) (expand label .labels) (sort label .title) (format (concat label "/" .title)))'
const document = readReorg(source)
const original = printReorg(document)
const program = compileReorg(document)
const result = projectReorg(snapshots, program)
```

- `readReorg` returns a lossless token stream, nested forms with half-open UTF-16 offsets, line starts and recoverable diagnostics. `printReorg` reproduces the original text including BOM, comments and line endings. Treat the document and compiled result as immutable.
- `completeHead(document, cursor)` suggests clause or function names at the start of a list, including in incomplete drafts. It returns `{from, to, names}` for the whole token, or `undefined` outside a list head. The cursor is a UTF-16 offset. This headless helper uses syntax alone.
- `compileReorg(textOrDocument, {libraries, pins})` resolves imports and checks the view without reading records. Its result has a node and step site map and `locate(path)`. The internal template now contains references to native instructions. Pass the whole compilation to `projectReorg`.
- `projectReorg(snapshots, textOrCompilation, options)` returns the engine tree and source-located warnings. Options include `params`, `state`, `descriptors`, a pinned `today`, `limits`, `maxDepth`, `maxRows` and `cancelled`. A failure throws `LanguageError` with a diagnostic, source range and available module, call and record context.
- See [programmable views](docs/LANGUAGE-RUNTIME.md) for runnable examples, library signatures, Org selectors, runtime boundaries, tests and benchmark results.
- Use [ReorgSession](docs/LANGUAGE-PRESENTATION.md#state-and-explicit-activation) for atomic commands, or `plainText`, `runs` and `layout` for headless display. Generated branches remain deferred.

## Read-only Org adapter

Install Emacs with bundled Org and native JSON support. Run these commands from the checkout. Set `EMACS` to an absolute executable path to test another build. The compatibility test is also part of the integration suite.

```sh
npm run test:backend
npm run test:org
npm run demo:org -- examples/org/flat.json notes=examples/org/dates.org
npm run demo:org -- --settings=examples/org/workflow.json examples/org/flat.json notes=examples/org/workflow.org
npm run demo:org -- examples/org/reviews.json examples/org/list.json a=examples/org/a.org b=examples/org/b.org
npm run bench:org
```

Pass one or more JSON templates and explicit `alias=path` arguments. The last demo projects two different views of the same two files using one isolated batch process. The date demo supplies the named `include@1` predicate for scheduled, deadline, active and range events. [Workflow settings](examples/org/workflow.json) define three TODO sequences and CATEGORY inheritance.

```js
import { readOrg } from "./dist/org/index.js"
import { project } from "./dist/index.js"

const batch = await readOrg({ notes: {
  file: "examples/org/dates.org", settings: { inheritProperties: ["CATEGORY"] }
} })
const view = { version: 1, id: "titles", from: ["notes"],
  root: { id: "all", format: ["get", "r", "title"] } }
const leaf = project(batch.snapshots, view).tree[0].children[0]
const target = batch.lookup(leaf.record, leaf.revision, ["events", 6, "tokens", 0, "time"])
if (target.status === "ok") console.log(target.slices[0].toString()) // 17:00
```

`readOrg` accepts paths or per-alias objects with `file`, optional stable `key` and `settings`. Reuse the frozen `snapshots` directly with `project`. Inspect `warnings`, `backend`, `timings` and `metadata[sourceKey]` separately. Lookup accepts a field path or selected object ID and returns copies of the original byte slices. Catch `OrgError` and inspect `diagnostic` on failure. The adapter also exports `describe`. Options include `emacs`, an AbortSignal named `signal`, `maxInputBytes`, `maxReplyBytes`, `timeoutMs` and `maxSlots`. See the [Org contract, limitations and measurements](docs/ORG-ADAPTER.md).

## Public API

Import the built ES module from `dist/index.js`. Types include `Snapshot`, `Template`, `Expression`, `Options` and `Projection`.

```js
import { project } from "./dist/index.js"

const sources = {
  notes: {
    adapter: "memory", key: "inbox", revision: "1",
    records: [{ id: "A", fields: { tags: ["red", "blue"] } }]
  }
}
const template = {
  version: 1, id: "tags", from: ["notes"],
  root: {
    id: "list",
    steps: [{ id: "pick", expand: ["get", "r", "tags"], as: "tag" }],
    sort: [[["get", "b", "tag"], "asc"]],
    format: ["get", "b", "tag"]
  }
}
const { tree } = project(sources, template)
console.log(tree[0].children.map(leaf => leaf.text)) // ["blue", "red"]
```

- `parseDocument(text)` parses JSON and rejects duplicate keys. Use it for both inputs before projecting text. Edit the draft as data and serialize with `JSON.stringify`. Validation of template semantics happens at projection time.
- `project(sources, template, options?)` returns `{ tree, warnings }` synchronously. Failures throw `ProjectionError` with a structured `diagnostic` containing a code, path and available node, step, record and binding positions. No partial output is returned.
- Map logical source names to ordered snapshots. Supply a nonempty string or safe integer ID per record, unique within its source. Use a revision-local locator if a durable ID is unavailable. Keep the original snapshots for lookup by qualified record key and revision. Optional `origins` on a record address nested fields by path and may carry an object ID, half-open byte spans, a JSON locator and a derived flag. See [notes.json](examples/notes.json).
- A source can recur across separate `from` and `append` lists. Selected aliases for the same adapter and source key must agree on revision, ordered records and origins or projection fails with `SNAPSHOT_CONFLICT`. Duplicate resolutions within a single list remain invalid.
- Walk the ordered tree recursively. `scope` is unheaded. Print a `group` heading only when `show` is true. Hidden and empty scopes retain summaries. Leaf `depth` starts at 1. Leaves carry text, opaque identity, record reference, route, groups, computed fields, current bindings and ordered `history`. Array order links each binding to its predecessor. Missing computed values are omitted, explicit nulls retained. Treat results as read-only.
- Options include `params`, `functions`, `maxDepth` (64 combined node and drill levels), `maxRows` (100,000 seeds and expansion outputs) and a synchronous `cancelled` predicate. Cancellation is cooperative. For stack safety, input value copying also guards against cycles and nesting beyond 512 containers.

### Named functions

Built-ins are `concat@1`, `upper@1`, `text@1`, `equal@1`, `missing@1`, `isNull@1`, `multiply@1` and `divide@1`. Supply trusted synchronous pure functions through `options.functions`. For example, use this entry with `["call","rank@1",["get","r","state"]]`.

```js
const functions = {
  "rank@1": {
    description: "Wait first", args: ["string"], returns: "number",
    run: state => state === "Wait" ? 0 : 1
  }
}
```

Functions receive only evaluated arguments. Null and the exported `Missing` sentinel propagate unless `inspectNullish` is enabled. Direct field references retain provenance. Function-created collections have derived identity and no automatic source target. Saving a collection such as `history` or `route` before expansion preserves its element identities across the resulting rows. The demo uses only built-ins.

## Scope

The [semantics](docs/TEMPLATE-SEMANTICS.md) and [architecture](docs/ARCHITECTURE.md) define the projection contract. Tests use synthetic data. Projections show stored dates only. Org may advance a repeater during explicit completion. The local workspace owns the UI, template library and authorized file edits. There is no background sync or legacy code execution.
