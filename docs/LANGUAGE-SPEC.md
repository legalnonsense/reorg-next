# Reorg language, edition 1

The [JavaScript-style view and record-field extension](FIELDS.md) adds an alternative front end and a read-only field declaration. This document describes the original Lisp syntax.

**Approved design.** The [examples](../examples/proposed/) cover multiple implementation stages. The headless reader accepts all of them. Stage 3D.3 supports [presentation and command transactions](LANGUAGE-PRESENTATION.md) alongside [programmable expressions and libraries](LANGUAGE-RUNTIME.md). [Stage 3D.4](NATIVE-WORKSPACE.md) integrates the language into Firefox. [Design](LANGUAGE-DESIGN.md) covers implementation and decisions. [Capabilities](LANGUAGE-CAPABILITIES.md) records evidence and differences.

Preserve the [projection contract](TEMPLATE-SEMANTICS.md) for existing documents. This specification adds a notation, a pure expression language, controlled construction of branches, presentation values and a separate state transition mechanism. It does not change the meaning of any JSON v1 token.

The primary worked translation is [Agenda cases](../examples/proposed/agenda-cases.reorg). Its [source inventory, choices and test oracle](LANGUAGE-CAPABILITIES.md) define the equivalence target.

## Reading a view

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

For [queue](../examples/proposed/data.json), the first child produces Wait → zz, New → bb, cc, aa. The second produces Hot → ZZ, DD, AA. The root passes rows through without a heading. Both children inherit rank first. The same record can have two different labels. `.title` always reads the unmodified input.

### Surface grammar

Whitespace separates atoms. Brackets, parentheses, braces and double quotes delimit tokens. A semicolon starts a comment through the line ending outside a string. Read UTF-8, optional leading BOM, preserve original bytes and line endings. Strings and numbers use JSON syntax, including escaping and exponent notation. Reject nonfinite numbers, unsafe integral results and unmatched Unicode surrogates. No reader evaluation, dotted cons cells, quoting, splicing, implicit globals or code hidden in strings.

```text
file        = (view name declaration* from body)
            | (library name (export name+) library-declaration*)
declaration = (use name as name) | (param name type [expr])
            | (state name type expr) | (def name expr)
            | (prefer side) | (observe capture)
            | (defn name [names] [doc-string] expr)
            | (defbranch name [names] child) | style | command
from        = (from expr)
body        = clause* child*
child       = (branch body) | (section name expr body)
            | (mount qualified-name expr*) | (when-branch expr child)
            | (each-branch [name expr] expr child)
clause      = (append expr) | (scope name)
            | (where expr) | (expand name expr) | (compute [pairs])
            | (group name expr) | (drill name name expr [expr])
            | (measure name reduction) | (order criterion+)
            | (heading expr) | (hide) | (keep-empty)
            | (sort criterion+) | (reset-sort) | (format expr)
            | (bind string name) | (bind-heading string name)
criterion   = expr | (asc expr) | (desc expr) | (using qualified-name expr)
reduction   = (count basis) | (sum basis expr)
basis       = rows | records | (objects name)
expr        = scalar | missing | reference | [expr*] | {string expr ...}
            | (if expr expr expr) | (and expr+) | (or expr+)
            | (coalesce expr+) | (let [pairs] expr) | (fn [names] expr)
            | (callee expr*)
command     = (command name string [(when expr)] (set name expr)+)
style       = (style name attribute value ...)
qualified-name = name | alias/member
type        = Bool | Int | Number | String | Date | Time | Strings | Sources
            | (Nullable type)
scalar      = string | number | true | false | null
reference   = .field path* | qualified-name path* | operator
path        = .field | .index
callee      = qualified-name | operator | (fn [names] expr)
```

In the grammar, `[names]`, `[pairs]`, `[name expr]` and vector expressions use literal square brackets. `[expr]` in param and drill and `[doc-string]` in defn denote optional single operands without brackets. `names` means zero or more distinct names. `pairs` means one or more alternating names and values. `...` repeats the previous pair. A trailing … in a catalog signature means one or more arguments of the indicated kind. Every form has fixed or checked arity. The command guard in square brackets is also optional. The doc string occurs only if there is also a body. A library may contain use, def, defn, defbranch and style, with no view, state, command, parameter or ambient row.

