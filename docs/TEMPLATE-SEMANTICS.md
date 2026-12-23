# Template semantics

Proposed version 1 contract for the [headless engine](ARCHITECTURE.md). Examples use synthetic data from [BEHAVIOR.md](BEHAVIOR.md). The approved decisions take precedence over legacy output. In particular, expansion never implicitly groups, null is distinct from absence, and duplicate selections survive.

## Execution order

**Fix the structural phases. Let authors order row operations.** A filter before expansion selects records. The same filter after expansion can select individual objects. Separate nodes let an author group first and then expand inside each bucket. Arbitrarily reordering every phase would make summary membership and sort scope ambiguous.

A template has an ordered source list and one root node. Every node consumes an ordered sequence of occurrences and runs as follows.

1. **Select input.** Seed the root from its sources. For a child, take the exact parent bucket and optionally append explicitly named sources.
2. **Apply steps in written order.** Each step is a filter, a set of computed fields or an expansion. It can pass, remove or multiply rows. No headings yet.
3. **Partition.** Choose at most one of group or drill. With neither, pass one unheaded bucket through. A group partitions by key. A drill builds a bounded prefix tree.
4. **Summarize each bucket** on its own rows, before children. Order peer groups using raw keys and summaries. Derive heading labels separately.
5. **Recurse or emit.** For each bucket, evaluate each child independently on that bucket, in declaration order. With no children, sort the rows by effective leaf rules, format each once and emit leaves. A drill invokes this continuation only on terminating rows at each prefix, after deeper groups.

An empty input alone emits no leaves. An ungrouped node can still compute empty totals and run children, including a child with explicit sources. A partition with no keys creates no buckets for children. Prune headings with no emitted descendants. Keep computed summaries on their logical scope even if hidden. A parent summary counts input to its children once, regardless of sibling overlap or later filtering. To count the selected rows instead, move the computation after those filters or expansions.

## Input, scope and values

- **Sources.** The host maps each logical name to one snapshot. Visit names in declared order, then records in adapter order. Missing source or duplicate resolution within one source list is an error. Use a child filter on source metadata to narrow the inherited input. Child `append` adds fresh seed rows after inherited rows once per invocation, including once per parent bucket. It does not reapply ancestor filters or steps. Keep the enclosing group path, start new seeds without inherited row bindings or computed values and give them a distinct introduction route. Reintroducing the same record intentionally produces another occurrence.
- **Names.** `r` is the immutable original field object. `meta` exposes `adapter`, `source` (logical name) and `id` (local ID). `b` holds selected values by alias, `c` computed fields and `g[nodeId]` the in-scope group's key and named summaries (also for unheaded scopes). `param` holds explicitly supplied constants. An unqualified field is invalid. Expressions can read ordered binding entries through `history` and the template route through `route`, including hidden nodes. Alias names must be unique along one route. Siblings may reuse names.
- **Values.** Use JSON strings, booleans, finite numbers, null, ordered arrays and string-keyed objects, plus an internal Missing result. Require safe integers for integral quantities and counts. Use integer minutes for durations. Dates in the examples are normalized ISO strings and times use a common zone. There is no implicit date parsing, clock, locale or type coercion.
- **Access.** An absent field, unavailable binding on an appended seed or out-of-bounds index returns Missing. Access through Missing or null returns Missing. Access through a wrong concrete type is an error. Distinguish an undeclared name (validation error) from a declared optional value. Read only own fields. Preserve null in output and encode Missing distinctly when needed.
- **Expressions.** Scalar literals, field paths, named calls and lazy `if` suffice. Evaluate arguments left to right. `if` evaluates only the chosen arm. True takes the first arm, false, Missing and null take the second. Other conditions are errors. Filters use the same rule and retain only true. Ordinary calls propagate Missing first, then null, unless explicitly defined to inspect them. `missing`, `isNull` and typed equality inspect them directly. Unlike scalar types compare unequal. Missing equals only Missing and null equals only null. Group and sort keys must be scalar. Use explicit functions for collection comparisons.
- **Compute.** One compute step declares a set of named expressions. Resolve dependencies within that set topologically, including forward references. Reject cycles even through conditional arms. References to later steps are invalid. Break dependency ties by field name in Unicode scalar order. Evaluate once per incoming occurrence at that step. The results remain fixed for descendants. Compute before fan-out to share work, afterward to see the selected value. No source field is overwritten.

## Expansion, grouping and drilling

**Expand one collection into one alias.** For each incoming occurrence, evaluate the collection once. In original array order create one child occurrence per element, appending the alias, value, producer ID, index, object identity and available provenance. Bind objects whole, including nested arrays. Equal values and null elements occupy distinct positions. A missing, null or empty collection yields zero rows. A scalar or lone object is a type error. To preserve a record without selections, add an independent sibling or explicitly supply a singleton fallback.

