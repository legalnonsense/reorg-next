# Record fields and JavaScript views

## Try the field explorer

Run `npm ci` once and then `npm run workspace -- examples/fields/workspace.json`. Pair Firefox with the launcher. This example uses a synthetic print studio and a fixed date.

1. In **Open tasks**, select **Order paper** and press **F7**. The same record can occur several times in a view. Fields always opens the underlying record for a result row. When starting from a heading or an empty view, use the file picker and record arrows.
2. Search for **CLIENT**. Compare `.properties.CLIENT` with `.inheritedProperties.CLIENT`. The North Gallery value comes from the parent heading. Search for **clocked** and compare the number of minutes to the text in `.properties.RATE`.
3. Clear the search, select **.title**, then **New field**. Keep the suggested name **hashtags**. The pattern `#([\w-]+)` and capture group 1 return `["print","stock"]` for the first title. Pick **First only** for a single value or **All matches** for an array. The preview starts with the selected record, then samples up to four more from the same file, wrapping at the end.
4. Choose **Save field**. Press **F3** and choose **Group**. Select **.hashtags** and **Each item in a list**, then **Replace group**. The same task now appears under print and stock. The untagged task has no group. Press **Ctrl+Z** to undo the group edit.
5. To keep one row per task, select **Sort**, choose **.hashtags**, choose **First item in a list**, then **Replace sort**. A template edit stays in the draft until you save it with **Ctrl+Shift+Enter**. The workspace field itself was already saved in step 4.

[Inspect a record](screenshots/fields-inspect.png) · [Design a field](screenshots/fields-designer.png) · [Group by hashtag](screenshots/fields-group.png) · [Use the editor](screenshots/fields-editor.png)

## What a dot means

See the [Org record field reference](RECORD-FIELDS.md) for all built-in fields, their types and nested values.

A **record** represents one parsed heading. A **field** is a named piece of data on that record. An **occurrence** is one appearance of a record in the view. Selecting a clock, expanding a tag list and displaying a task under two sections can all produce several occurrences of one record. An expansion also supplies a selected value for that occurrence. The Fields dialog shows the record. Use **Evaluate** for the selected occurrence’s expression where available.

| Path | Value |
| --- | --- |
| `.title`, `.headingLine`, `.body` | Heading text, physical heading line, body text |
| `.todo`, `.todoType` | Actual file keyword and its open or done classification (`"todo"` or `"done"`). Both may be absent. |
| `.priority`, `.effectivePriority` | Written priority and the priority with defaults applied |
| `.tags`, `.localTags` | Effective and locally written Org tag arrays |
| `.properties.CLIENT` | Effective drawer property, including configured inheritance |
| `.localProperties["FILE-CODE"]` | Local property with punctuation in its name |
| `.inheritedProperties`, `.propertyEntries` | Inherited values and individual property entries |
| `.level`, `.archived`, `.commented` | Number and booleans |
| `.outlinePath` | Ancestor titles in order |
| `.scheduled.day`, `.deadline.time`, `.closed.raw` | Parts of the first written planning timestamp of that kind |
| `.events[0].kind` | Kind of the first temporal event |
| `.timestamps`, `.agendaPoints` | Non-clock tokens in file order, or ordinary single active timestamps followed by deadline and scheduled tokens |
| `.clocks`, `.clockedMinutes`, `.descendantClockMinutes` | Clock events, valid direct minutes and the sum for descendants |
| `.category`, `.file.name`, `.file.stem` | Effective category with a file fallback, public basename and stem |
| `meta.source`, `meta.id` | Source alias and local record identifier in projection expressions |

The explorer combines declared and observed paths. An array path such as `.events[0].tokens[0].day` uses the first item as an example. Some event shapes have no time. Missing means absent. It differs from `null`, an empty string, 0 and an empty array. The preview can show Missing even though another record has that field. Org drawer properties normally contain text. Use `Number(.properties.RATE)` for arithmetic.

## Create a view

**＋ View** or **F8 → New JavaScript view** starts a draft with the selected source aliases. Keep the `.reorg` extension. A document starting with `view` uses the clause reader. A document starting with `(view` uses the Lisp reader. Saving, live preview, parameters, commands and the Org editor use the same workspace. Switching templates keeps the source of each draft intact.