Names match `[A-Za-z_][A-Za-z0-9_-]*[?!]?`, case sensitive. Operators `+ - * / = != < <= > >=` are also callable. Use `alias/member` for one imported export. A library declaration can export only its own defined names. `true false null missing` are literals. Vectors evaluate left to right. Maps have unique literal string keys, paired with evaluated values. Missing inside a constructed vector or map is an error, use an explicit fallback. The absent result of a compute field remains absent. Forms are recognized by position. For example `(sort .rank)` is a clause and `(sort-by f xs)` is a call. No arbitrary form can become a clause at runtime.

### Names, references and types

| Spelling | Meaning |
|---|---|
| `.title`, `.properties.CATEGORY`, `record` | Fields of the original input, or the whole field object. `record.title` is the long form. |
| `meta.id`, `meta.source`, `meta.adapter` | Local ID, logical alias and adapter name. An ID alone is never a global key. |
| `event.kind`, `slot.day`, `prefix.0` | Named selections, computed fields or lexical values, then field or zero-based unsigned decimal index access. |
| `(at .properties "X-CODE")`, `(at xs i)` | Access with a computed string key or nonnegative integer index. Also handles dots, spaces and numeric-looking object keys. |
| `history.0.value`, `route.1` | Immutable ordered selection history and logical node handles in route order, including hidden scopes. A named node contributes its declared name on ordinary routes. Generated instances carry qualified keys internally. Use names over positional history when possible. |
| `key`, `group-name.path`, `total.n` | Current raw bucket key, full bucket key path via the named group, and current completed summaries. `category.key` and `category.total.n` refer to that enclosing bucket. |
| `segment` | Candidate segment in the optional drill key expression alone. The drill binding contains the previously consumed prefix there. |

Fields after a dot use the name spelling. An index consists of decimal digits with no leading zero except 0. Use `at` for other spellings. `key` and `total` refer to the nearest logical bucket in scope, including a transparent bucket. The key of a transparent bucket is Missing, its path is empty. An ordinary group's path is its one-element key vector. A drill path contains every key from that drill's root. Refer to other ancestors by name. Use `(scope name)` to name an ungrouped node for access to its totals. Every group, drill and section already names its node.

The view name belongs to the document, outside lexical lookup. Names for nodes and row declarations cannot collide along a route. Reject duplicate declarations in a frame, unresolved names, shadowing of built-in contexts and ambiguous capture. Siblings can reuse local names. Local function arguments and let bindings introduce fresh lexical frames. Resolve the head of a call to a local function value, qualified or declared function, then the fixed catalog. A group named `date` does not remove the callable `date`. Disallow redefining special forms.

Distinguish Bool, Number, Int, String, Date, Time, vectors, objects, Null, Missing, functions, styles, presentation and branch definitions. A Date or Time denotes a checked ISO civil string with a static refinement. It compares and serializes as that string. `Strings` and `Sources` are vector types, the latter checked against the host's authorized aliases. Parameter and state types are Bool, Number, Int, String, Date, Time, Strings or Sources. Parameters without defaults may be Missing. Supplied null requires a declared nullable type, written `(Nullable T)`. State must be present. Infer expression types from literals, signatures, schemas and guards. Treat unobserved snapshot fields as optional unknown, checking uncertain operations when reached. Missing and Null are distinct in the plan, diagnostics and preview.

Lookup reads own data only. An absent field, unbound inherited value on an appended row, out-of-range index or traversal through null or Missing returns Missing. Traversal through a concrete wrong type is an error. First-class functions and presentation values cannot enter snapshot data, source lists, keys, state, histories, ordinary computed JSON or persisted results as executable objects.

## Inputs, definitions and construction

