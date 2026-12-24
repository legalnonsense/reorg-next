# Reorg Next

A headless TypeScript library for projecting immutable, structured records into recursive views. One record can appear in multiple branches with different selected values, ordering and text. The engine only consumes data supplied by the caller.

## Run locally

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

The [semantics](docs/TEMPLATE-SEMANTICS.md) and [architecture](docs/ARCHITECTURE.md) define the projection contract. Tests use synthetic data. The Org adapter reads stored dates only. Recurrence generation, editing, synchronization, persistence, legacy execution and UI remain out of scope.
