# Org record field reference

Each Org heading supplies one record. In a JavaScript-style view, `.title` reads the current heading’s title. Press **F7** to inspect a heading and see which optional fields, properties and custom fields it has.

[Heading and outline](#heading-and-outline) · [Tasks and tags](#tasks-and-tags) · [File and properties](#file-and-properties) · [Text and drawers](#text-and-drawers) · [Dates and clocks](#dates-and-clocks) · [Events](#events) · [Tokens and slots](#tokens-and-slots) · [Clock details](#clock-details) · [Metadata and custom fields](#metadata-and-custom-fields)

- **?** after a type means the field can be missing. For example, `.priority ?? "—"` shows a dash when no priority was written. A missing field differs from `null`, `false`, `0` and `""`.
- **[]** after a type means an ordered array, possibly empty. In a path, `[0]` selects its first item. Use `.@tags` to select each tag or `expand event = .events` to name each selected event.
- **†** marks fields added by `orgLibraryInputs` for native workspace views. The base `readOrg` snapshot has 24 top-level fields, including optional ones. The workspace adds nine more and extends `.file`. JSON snapshots have their own fields.

## Heading and outline

| Field | Type | Contents |
| --- | --- | --- |
| `.title` | String | Heading title with inline Org markup, excluding stars, task keyword, priority and trailing tags. Can be empty. |
| `.headingLine` | String | Entire heading line, including stars and tags, without the line break. |
| `.orgId` | String? | Nonempty local `:ID:` value. A `:CUSTOM_ID:` alone does not supply it. |
| `.parentId` | String or null | Parent’s record identifier within the file. Compare with the parent’s `meta.id`. Top-level headings have `null`. |
| `.outlinePath` | String[] | Ancestor titles from root to parent, excluding this heading. Use `group .!outlinePath` to group by successive ancestors. |
| `.level` | Number | Number of leading stars, starting at 1. |
| `.order` | Number | Zero-based heading position in the file, counting every level. |

## Tasks and tags

| Field | Type | Contents |
| --- | --- | --- |
| `.todo` | String? | Written task keyword, including custom keywords such as `WAITING`. |
| `.todoType` | String? | Org’s classification of the keyword, `"todo"` or `"done"`. Absent on a heading without a task keyword. |
| `.priority` | String? | Written priority, such as `"A"` for `[#A]`. |
| `.effectivePriority` | String | Written priority or the configured default. |
| `.commented` | Boolean | Whether the heading is in a COMMENT subtree, including its own COMMENT marker. |
| `.archived` | Boolean | Whether the heading or an ancestor is archived. |
| `.localTags` | String[] | Tags written on this heading, in order, including repetitions. |
| `.tags` | String[] | Effective tags in Org order, including inherited and file tags as configured. |

## File and properties

| Field | Type | Contents |
| --- | --- | --- |
| `.file` | Object | Source information shared by headings from this file. |
| `.file.key` | String | Source identity key. The workspace alias is available separately as `meta.source`. |
| `.file.name` † | String | Public filename including extension, such as `studio.org`. |
| `.file.stem` † | String | Filename with its last extension removed, such as `studio`. |
| `.file.tags` | String[] | Tags declared with `#+FILETAGS`, regardless of inheritance settings. |
| `.file.properties` | Object | File-level property values, including a declared file category. |
| `.category` † | String | Effective `CATEGORY` property, falling back to the file category and then the filename stem. |
| `.properties` | Object | Effective property values after applying configured inheritance and local declarations. |
| `.localProperties` | Object | Property values contributed by this heading’s own drawer. |
| `.inheritedProperties` | Object | Eligible ancestor or file values before local overrides. Neither `ID` nor `CUSTOM_ID` is inherited. |
| `.propertyEntries` | Object[] | Individual local property declarations in written order, including duplicates and additive entries. |
| `.propertyEntries[0].name` | String | Uppercase base name without a trailing `+`. |
| `.propertyEntries[0].rawName` | String | Original property name including any trailing `+`. |
| `.propertyEntries[0].append` | Boolean | Whether the declaration uses `+` to append a value. |
| `.propertyEntries[0].value` | String | Value of that individual declaration. May be empty. |

Property maps use uppercase keys and string values. Read `.properties.CLIENT` or `.localProperties["FILE-CODE"]`. Use `Number(.properties.RATE)` for arithmetic. The available keys depend on your files. For declarations with names reserved by Org, check `.propertyEntries`.

## Text and drawers

| Field | Type | Contents |
| --- | --- | --- |
| `.sectionText` | String | Everything after the heading line up to the next heading of any level or end of file, including planning lines and drawers. |
| `.body` | String | The same section with planning lines and drawers removed. Preserves blank lines and omits child sections. |
| `.drawers` | Object[] | Local drawers in source order, including PROPERTIES and LOGBOOK. |
| `.drawers[0].name` | String | Drawer name without delimiters. |
| `.drawers[0].raw` | String | Drawer text including opening and closing lines. |
| `.drawers[0].content` | String | Text between the drawer delimiters. |

## Dates and clocks

An **event** is one timestamp expression. A **token** is one written timestamp in angle or square brackets. A **slot** is one calendar day occupied by an event. A three-day trip has one event, two tokens and three slots.

| Field | Type | Contents |
| --- | --- | --- |
| `.events` | Event[] | All temporal events on the heading and in its own section, in source order. Includes clocks and planning. |
| `.timestamps` † | Token[] | Every non-clock token in source order, including inactive timestamps and both ends of each date range. |
| `.agendaPoints` † | Token[] | Active single-token timestamps, including inline time ranges, then the first deadline and first scheduled token when present. Excludes ordinary two-token ranges. |
| `.scheduled` † | Token? | First written SCHEDULED token. |
| `.deadline` † | Token? | First written DEADLINE token. |
| `.closed` † | Token? | First written CLOSED token. |
| `.clocks` † | Event[] | Clock events on this heading, including open clocks. |
| `.clockedMinutes` † | Number | Sum of known clock durations on this heading, in minutes. Zero if none are known. |
| `.descendantClockMinutes` † | Number | Sum of known clock minutes on all descendants, excluding this heading. |

For **every appointment and every day of each active range**, use the Org library. This example includes scheduled and deadline slots too. Two appointments on one day yield two rows. Overlapping ranges each contribute a row on shared days.

```js
view "Calendar" {
  use org as org
  from org
  expand slot = org["agenda-slots"](record)
  group slot.day
  order key
  sort slot.time ?? "24:00"
  format (slot.time ?? "—") + " " + .title
}
```

For ordinary active singles alone, use `org.active(record)`. For active date pairs alone, use `org.ranges(record, true)`. Pass those pairs to `org.slots(...)` to include intervening days. These are [library functions](../libraries/org.reorg), not additional fields.

## Events

After `expand event = .events`, read the fields below as `event.kind`, `event.tokens`, and so on. Without expansion, the first event’s kind is `.events[0].kind`.

| Field | Type | Contents |
| --- | --- | --- |
| `event.id` | String | Identifier based on the file revision and event location. Can change after editing. |
| `event.kind` | String | Role of the event. See the list below. |
| `event.form` | String | Shape of the expression, `point`, `timeRange` (one token with two times), `pair` (two tokens) or `diary`. |
| `event.raw` | String | Whole timestamp expression including brackets and any range separator. |
| `event.tokens` | Token[] | Written timestamps in source order. A pair has two independently parsed endpoints. |
| `event.slots` | Slot[] | Calendar days represented by the event, in order. |
| `event.context` | Object | Where the expression was found. |
| `event.context.place` | String | `title`, `planning`, `body`, `drawer`, `property` or `keyword`. Preamble events belong to file metadata outside heading records. |
| `event.context.drawer` | String? | Enclosing drawer’s name. |
| `event.context.log` | Boolean? | For drawer context, whether it is the configured log drawer. |
| `event.context.property` | String? | Property name when found in a property value. |
| `event.context.keyword` | String? | Org keyword when found in a keyword value, such as `CAPTION`. |
| `event.state` | Object? | Recognized task state transition. |
| `event.state.from` | String | Previous keyword, possibly empty. |
| `event.state.to` | String | New keyword. |
| `event.clock` | Object? | Clock-specific details, also available through `.clocks`. |
| `event.minutes` | Number or null | On clock events only, duration in minutes or `null` when unknown. |

**Event kinds**

- `active` is an ordinary active point. `range` covers both active inline time ranges and active date pairs. `history` covers ordinary inactive points and ranges.
- `scheduled`, `deadline` and `closed` identify planning entries.
- `clock` identifies a time log. `state` identifies a task state change.
- `property` and `keyword` identify timestamps in those values. `diary` identifies an unevaluated diary expression.

## Tokens and slots

Use the same token fields on `.scheduled`, `.deadline`, `.closed`, and elements of `.timestamps`, `.agendaPoints` and `event.tokens`. For example, read `.deadline.day` or `.events[0].tokens[0].endTime`.

| Field | Type | Contents |
| --- | --- | --- |
| `token.raw` | String | Original bracketed timestamp, including any weekday, times and cookies. |
| `token.active` | Boolean | True for angle brackets, false for square brackets. |
| `token.day` | String? | Valid calendar date in `YYYY-MM-DD` form. Absent on diary expressions or invalid dates. |
| `token.time` | String? | Written start time normalized to `HH:MM`. An absent time differs from midnight. |
| `token.endTime` | String? | End time of an inline range such as `09:00-10:00`. A date pair’s end time is on its second token as `event.tokens[1].time`. |
| `token.cookies` | Object[] | Written repeaters, delays and warnings in order. |
| `token.cookies[0].raw` | String | Original cookie, such as `+1w/2w` or `--2d`. Unrecognized cookies can have only this field. |
| `token.cookies[0].marker` | String? | Repeater (`+`, `++`, `.+`) or warning/delay (`-`, `--`) marker. |
| `token.cookies[0].value` | Number? | Interval count, such as 1 in `+1w/2w`. |
| `token.cookies[0].unit` | String? | Interval unit, `h`, `d`, `w`, `m` or `y` for hours, days, weeks, months or years. |
| `token.cookies[0].maximum` | Object? | Optional interval after the slash. |
| `token.cookies[0].maximum.value` | Number | Maximum interval count, such as 2 in `+1w/2w`. |
| `token.cookies[0].maximum.unit` | String | Maximum interval unit. |
| `slot.day` | String | Occupied calendar date in `YYYY-MM-DD` form. |
| `slot.time` | String? | Start time on the first day or the written endpoint time on a distinct last day. Intermediate days have no time. |

A point, inline time range or same-day pair has one slot for a valid day. A valid multi-day pair includes both endpoints and every day between them. Clocks use only their start day. Reversed date pairs, invalid dates and diary expressions produce no ordinary calendar slots. Repeaters do not generate future dates.

## Clock details

After `expand entry = .clocks`, the clock event’s duration is `entry.minutes` and its source is `entry.clock.basis`. The same fields are available on clock events in `.events`.

| Field | Type | Contents |
| --- | --- | --- |
| `entry.clock.nativeStatus` | String | Org parser status, or `unclassified` for a recovered clock. |
| `entry.clock.durationRaw` | String? | Duration written after `=>`, such as `1:30`. |
| `entry.clock.reportedMinutes` | Number? | Written duration converted to minutes. |
| `entry.clock.wallMinutes` | Number? | Difference between the two written dates and times in minutes, without timezone or daylight-saving adjustments. |
| `entry.clock.basis` | String | `reported` uses the written total, `civil` uses the endpoint difference, and `unknown` means no usable duration. |

## Metadata and custom fields

Projection expressions can also read `meta.adapter` (such as `"org"`), `meta.source` (source alias) and `meta.id` (record identifier within the source). These live outside the dot fields. Without a local Org ID, the record identifier depends on the file revision and heading location.

Workspaces and templates can add read-only fields. For example, the [print studio workspace](../examples/fields/workspace.json) defines `.rate`, and its [hashtag view](../examples/fields/topics.reorg) adds `.topics` and `.fees`. See the [field authoring guide](FIELDS.md) to define your own, or the [Org adapter documentation](ORG-ADAPTER.md) for parsing and source locations.