1. Resolve `use` declarations from a workspace allowlist. Imports refer to logical library names, never paths. Resolve only explicit exports, once per dependency revision. Reject cycles, alias collisions and unknown imports even on dormant branches. No top-level effects. A use in a library does not re-export its dependencies.
2. Validate all forms, including inactive branches and both conditional arms. Resolve declarations lexically. Bind supplied parameters by name. Apply defaults in declaration order, only for absent inputs. Defaults see earlier parameters, immutable host inputs and pure library functions. Unknown inputs or wrong types fail before source selection. `(today)` reads an explicit pinned host civil date and fails if unavailable. The host captures that date once with a named zone, presents it to the author and changes it only on explicit refresh. No implicit midnight update.
3. Initialize or restore state in declaration order from parameters and earlier state. Evaluate view `def` constants once per evaluation from these inputs and preceding constants. A function closes over lexical definitions. It never acquires a caller's row or group dynamically. Top-level functions can call other declared functions including themselves under the execution budget. Reject cyclic value initialization, including through calls. Library constants are independent of the importing view.
4. `(sources)` returns authorized aliases in host declaration order. `(sources "org")` filters by adapter namespace. `from` and child-only `append` each evaluate one expression yielding an ordered vector of aliases. Parameterized lists, conditionals, filtering and concatenation of lists are legal. No row-dependent discovery. Reject unavailable aliases and duplicate resolutions within a list. Across lists, two aliases for the same adapter and source key require equal revisions, record order, contents and origins. `[]` is an explicit empty selection. Selection never launches a reader. A host may supply a smaller ordered list such as its approved agenda aliases as an explicit parameter.
   - `(source-info alias)` returns an immutable descriptor `{adapter, name, properties}` from the same authorized generation, or fails for an unapproved alias. The display name and metadata keys are explicitly exposed by the host. For the cases profile name is a basename and properties include the file-wide STATUS and CATEGORY strings if present. No absolute path, buffer access or arbitrary metadata reads. All rows of that alias see the same descriptor. An empty file can still have a descriptor. Include descriptors in cache validity.
   - `(prefer side)` requests side placement when the user opens this view. `(observe capture)` requests notification after a host-authorized capture affecting a selected source. Both are declarative hints. An accepting host can publish a fresh snapshot after the external capture and rerun the current view. The view cannot initiate capture, authorize files or run hooks. A host without either facility reports it once, continues with ordinary placement or explicit reload and never performs an action during preview. No source editing is proposed here.
5. Instantiate child declarations from immutable configuration before projecting any row. `defbranch` defines one typed child subtree. `mount` supplies positional parameter values. Use lexical definitions at the definition and row input at the insertion point, with explicit parameters for outside lexical values. Imported branches must declare every external dependency except standard row contexts. Each invocation gets fresh local names and a distinct structural identity. Mount arity is exact. Prevent capture of like-named parent locals. Reject recursive mount graphs. `when-branch` emits its child only when its test passes. `each-branch` evaluates its vector once, binds each item, evaluates a unique non-null scalar instance key and instantiates its child in input order. Duplicate keys fail. Identify instances by the generator site and typed key within the enclosing instance, independently of position. Nested constructors obey the same depth and work limits. A written child list producing zero children emits **zero leaves**. Omitting child declarations makes a terminal. This avoids accidentally exposing every input when a generator is empty.
6. Capture the expanded shape and dependency revisions in the plan. Changing structural parameters rebuilds it. Data-dependent hierarchy belongs in group or drill. There is no function returning source text for evaluation, arbitrary AST mutation, or per-record compiler.

## Projection

Within a body, clauses precede children. Only the relative order of **steps** determines row processing. The editor shows the phase of each clause. Repeat steps, distinct measures and key bindings freely. Other clauses occur at most once. A section supplies its own partition and heading. It cannot also declare `scope`, `group`, `drill`, `heading` or `order`. Otherwise choose at most one of scope, group and drill. Heading and order clauses require group or drill. `append` is child-only. Apply it before steps, once per invocation, after the inherited rows. Added records have the enclosing group context, empty history and no inherited row fields except their own input. Ancestor steps are not replayed.