An expansion accepts exactly one collection expression. Sequential expansions are explicit nesting, even in a flat view. A subsequent expression may read the previous binding or another original field. No implicit product, zip, deduplication or positional pairing. Defer separate combination syntax. A pure function may explicitly construct a collection of pairs, subject to the [origin rules](ARCHITECTURE.md#identity-and-immutable-data).

**Group** evaluates one scalar key per row. Drop Missing. Keep null in a separate bucket, false, zero and the empty string as ordinary distinct keys. Use an explicit filter or conditional to change that policy. Within a bucket retain incoming order and each member's own bindings. Different keys may have the same label. A constant key makes a section. Set `show: false` to hide its heading while retaining partition, ordering, summaries and scope. Omitting the group entirely produces a flat stream, so rows can sort across all keys.

**Drill** evaluates one finite path array per row once. Consume at most one segment per depth. Group by the current segment or a key expression on it. Store each consumed segment and position in order under one path alias whose value is the consumed prefix array. Evaluate the key with the prior prefix and candidate segment in scope. Append the original segment only on successful descent. Exhaustion, a null segment or a missing/null key terminates the row at the current prefix. Warn on any unreachable suffix. Empty, missing or null paths terminate at the root. A non-array path is an error. Never call a key function after exhaustion.

At a prefix, summarize all rows reaching that prefix, including longer paths, with bindings as consumed so far. Sort its immediate subgroups using the drill rule, visit them first, then continue with the rows ending here. The implicit drill root has no heading and starts with an empty prefix. `g[nodeId]` refers to the current prefix, with its key, full key path and summaries. Child groups can further partition the terminals. A row ending at A is never passed to a child of A/B.

## Sorting, inheritance and presentation

| Rule | Default | Override |
|---|---|---|
| Child input and steps | Inherit parent members, bindings, computed fields and enclosing groups | Local steps affect only that subtree |
| Leaf sorting | Stable input order. Parent criteria precede appended child criteria | `resetSort: true` clears inherited criteria before adding local ones |
| Group sorting | First appearance of a key. Local criteria compare group key or summary only | Explicit directions and named ranking expressions. Drill applies its local rule at each depth |
| Leaf format | Local record ID as text | Nearest supplied expression replaces the whole inherited format |
| Heading | Show key as text, null as `(null)` | Local label expression and visibility. Neither inherits |
| Aggregates | None implicit | Declare at the node whose membership matters. Descendants may reference its summaries |

Resolve inherited expressions in their declaration scope, then evaluate leaf rules on the final row. Evaluate sort expressions on raw values once per row or group. Compare criteria lexicographically, numbers numerically, booleans false before true, strings by Unicode scalar order without locale folding. Require one concrete type per criterion. Null then Missing follow all concrete values even when descending. Equal keys preserve input order. Sorting leaves never crosses a bucket or sibling boundary. Group headings have no arbitrary representative record. Their labels and order can use only group context, parameters and pure functions.

Formatting produces plain text. Missing and null render as empty leaf text. Use explicit conversion for other non-string values. Labels never determine identity or order. A blank label does not hide a heading. Keep structured values and origin references alongside the text. Rendering styles, keyboard bindings and editing actions live outside the template evaluator.

## Aggregates with explicit units

Declare each measure with an operation, basis and, for sums, a value expression. The editor should default to occurrence and always serialize the chosen basis. Deduplicate **inside that bucket**, before reduction.

| Basis | Unit counted | Valid sum input |
|---|---|---|
| Occurrence | Every incoming row at this scope | Any numeric row expression |
| Record | One qualified original record key | Record fields or computations independent of selection |
| Object(alias) | One selected object key for that binding, even when repeated along another axis in that bucket | Expression invariant for that object in this bucket |

A measure can read incoming rows, the current key and ancestor summaries. Reject references to summaries on its own node or below. Group labels and ordering can read the completed measures.

`count` counts units, including a selected null element with a position. Unbound aliases contribute no object. `sum` ignores null and Missing values, returns zero on empty input and errors on non-numeric values. Conflicting values for one distinct unit are an error, including one absent and one present. Never arbitrarily take the first. Deduplicate by identity, never by displayed value. A total over overlapping children must be recomputed from the common rows at the intended scope. Adding their distinct totals double counts shared members.

## Projection examples

The following compact descriptions illustrate the operations. The portable form appears below. Arrows between operations mean written order. All month/day examples use January 2025 in UTC.

### People, tags and dates

Use P from [A](BEHAVIOR.md#a-expansion-and-binding) with people [Bo,Ada], tags [z,a,m] and five points.

- Expand `r.people` as person → expand `r.tags` as tag → summarize without headings → child group by person → grandchild group by tag. Sort each group's keys ascending and format `person/tag`. Expect Ada → [Ada/a, Ada/m, Ada/z] then Bo → [Bo/a, Bo/m, Bo/z], each leaf under its own tag. Root totals are six occurrences, one record, 30 points by occurrence and five by record. Ada/m retains positions 1 and 2. With tags [a,a], a tag-only expansion gives two distinct leaves under a single key.
- Add dates [05,04]. Expand person → tag → date without grouping. Sort by date, person, tag ascending. Expect 12 leaves, six per day. First is 04/Ada/a with indices [1,1,1], last 05/Bo/z with [0,0,0]. For a six-leaf person/tag section and a two-leaf date section instead, put the two pipelines in independent siblings. A single expansion with two collection operands fails validation before reading any record.

### Siblings, drilling and JSON

- [B](BEHAVIOR.md#b-independent-branches-scope-and-ordering). Root sets rank ascending and title text. First child groups by state, orders via a named rank Wait before New and adds ascending title. Second filters hot, groups by constant Hot, adds descending title and overrides text with uppercase. Expect `Wait [zz] / New [bb,cc,aa] / Hot [ZZ,DD,AA]`. Missing state omits 5 only in the first branch. Without explicit rank for groups, New now comes first. In the local-source variant, filter Wait then group Only. Its child appends record 6 before grouping by state, yielding Wait [2], New [6].
- [C](BEHAVIOR.md#c-drill-and-extension-points). Drill `r.path` as path, then group terminals by kind. Expect `A/B/C/red [p], A/B/blue [q], A/red [r], blue [s]` in that order. Replace the key with a named function of `b.path` and kind returning uppercase kind for length ≥ 2 and Missing otherwise. Only `A/B/C/RED [p]` and `A/B/BLUE [q]` remain. A null return would create a null bucket instead.
- [F](BEHAVIOR.md#f-non-org-input). Expand labels, group by label ascending, sort titles ascending and format selected label plus title. Expect `x [x/Map], y [y/Atlas,y/Map]`. No adapter-specific operation is required.

### Structured timestamps, flat and grouped

Use event-1 from [D](BEHAVIOR.md#d-time-and-provenance). Supply a synthetic `events` array of structured objects. Each contains a kind, an object ID and a nested array of slot objects with ISO day and optional time. Supply slots explicitly for the milestone. The following abbreviates the actual values, in input order.

| Event ID | Kind | Slots |
|---|---|---|
| S, D, C | scheduled, deadline, closed respectively | S [01], D [02], C [03 18:00] |
| M, E, V | active | M [04 09:00], E [04 17:00], V [05] |
| H | history | H [06] |
| R | active range, endpoints 07 and 09 | [07,08,09] |
| K, L | clock | K [13 10:00], L [11 08:00] with durations 30 and 60 minutes on the clock objects |

**Flat list.** Expand events as event → filter scheduled, deadline, active or active range → expand `b.event.slots` as slot. Sort by day and time ascending. Format day, optional time and title. No group. Expect eight peer leaves in order `01, 02, 04 09:00, 04 17:00, 05, 07, 08, 09`, each with Inspect. Removing the kind filter gives 12 leaves. An interval is one clock, regardless of elapsed time.

**Bindings.** The evening leaf points to `events[4].slots[0]` and event E's source token. Changing that token moves only its slot. Even if both times equal 09:00, M precedes E by input order and their targets differ. Day 08 retains event R at index 7 and slot index 1. It is derived, with both endpoint origins. Offer editing the range, never an invented 08 token. Calendar-day enumeration includes both dates. A same-day range supplies one slot. No agenda recurrence or completion is implicit.

**Calendar tree.** Reuse those steps, compute year, month and day from the selected slot's ISO date, then nest three ascending groups. Order by numeric month even if its label is January. Expect one 2025 group, one January group, seven day groups and eight leaves. Day 04 has M then E. A day summary counts two occurrences and one record. Shortening R to end on 08 removes only day 09 and its leaf.

### Timekeeping without double counting

Give event-1 tags [work,review]. Expand events → retain clocks K and L → expand tags → summarize at the ungrouped root. Group by tag in a child. Each tag has 90 minutes. Before grouping there are four occurrences, one record and two distinct event objects. `sum` of event minutes by occurrence gives 180, by Object(event) gives 90. If both clocks last 30 minutes, the distinct-object answer is 60. Counting the record once cannot tell how many clocks it contains. For a record-basis sum use a separately computed record total of 90.

### Mixed sources, computed dependencies and conditionals

Resolve sources notes and jobs to different adapters. Each supplies local ID 7. Notes has `title = "Inspect"` and `minutes = 30`. Jobs has `title = {short: "Pack"}` and `minutes = null`. The third row, jobs 8, has `title = {short: "Ship"}` and lacks minutes. All are independently addressable.

Compute `label = if(meta.source == "notes", r.title, r.title.short)`. Only the selected arm runs. Grouping by source gives notes [Inspect], jobs [Pack, Ship]. Use a compute step declaring `charge = hours × 40` **before** `hours = r.minutes / 60`. Dependency order yields 0.5 hours and 20 for notes, null for jobs 7 and Missing for jobs 8. A filter for missing minutes selects only 8. Use a conditional guard to avoid dividing by zero. Making hours depend on charge instead rejects the cycle with both field names.

## Portable template and visual editing

Use JSON objects for nodes and steps, ordered arrays for children and sort criteria. Scalar expressions are literals. Tagged arrays represent `["get", namespace, ...path]`, `["call", versionedName, ...args]`, `["if", test, yes, no]` and `["lit", value]` for structured literals. Path components are field strings or zero-based numeric indices. The catalog provides documented signatures, including the selection and arithmetic functions used above. The following is a complete flat view of F.

```json
{
  "version": 1,
  "id": "catalog",
  "from": ["items"],
  "root": {
    "id": "all",
    "steps": [
      {"id": "pick", "expand": ["get", "r", "labels"], "as": "label"}
    ],
    "sort": [
      [["get", "b", "label"], "asc"],
      [["get", "r", "title"], "asc"]
    ],
    "format": ["call", "concat@1", ["get", "b", "label"], "/", ["get", "r", "title"]]
  }
}
```

Require unique nonempty string IDs for all nodes and steps within a template. Each step has an ID and exactly one of `where` (expression), `compute` (name → expression map) or `expand` (expression with `as`). A child may specify `append` as a source list. Any node may specify `steps`, `group` or `drill`, `aggregate`, `sort`, `resetSort`, `format` and `children`. Group uses `by`, drill uses `path` and `as` with optional `by` on the current segment (`segment` namespace). Both allow `show`, `label` and local `sort`. Summaries map names to `["count", basis]` or `["sum", basis, expression]`. Basis is `"occurrence"`, `"record"` or `["object", alias]`. Read a summary via `["get","g","all","summary","minutes"]` and a key via `["get","g","all","key"]`.

**Round trip.** Parse the example → show one expansion and two sort criteria → change title direction to `desc` → serialize → reopen. Flat output changes from `x/Map, y/Atlas, y/Map` to `x/Map, y/Map, y/Atlas`. Only the second direction changes in the tree. IDs, references, omitted defaults and ordered arrays survive. Preserve unfamiliar fields and calls in the draft and block execution if their meaning is unknown. Never silently drop them. Text whitespace and object member order are not preserved. JSON has no comments, so use an optional `note` string for author annotations. Host function bodies and live handles are outside this round trip.

For comparison, this root fragment expresses the clock example. The child repeats the object measure in its own scope. The parent total remains independent of how many tag headings are visible.

```json
{
  "id": "time",
  "steps": [
    {"id":"events", "expand":["get","r","events"], "as":"event"},
    {"id":"clocks", "where":["call","equal@1",["get","b","event","kind"],"clock"]},
    {"id":"tags", "expand":["get","r","tags"], "as":"tag"}
  ],
  "aggregate": {
    "displayed":["sum","occurrence",["get","b","event","minutes"]],
    "elapsed":["sum",["object","event"],["get","b","event","minutes"]]
  },
  "children": [{
    "id":"perTag",
    "group":{"by":["get","b","tag"]},
    "aggregate":{"elapsed":["sum",["object","event"],["get","b","event","minutes"]]}
  }]
}
```

## Failure policy and stopping point

Validate the entire document first. Reject duplicate object keys or IDs, unresolved names, invalid shapes, type errors known in advance and cycles. Dynamic failures such as a scalar expansion, incompatible sort keys, division by zero, function failure or conflicting distinct measures fail that projection. Return a stable reason code, node and step or expression path, plus record key and binding positions when available. Keep warnings separate. Never silently discard a bad row or publish partial totals.

Default test limits are 64 combined node/drill levels and 100,000 generated rows per evaluation, counting seeds and each expansion output across siblings. Hosts may supply different limits. Check before exceeding them. A budget of five generated rows fails on the third tag emission for P after one seed and two person emissions. Cancellation discards the result. A host may keep the previous successful preview marked stale.

The [milestone acceptance criteria](ARCHITECTURE.md#first-executable-milestone) define the stopping point. These examples specify projections of supplied data. They require no live adapters or visual editor.