```js
view "Open tasks" {
  from org
  where .todo === "TASK"
  group .properties.CLIENT ?? "Studio"
  sort .effectivePriority, .title
  format `${.effectivePriority}  ${.title}`
}
```

Type a dot, or press **Ctrl+Space**, for fields and functions. **Reference** gives examples in this syntax. Use **F3** for the structure and properties panels. You can change the sources, add a filter, group, sort, display field, section or branch, and replace a clause expression. A replace button changes the entire expression shown above the controls. Use the text editor to retain individual terms of a complex expression. Invalid syntax pauses the clause controls. Edits share CodeMirror history with source changes.

## Derive additional fields

The designer offers pattern matching, split, substring, conversion, arithmetic, lookup, expressions and functions. A recipe produces a single expression. Switch to **Expression** to customize it. **Edit field** reopens a recognized recipe or its exact expression. An existing definition keeps its name and scope. To rename one, create the replacement, update references, then remove the old one. Removing a field can make template references Missing.

| Scope | Storage and evaluation |
| --- | --- |
| Workspace | All authorized records, across templates |
| All sources of one adapter | Only records of that kind, such as Org |
| One source | Only the selected source alias |
| This template | A field declaration in the current native draft. Applies to the sources selected by that template. |

Workspace definitions also work in JSON and Lisp templates. For a JSON document use `["get","r","hashtags"]`. For a Lisp template use `.hashtags`. A local Lisp declaration before `from` looks like `(field rate "Number(.properties.RATE)" "Number" "Hourly rate")`.

A launcher manifest can seed the shared definitions with an optional `fields` array.

```json
{
  "fields": [
    {"name":"rate", "type":"Number", "expr":"Number(.properties.RATE)", "adapter":"org"},
    {"name":"fees", "type":"Number", "expr":".rate * .clockedMinutes / 60", "source":"studio"}
  ]
}
```

Use at most one of `source` or `adapter` per field. Names are unique across the shared list. The first save creates `fields.json` in the private template directory next to the manifest. That file supersedes the seed on restart. The server validates the complete proposed list against the retained records, checks the generation and expected revision, then replaces the file under the library lock. A disk conflict requires review and a launcher restart. The save invalidates prior projections and commands. It does not invoke Emacs or modify the source data. Workspace field changes are separate from template undo.

Local declarations can refer to one another in any order.

```js
field firstTopic: String = .topics[0]
field topics: String[] = capture(.title, /#([\w-]+)/g, 1)
field size = lookup(.priority, {A: "High", B: "Normal", C: "Low"})
field cost: Number = Number(.properties.RATE) * .clockedMinutes / 60
field initials = .title.split(" ").map(word => word.slice(0, 1)).join("")
```

An equivalent block for a pattern is `field topics { from .title match /#([\w-]+)/g capture 1 type String[] }`. The global flag returns all captures. Without it `capture` returns at most one item, still in an array. Select `[0]` for the first result. Group 0 includes the whole match. The default hashtag example recognizes ASCII word characters and hyphens. Try `/#([\p{L}\p{N}_-]+)/gu` for Unicode letters and numbers.

Optional types are `Any`, `String`, `Number`, `Boolean`, `Date`, `Time`, `Object` and the array types offered in the designer. A type checks the result. Use an explicit conversion to change it. Missing leaves the field absent and null remains null. A conflicting name, type error or dependency cycle raises a diagnostic. Personal settings, recurrence generation and source write-back are outside field evaluation. Use the regular entry editor to change actual Org data.

## Expressions and structure

The reader accepts JavaScript expressions within Reorg clauses. Acorn parses the expression and the translator accepts only the supported syntax. The existing Reorg resolver, budgeted interpreter and projection engine execute the result. There is no browser or Node script execution. No module loader, prototype dispatch, networking, filesystem operations, assignment in expressions, arbitrary loops or mutable globals are available. Imports go through the existing approved Reorg library list. Patterns use RE2JS with size, group and work limits. Lookaround and backreferences are unavailable.