1. **Steps.** `where` retains only true. `expand` evaluates one vector for each incoming row and emits one occurrence per element in order. An absent, null or empty collection yields none. A scalar is an error. Null *elements* participate. Bind the whole selected value. Sequential expansions nest, including dependent arrays. Independent siblings start from identical parent membership. No implicit zip, product of operands, flattening, grouping or deduplication. `compute` declares named fields evaluated once per incoming occurrence, in dependency order with forward references within that vector. Break independent ties by Unicode scalar name. Reject cycles, later step references and duplicate names. A `let` is expression-local and sequential, with each value visible in the rest of the form.
2. **Partition.** With no partition there is a single transparent bucket even for zero records. `group` partitions by a scalar per row. Drop Missing. Null, false, zero and empty string are real distinct keys. Use `(if predicate value missing)` for conditional membership. First appearance sets peer order unless ordered explicitly. A `section` is a named child with a single bucket keyed by its stable section name and a separately evaluated heading. Step filters decide membership. A section can run child appends on empty input. Normally prune headings without visible descendants. `keep-empty` on a section preserves the heading even with no leaves, so an empty day's navigation remains usable. On a group, `keep-empty` retains an already formed bucket whose children all filter out. It never manufactures an absent group key. Allow it only on visible sections and groups. Retained headings count as visible descendants for ancestor pruning. A childless retained heading is selectable with no disclosure affordance. `hide` retains group semantics, promotes descendants and removes only the visual level. Disallow hide with keep-empty, with an interactive heading, or on a transparent scope.
3. **Drill.** `(drill trail prefix .path key-expression)` captures each row's finite path once. Missing, null and empty paths end at the root. Reject other non-vectors. The optional key defaults to the candidate. Begin with an empty prefix and a transparent root. Compute the current prefix summaries before examining children. Test exhaustion and null *before* calling the key function. Evaluate the function with `segment`, the previous prefix, that prefix's group context and row. A missing or null key stops without consuming. Warn if more segments follow the stop. On success append the original segment, record its source selection, group on the computed scalar and descend. At each prefix visit deeper groups first, then run children or emit only if there are rows ending here, on those rows alone. Preserve the full original field. A row ends once per drill invocation. Level limits apply even when hidden.
4. **Measures.** Run named reductions over all incoming members of each logical bucket, before child steps. A drill includes all rows reaching the prefix. `rows` means every occurrence, `records` means distinct qualified records, `(objects event)` means distinct object keys for the most recent selection of that alias. An unbound alias contributes nothing. Deduplicate per bucket. Count a selected null element. Sum numeric values, ignoring null and Missing, with zero for no contributions. Distinct units with unequal amounts, including missing versus present, fail. Record sums must be selection independent. Propagate that dependency through callees, closures, control flow and computed fields. Reject unprovable record sums. The current key and ancestor measures are visible during reduction. No current or descendant summaries. Recompute a common total at the parent instead of adding overlapping child totals.
5. **Order and headings.** `order` sorts peer groups, locally. `sort` applies only to terminal rows. Inherited sort criteria come first unless `reset-sort` clears them. A bare criterion is ascending. Compute keys once per item. Use stable lexicographic comparison, strict like scalar types within each criterion, Unicode scalar string order, false before true, then null then Missing after concrete keys in both directions. Group ordering and headings see parameters, state, immutable definitions and completed group contexts only. Never pick a member as a representative. The default heading is the raw key as text, with `(null)` for null. A blank label is visible unless explicitly hidden.
6. **Continuation.** Invoke each child on the same ordered members in declaration order. With no child declarations emit one leaf per terminal occurrence after sorting. The nearest `format` replaces the inherited format. Resolve inherited expressions at declaration, evaluate against the final row. Absent format displays the local ID. Plain null or Missing formats are blank. Any other scalar requires explicit text conversion. A presentation value is also allowed. Neither sorting nor formatting can remove rows.

### Selection and identity

Original data is immutable. A record key is `(adapter, source key, local ID)`. Retain source alias, revision and introduction site separately. A selected object is identified by qualified record plus adapter object ID, or original field and index path. A derived slot can have its own object ID **and** origins on two source tokens. No identity comes from a string printed on screen.

