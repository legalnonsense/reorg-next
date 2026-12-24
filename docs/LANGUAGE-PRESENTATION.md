# Headless presentation and commands · Stage 3D.3

[Gate 3](LANGUAGE-DESIGN.md#3-presentation-and-explicit-actions) adds structured formatting and command transactions to the [programmable runtime](LANGUAGE-RUNTIME.md). The Firefox workspace continues to use JSON v1. There is no native editor, renderer, subtree generator or source writer in this increment.

## Try the examples

Run `npm run build` once. The CLI prints full logical text and outlines visible headings. Adapter warnings and unsupported host hints go to stderr. The host allowlists the bundled [Org](../libraries/org.reorg) and [studio-tools](../examples/proposed/studio-tools.reorg) libraries. Use the session API below for actions.

```sh
node language-demo.mjs --cases examples/proposed/agenda-cases.reorg
node language-demo.mjs --cases examples/language/agenda-modern.reorg
node language-demo.mjs --cases examples/language/deadlines.reorg
node language-demo.mjs --studio examples/proposed/work-list.reorg
node language-demo.mjs --studio examples/proposed/date-navigation.reorg
node language-demo.mjs examples/notes.json examples/language/agenda-color.reorg
node language-demo.mjs examples/notes.json examples/language/calendar-styled.reorg
node language-demo.mjs examples/notes.json examples/language/time-report.reorg
node language-demo.mjs examples/notes.json examples/language/date-range.reorg
node language-demo.mjs examples/items.json examples/language/catalog-styled.reorg
```

## What a row contains

The shared traversal keeps one occurrence ID, record key and selection history per leaf. A heading has a node, ID, raw key, path and summary. For rich results either can carry a serializable `presentation`. The full text is always in `text` on leaves and `label` on headings. Plain strings retain the earlier result shape.

For example the first library task in [work-list](../examples/proposed/work-list.reorg) has this presentation.

```json
{
  "kind": "row",
  "children": [
    {"kind":"cell","width":10,"align":"left","overflow":"clip",
     "children":[{"kind":"span","style":{"weight":"bold"},"children":["NEXT"]}]},
    {"kind":"cell","width":14,"align":"right","overflow":"ellipsis","children":["Editorial"]},
    {"kind":"cell","width":{"kind":"flex","weight":1,"minimum":10},"align":"left","overflow":"ellipsis",
     "children":["Check trail names against the survey"]}
  ]
}
```

`plainText(presentation)` gives the same full string as the leaf. `layout(presentation, 36)` gives the second line below. Searching for “survey” still finds the record via its full text.

```text
NEXT Editorial Check trail names against the survey
NEXT            Editorial Check tra…
```

The [portable model](../src/presentation.ts) exposes these rules.

- `line` concatenates inline text, spans and labelled actions. Null and Missing contribute empty text. Use `text` for numbers and booleans. `row` separates cells with one space. `lines` separates blocks with LF. An action contributes its accessible label and command name, never a callback. Markup characters are literal.
- `runs(value)` iterates the full text in reading order with effective style and optional command. Begin at an empty style. Merge from the outside in by individual attribute. An inner declaration of false, normal weight or a new scale replaces that attribute. Scale is relative to base size and never compounds. The built-in `normal` is empty, so it inherits every outer attribute. `muted` sets subdued foreground, `emphasis` sets bold and `warning` sets warning foreground. Named styles can be exported by libraries.
- `:tone` and `:background` select default, subdued, accent, warning, danger or success. A renderer chooses the palette. Weight is normal or bold. Italic, underline, strike and border are booleans. Scale ranges from 0.75 to 2.0. [Deadlines](../examples/language/deadlines.reorg) and [color agenda](../examples/language/agenda-color.reorg) carry readable status labels alongside color.
- Explicit `pad-left`, `pad-right` and `truncate` change logical text. Fills are one extended grapheme cluster. The truncate limit includes the suffix. The headless preview counts each grapheme as one unit, including combining sequences and emoji, after joining adjacent runs. It does not predict physical font metrics, wide glyph advances or scaled line heights.
- For each row reserve fixed widths, flex minima and gaps. Distribute positive spare units by weight, round down, then give leftover units to flexible columns in declaration order. Preserve minima even in a narrower viewport. Split explicit lines first, then wrap, clip or reserve one unit for an ellipsis. Left, right and center alignment apply to each resulting line. Odd center padding puts the extra space on the right. Blank cells extend shorter columns to the tallest cell. Preview output is bounded to 262,144 layout units. Layout never reruns the template.
- Display values can pass through lexical bindings and pure formatters. They cannot masquerade as source objects, group keys, state, computed JSON or executable values. The interpreter charges logical size even for repeated references, limits nesting to 256, and accounts for encoded presentation in the item and output budgets.

## Hierarchy

A section has one bucket per invocation keyed by its declared name, even on empty input. A group has one bucket per observed key. A heading expression sees the completed summary and ancestor buckets. Use `where` for conditional membership or return Missing from a group key. Empty headings normally disappear. `keep-empty` retains an existing visible section or group and counts towards ancestor visibility. An empty section still runs child appends. A retained heading stays a heading with zero leaves. The logical tree also contains pruned or hidden buckets. Follow `show` when walking it.

`hide` promotes descendants without changing the logical route. A hidden heading cannot have heading-only shortcuts, actions or retention. A normal binding on that level still follows its route. Inherited leaf formatting can be replaced in individual children. Section and group headings have independent formats. The [calendar](../examples/language/calendar-styled.reorg) highlights busy days by occurrence count. The [time report](../examples/language/time-report.reorg) shows 1h 30m across two clocks even though each clock appears under two tags.

## State and explicit activation

After building, run this as an ES module from the checkout.

```js
import {readFileSync} from 'node:fs'
import {ReorgSession} from './dist/language/index.js'
import notes from './examples/notes.json' with {type:'json'}

const source = readFileSync('examples/language/date-range.reorg','utf8')
const window = new ReorgSession()
const first = window.open('range',source,notes)
window.focus(first.tree[0].children[0])
const later = window.actions().find(a => a.label === 'Later')
const candidate = window.prepare(later)
console.log(first.state, candidate.view.state)
window.commit(candidate)
console.log(window.current.tree[0].children[0].label)
```

The two bounds change from January 4–5 to January 5–6, 2025. The new heading reads `2025-01-05 – 2025-01-06  Later`. Both set expressions read the old frame. The range example uses `(when (> end begin))` to disable shrinking a one-day interval.

- Use one [session](../src/language/session.ts) per window. `open(entry, text, snapshots, options)` creates or replaces an entry, retaining a private copy of the supplied JSON batch. Use distinct entry names for duplicates. `current` is the last successful immutable view. `switchTo(entry)` restores an entry. `reload(snapshots, changes)` replaces inputs and `edit(text, changes)` replaces a draft or libraries. Compatible state survives both. A changed parameter value or state schema resets defaults. `reset()` explicitly reinitializes state. An unsuccessful edit or reload blocks activation until a successful replacement. No transitions call the Org reader or write files.
- `focus(row)` takes the actual visible object from this result. Omit it to clear focus. After publication select the corresponding row in the new result before invoking a targeted command. A view-level binding works without a row. Commands receive immutable `target` data only during guard and assignment evaluation. A heading supplies kind, key, path and total. A leaf supplies kind, record fields, bindings and computed fields. Guard missing context explicitly.
- `actions()` returns frozen descriptors with command, label, enabled status, scope and optional key, node and conflict. The nearest key wins. Heading bindings apply only on the declaring heading. Inline labels apply only on their own occurrence. Uppercase and lowercase are distinct. Write modifiers in Ctrl+, Alt+, Shift+, Meta+ order. Enter and i are reserved. Pass additional reservations to the constructor. Shadowed and reserved shortcuts remain available by explicit menu selection, subject to the command guard.
- `press(key)` dispatches a matching shortcut. `dispatch(action)` combines prepare and commit. `prepare(action)` returns a candidate without changing state or outline. `commit(candidate)` publishes once. Session-local object identities bind descriptors and proposals to one entry, focus, input generation, draft, library graph and revision. Copies convey no authority. Changing focus, switching entries, reloading, editing or publishing invalidates pending work. When two candidates race, only the first still-current commit wins.
- A command may have one leading `(when predicate)` and must assign at least one declared state or parameter via `set`. Duplicate writes fail. A parameter change reruns initializers for unassigned state and preserves explicit simultaneous state writes. Unchanged values need no projection. Missing, invalid civil dates, wrong types, unauthorized sources, cancellation and projection failures leave the previous text, state and outline intact. For standalone evaluation pass `params` and `state` directly to `projectReorg`.

## Agenda evidence and review

The [legacy document](../examples/proposed/agenda-cases.reorg) is unchanged. Its authority is the [recorded branch contract](LANGUAGE-CAPABILITIES.md#branch-contract) and [synthetic oracle](../examples/proposed/cases/expected.json). The private function text and navigation helper are absent from the checkouts. At reference commit `003e39f479f2d143ce9969aefe8bbd43b3de52ae`, `reorg-org.el` selectors `ts-active-all-flat`, `ts-agenda-today` and `ts-single-active` explain the different selection and sort dates. The unprefixed `scheduled` and `clocked-time` registrations are commented out. Their optional interpretations remain separately testable. B and F move the cursor on the date heading. The headless host reports the two inert placement and capture hints.

The [modern view](../examples/language/agenda-modern.reorg) uses three local formatters and the Org library. The legacy document has 18 local functions. This count includes changes in display policy as well as shared code. `o/agenda-points` preserves the first timed ordinary token before considering deadline or scheduled tokens. The selector takes positions directly from stored token vectors. Expanding the five points on A1 twice produces ten occurrences with five distinct source objects and their original spans. The selected time itself orders Schedule. The modern version admits scheduled dates, shows local clock totals, uses the displayed stamp for category and archive dates and ordering, and takes an explicit carry cutoff. Previous day, next day, today and archive visibility use p, n, t and a. A retained date section survives even a source selection with no active files. The baseline has 38 leaves, including the two scheduled additions. The legacy baseline has 36 leaves and 13 visible headings.

Run `npm run test:language`. [Agenda tests](../test/language/agenda.test.mjs) compare qualified occurrences, every legacy string, styled ranges, branch orders, navigation and temporal boundary fixtures. [Presentation tests](../test/language/presentation.test.mjs) cover the remaining static proposals and layout. [Command tests](../test/language/commands.test.mjs) exercise rollback, races and stale handles. A separate review found shared mutable built-in styles, an alias collision, unchecked display arms, rejection of mixed flexible and fixed widths, late layout size checks, reconstructed planning-token positions and a stale publication window at the final cancellation poll. Regression tests cover the corrections. Only the proposed generated hierarchy remains deferred.