- **Source selection** supports `from org`, `from all`, `from ["studio"]` or an expression returning authorized aliases. Use `use org as org` before calling library exports such as `org.active(record)` and `org["on-date"](stamps, cursor)`.
- **Row processing** uses `where`, `let stamp = .agendaPoints.find(s => s.day === cursor)` and `expand clock = .clocks` in written order. A field runs before expansion, once per record per derivation. A row calculation can read parameters, state and bindings. Fields run separately and cannot read those bindings. Shared fields are cached with the retained generation, date and definitions. Local fields run for each evaluation.
- **Expansion** with `.@tags` creates an axis once at its first use. An array yields one occurrence per item, including duplicates and null elements. A single string, number, boolean or object yields one occurrence with that value. For example, `group .@tags` treats `"work"` like `["work"]`. For an object, use a scalar key such as `group .@owner.name`. Missing fields, null and empty arrays yield no occurrences. Explicit `expand` still requires an array for non-null values. Repeating `.@tags` in the same branch uses the same item. Independent axes form combinations.
- **Drill** with `group .!outlinePath` recursively groups by successive ancestors. The short forms take top-level identifiers. Use explicit expansion for nested arrays.
- **Grouping** uses one partition per level. `branch { ... }` creates independent children and lets each child group again. `section "Schedule" { ... }` labels a branch. Use `keepEmpty` to retain a heading for navigation. Use `heading` for group labels, `order key` for groups and `sort .deadline.day desc, .title` for results.
- **Totals** include `measure n = count(rows)`, `measure tasks = count(records)` and `measure mins = sum(objects(clock), clock.minutes)`. Read the results through `total.n`, `total.tasks` or `total.mins`. Filters, slices and reordering preserve selected object identities. Mapping constructs new selections. Repeated appearances of an original clock can still be counted once.
- **Functions** include arrows and named declarations, local variables, conditionals and explicit returns. For example, `function label(r) { if (r.archived) return "Archive"; return r.title }`. Use `format label(record)`. A local field can call a self-contained helper with arguments. Use `field` for reusable record data and `let` for values depending on an occurrence or a template input.
- **Formatting** accepts strings, template literals, inline presentations and arrays of columns. For example, `format [column(.todo, {width: 10, color: "blue"}), .title]`. Named styles accept semantic attributes such as `style urgent = {tone: "danger", weight: "bold"}`. The [day planner](../examples/fields/day.reorg) demonstrates keyboard actions and date selection. The [agenda translation](../examples/language/agenda-script.reorg) includes nested sections, styles, clock reporting, archive visibility and source filtering. Use **p**, **n**, **0** and **v** for its four commands.
- **Missing and dates** follow Reorg conventions. Reading a missing nested field returns Missing. `undefined` denotes Missing, `=== null` checks explicit null, `== null` matches either and `??` supplies a fallback. Most operations propagate absence. String interpolation shows absent values as empty. `Boolean("false")` is true because the string is nonempty. Compare the property explicitly to parse a textual flag. Arithmetic must be finite. Dates are validated civil ISO strings. Use `today()`, `.addDays(1)` and `.format("%Y-%m-%d")`.

## Boundaries

This is a JavaScript expression subset with Reorg structure. Some methods and coercions differ from a full JavaScript runtime. For example, `.match()` returns whole matches or null, and `.sortBy()` takes a key function. Diagnostics and Evaluate generally identify the enclosing clause. Completion is advisory and may include names outside the current lexical scope. The JS clause controls cover common edits. Author complex predicates, helper functions, multi-key sorts, measures, styles and command definitions in source. The full [Lisp builder](BUILDER.md) remains available for Lisp templates. Opening a Lisp template keeps its original syntax. There is no general automatic migration of arbitrary templates.

Shared definitions are limited to 128 fields and 128 KiB of definition text, with 16 KiB per expression. The inspector returns at most five records and 2 MiB of sample JSON. A successful sample only verifies those examples. Shared saves validate the current generation, and later reloads can surface new invalid values. Fix the definition or its input if that happens. A template-local change must pass the normal template evaluation before it can be saved.