For each selection retain node and step, alias, selected value, index in the evaluated collection, original position/path where available, object key, repetition ordinal, origin and drill depth if applicable. The ordinal is the zero-based repetition count of the same key in that expansion of that row. Each drill advance consumes a single candidate with ordinal zero. Preserve the entire ordered chain. A leaf identity includes template and concrete route, source introduction, record, ordered selection tokens and typed group paths. A heading identity uses the template, concrete route and paths. Include every repeated drill level. Equal values, duplicate references, identical siblings and generated branches remain independently selectable.

Represent a sequence as immutable values with optional per-element provenance. Direct reads, lexical references, function returns of an existing value, conditional arms and cached compute results preserve it. `filter`, `sort-by`, `first`, `find`, `at`, `take`, `reverse` and concatenating sequences move the original selections, including scalar elements. `flat-map` concatenates the vectors returned by its function with their own provenance. Newly constructed vectors, constructed objects and `map` define new positions, even for equal results. Store contributing origins separately from identity. To select original objects use selectors rather than rebuilding each object. Passing through a pure identity function must preserve the original collection.

Give new elements evaluation-local keys from the producing expression's persistent site, invocation context (including row history, group path, call and iteration path), and output path. Allocate once when the value is created. Expanding it after a later fan-out never rebases those keys. Repeating the same reference within one joined sequence increments its ordinal, including for derived data. A new value has no presumed inverse edit. Legacy trusted JSON functions retain v1's existing copy contract.

For example, a selection from `(filter paid? .clocks)` may move from source index 3 to expansion index 0 while retaining its clock identity. In `(map (fn [c] c) .clocks)` each result occupies a newly constructed slot. Reuse a stored map result to share those objects. In either case a later read of an untouched nested collection keeps that collection's identity. A drill prefix is a selection of the consumed input positions. Capturing `history`, `route` or a group key path as a value assigns positions at capture time. Preserve those positions across subsequent expansions.

## Expressions and the initial catalog

Evaluate arguments left to right, once. `if` evaluates one arm. Only true passes a test. False, null and Missing fail it. Other types are errors, including empty strings, zero and empty vectors. `and` and `or` short-circuit and return booleans. `coalesce` evaluates until a value is neither null nor Missing, returning Missing if none qualifies. `not` negates a test. A user function receives its actual arguments including null and Missing, so it can implement its own defaults. Ordinary strict built-ins propagate Missing first, then null, after argument evaluation. Predicates inspecting absence, equality, `at`, the lazy forms and presentation composition have their explicit rules instead.

Function declarations have exact arity. `(fn [x] expression)` creates an immutable lexical closure. A callable is a function name, function-valued local or lambda. Refer to an exported function as a value without quoting it. Function names and local values share lexical resolution except for the separate contextual names described above. No optional magic row argument, assignment, mutable captured variable or access to a stack frame by name. Recursion uses bounded interpreter frames. A declaration's string preceding its body is documentation. Propagate type constraints to call sites, retaining dynamic checks on unknown input shapes. Polymorphic collection operations constrain callback input and output at each call. A function that needs input fields takes a record argument or closes over the explicitly available fields in a local lambda.

| Calls | Contract |
|---|---|
| `missing? x`, `null? x`, `= a b`, `!= a b` | First two distinguish absence and explicit null. Typed scalar equality includes these values, each equal only to itself. Refuse structural equality for object identity. |
| `< <= > >= compare` | Two like concrete scalars with the same order as sort. `compare` returns −1, 0 or 1. |
| `+ - * / mod`, `abs` | Binary arithmetic except unary abs and optional unary negation. Finite IEEE binary64 with safe integral results, no coercion. Division by zero is an error. Mod requires integers and a positive divisor, result in [0, divisor). |
| `text x`, `concat s…`, `upper s`, `lower s`, `trim s` | Explicit scalar text, strict string concatenation, Unicode case mapping without implicit locale, trim Unicode whitespace. Booleans print lowercase. Use the shortest round-tripping decimal for numbers, normalizing negative zero. |
| `slice s start end`, `split s sep`, `join sep strings`, `replace s old new`, `starts? s prefix`, `contains? s part` | Zero-based half-open Unicode scalar slice with integer bounds clamped to [0,length], empty if reversed. Split retains empty parts, including at the ends. Literal separators and replacements, no pattern evaluation. Reject empty separator or search string for split/replace. Replace all non-overlapping occurrences left to right. |
| `sans-extension s` | Pure string operation on a display name. Remove the last dot and following nonempty suffix when the dot is after the first character. Preserve other dots, whitespace, commas, a leading dot and a final dot. No file lookup. |
| `length x`, `first xs`, `take n xs`, `reverse xs`, `join-lists xs…` | Count vector elements or string scalars. Empty first yields Missing. Take at most n, n nonnegative. Concatenate vectors in argument order. |
| `map f xs`, `filter p xs`, `flat-map f xs`, `find p xs`, `any? p xs`, `all? p xs` | Visit vector elements in order. Unary callback. Map requires one present value per input. Filter retains passing values, flat-map requires vector results, find returns the first match or Missing. Last three stop once decided. Empty any is false and empty all is true. Use `(coalesce xs [])` if absent should mean empty. |
| `fold f initial xs`, `sort-by f xs` | Left fold with arguments accumulator then element. Stable ascending sort with one scalar key calculation per element. |
| `in? x xs`, `rank xs x` | Typed scalar membership, including nullish tests for x. Rank a concrete x by its first zero-based position or the vector length if absent. Unknowns tie. Use a second criterion for a fallback. |
| `include kind`, `duration minutes` | Aliases in the demo function profile. Include exactly active, range, scheduled and deadline. Format nonnegative integer minutes as `1h 05m`. These policies live in the profile, outside the projection algorithm. |
| `(using cmp expr)` | Pass two precomputed like-typed concrete scalar keys to cmp. Require a finite signed number, normalize the sign. Zero continues to the next criterion. No comparison of nulls or absent values by user code. |

Comparators must define a consistent total preorder. Prefer rank and key transforms when possible. Use a specified stable merge order for user comparators (split before floor(n/2), left half first, take left on equality). Check self comparisons and opposite signs for encountered pairs, including reversed comparisons, charging all calls. Reject contradictions detected and check adjacent output order. These checks cannot certify transitivity. A cyclic comparator is invalid even if a particular input never exposes the inconsistency. Diagnostics identify both keys, source sites and the comparator.

### Civil dates and selection

`(date "2025-01-04")` and `(time "09:30")` validate exact Gregorian YYYY-MM-DD in years 0001–9999 and 24-hour HH:MM respectively. No parsing of Org strings, host clock, timezone conversion, implicit midnight or locale-dependent sort. `year`, `month` and `day` return integers from a civil date. `weekday` gives Monday 1 through Sunday 7. `month-name` maps 1–12 to full English names. `date-label` uses English weekday, comma, space, unpadded day, space, English month, space and four-digit year. `add-days date n` and `add-months date n` accept signed integers, clamping the original day to the destination month's last day only for month addition. `days-between a b` gives b minus a. `minutes-of-day time` yields 0–1439. `time-plus time n` adds signed integral minutes, returning `{"offset" d "time" t}` with floor day carry d and normalized clock t. Reject invalid input and overflow. A date window uses explicit comparisons, e.g. `(and (>= d start) (< d (add-days start 7)))`.

`format-date d pattern` and `format-time t pattern` use a deliberately small English formatter. Date directives are `%Y` (four digits), `%m`, `%d` (two digits), `%e` (space-padded day), `%A` and `%B` (full weekday and month), `%a` and `%b` (first three letters). Time directives are `%H`, `%M` (two digits), `%-l` (1–12 without padding) and `%p` (AM/PM, noon PM). `%%` emits a percent. Other characters pass through unchanged. Unknown directives or a time directive applied to a date are errors. Missing times require a separate explicit display decision.

Civil functions accepting a Date or Time validate an unrefined string at the call boundary against the same exact grammar. There is **no current timestamp field**. For the [Org snapshot](ORG-ADAPTER.md#event-fields-and-derivation), distinguish the following.

- `.events` is the immutable physical event list. A planning role is independent of the heading's TODO name. `event.tokens` enumerates the written point or endpoints, with their activity, cookies, raw text and written times. A clock is one event even if it spans midnight. Use `event.minutes` for the approved duration, `event.clock.wallMinutes` for civil evidence.
- `event.slots` enumerates the adapter's stored calendar occurrences. Explicitly expand it to display each day, including generated intervening days with both endpoint origins. Do not expand tokens and slots as a product unless it is really required. A time range has one start slot. When time is absent it sorts after actual times, including 00:00. No new recurrence, warning or clock splitting is implied.
- `(first (filter (fn [e] (= e.kind "deadline")) .events))` selects by physical order. `(first (sort-by (fn [s] s.day) slots))` selects the earliest *day*, breaking ties by the prior sequence order. Neither expression introduces an occurrence. Only expand or drill records a binding. Filtering by a selected day must reference that chosen slot in sorting and formatting. An existence test on the record followed by unfiltered expansion has different membership.
- [Selected dates](../examples/proposed/selected-dates.reorg) demonstrates first versus every slot. “First active”, “all active”, “first planning” and “on this date” are separate functions or predicates. No fallback across them without an explicit choice.

## Presentation values

A formatter is an ordinary pure function returning a string or one of the following typed values. The tree remains a tree of record occurrences and groups. No presentation constructor adds, reorders or hides an occurrence.

| Form | Value and constraints |
|---|---|
| `(line inline…)` | One inline sequence of text, spans or actions. Null and Missing contribute no text. Numbers and booleans require `text`. Newlines in text divide logical lines. |
| `(span style inline…)` | Apply a style value. Nested spans inherit, with the inner setting winning per attribute. The style expression may be conditional. |
| `(action command "Label")` | Accessible action reference and nonempty text label, also allowed in headings. The command operand is a declared command name. No nested actions, executable payload, arbitrary links or host properties. |
| `(row cell…)` | A horizontal row of cells with one unit of gap between neighbors. |
| `(cell width align overflow inline…)` | Width is a positive integer or `(flex weight minimum)` with positive integer weight and nonnegative minimum. Alignment is left, right or center. Overflow is clip, ellipsis or wrap. |
| `(lines block…)` | Vertical composition of lines, rows or plain text. The entire block is one outline item with a single selection key. |
| `(pad-left s n [fill])`, `(pad-right s n [fill])`, `(truncate s n suffix)` | Pure string operations on grapheme clusters. Pad to a minimum with the optional single grapheme fill (default space), never shorten. On overflow truncate to n including the suffix, clipping the suffix if necessary. n is a nonnegative integer. No implied tab stops. Use cells for visual alignment. |

Treat a plain string as unstyled text. A style name denotes a typed constant. Built-ins include `normal`, `muted`, `emphasis` and `warning`. `(style alert :tone danger :weight bold)` declares a named style. Allowed attributes are tone and background from theme tokens, normal or bold weight, boolean italic, underline, strike and border. An optional `:scale` is a numeric multiplier of base text size from 0.75 to 2.0. Use measured line heights for scaled text. Allowed tone tokens are default, subdued, accent, warning, danger and success. Resolve light, dark and forced-colors palettes in the renderer. Preserve semantic emphasis and provide meaningful labels independent of color. The same value works in a plain-text consumer. Attribute names start with a colon. Require literal values, reject repeated or unknown attributes and use an unstyled base for unspecified attributes at the root. Raw HTML, CSS, URLs, event code and embedded objects have no special interpretation.

Retain ordered spans, command references and cell constraints in a serializable tree. Generate full logical text by dropping style wrappers, substituting action labels, separating cells by one space and blocks by LF. Use this full text for search, accessible names and copying, before viewport clipping, padding or wrapping. Explicit string padding is actual text. Styles and truncation by the renderer do not change selection, totals or sort keys.

One layout unit is the measured advance of the base monospace zero at the current zoom. Subtract indentation, disclosure gutter and gaps first. Allocate fixed widths and flexible minima, then share the remaining positive space proportionally to weights, assigning residual device pixels in declaration order. Horizontally scroll if minima exceed available width. Position text by measured glyph advances, never split grapheme clusters and reserve space for the ellipsis when needed. Use explicit lines before wrapping. Multiline cells take the tallest cell's line count. Clip only the visual representation. Resize or theme changes rerun layout alone. See [virtualization](LANGUAGE-DESIGN.md#rendering-and-accessibility).

## Actions and state

`(command following "Next day" (set cursor (add-days cursor 1)))` declares a transition. `(bind "n" following)` on a section applies to its heading and descendants, including leaves. A bind on the view also works with an empty outline. `(bind-heading "B" backward)` applies only when that specific visible heading has focus, never on its leaves. Require a visible heading for this form. Expose it in that heading’s action menu and shortcut help. Uppercase letter strings denote the resulting character, so B and b are distinct. A hidden scope can contribute bindings but has no interactive heading. At selection time collect the route, nearest declaration first. Duplicate bindings at one level are errors. Nested shadowing is visible in the command menu. Keys are single normalized workspace chords with optional modifiers. Platform and workspace reservations, editing, text entry, composition, dialogs and active completion take priority. Conflicts disable the shortcut and leave the labelled command reachable by menu. Nothing binds a global listener from template code.

Commands may read parameters, constants, state, and an optional immutable `target` supplied only on activation. It contains the selected kind, raw group key/path and summaries for headings, or record fields, selection values and computed fields for leaves, each absent when inapplicable. Guard absence explicitly. A view-level command can run with no target. Resolve the target from the current successful worker result and row handle. Expose commands only along matching bound routes or directly through a declared action. Recheck scope, view handle, draft, generation, library revisions, state revision and selection when accepting an invocation. A stale row, disabled action or mismatched scope has no effect. No template action can edit a source, load a file, invoke another action, access DOM events or rebind the editor.

A command may start with one `(when predicate)` guard before its assignments. A false, null or Missing result disables the command. Evaluate the guard both when offering and when activating the command. Each `set` names a declared parameter or state slot. A changed parameter value reinitializes unassigned state. Explicit simultaneous state writes take precedence.

Evaluate every set expression against the **same old state**. Reject duplicate targets and undeclared, missing or mistyped values. Assignments propose a single transaction. Validate and preview the candidate, committing state and outline together only if still current and successful. Serialize explicit commands per entry, recheck queued targets and reject stale ones. Edits, switches and reloads invalidate pending work. Failures retain previous state and outline. Show a diagnostic at the command. A no-op needs no new projection. No reevaluation from inside evaluation.

The target has fields `kind` (heading or leaf), `key`, `path`, `total`, `record`, `bindings` and `computed`. Binding and computation maps use declared names. Only a command body can reference `target`.

State belongs to one window and template library entry. Initialize once, retain across switches, reset explicitly or when parameter values or the state schema change. Ordinary source reload retains compatible state. A duplicate or Save As starts its own state. Neither a state change nor a preview rewrites the template or dirties source files. Persist defaults only through an explicit draft edit. Headless callers supply configuration and state values and can request the same transition as a pure candidate result.

## Failure and limits

Missing information is data when the reference is declared and optional. Invalid syntax, arity, scope, type, source authorization, conflicts, invalid dates and exhausted limits fail the evaluation atomically. Warn on unreachable drill suffixes, ignored shortcuts or unobserved optional fields. Preserve diagnostics from adapters separately. The engine's type and membership rules remain authoritative. Never silently run part of a malformed tree.

See [execution boundaries](LANGUAGE-DESIGN.md#execution-and-resource-limits) for edition 1 limits and cancellation. Use half-open UTF-16 source offsets, declaration and call ranges, related spans, node/step handles, qualified record and binding indices when available. Original source byte spans are separate. No diagnostics parsed out of an exception string. An editor may recover an incomplete syntax tree for completion, never for publishing a projection.
