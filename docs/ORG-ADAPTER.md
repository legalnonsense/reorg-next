# Milestone 2 · Read-only Org snapshots

**Implemented read-only contract.** Emacs is the Org backend. A local TypeScript host supplies explicitly selected inputs to an isolated Emacs process, translates the result into the [existing snapshot contract](../src/model.ts) and calls the unchanged `project` function. See the [commands and API](../README.org#read-only-org-adapter) and [implementation notes](#implementation-notes).

Use [Architecture](ARCHITECTURE.md#identity-and-immutable-data) for ownership and provenance and [Template semantics](TEMPLATE-SEMANTICS.md#execution-order) for all view behavior. The backend choice supersedes the earlier optional-backend recommendation for Org. Other adapters and the core library still run without Emacs.

## What the original reader tells us

All O references below are to `reorg-org.el` and R to `reorg.el` at read-only reference commit `003e39f479f2d143ce9969aefe8bbd43b3de52ae`. These are source observations, supplemented by the [accepted audit](REORG-AUDIT.md#one-view-from-source-to-edit) and its [evidence limits](BEHAVIOR.md#evidence-limits).

| Evidence | Consequence for the replacement |
|---|---|
| O 400–415, 700–762, 959–989, `reorg-org--map-entries` and R 232–282, `reorg-create-data-type` | The getter visits files, widens and scans heading starts. `:inherit` here selects **file-wide** parsers such as filename and `org-keyword-properties`. Keep that distinction separate from ancestor property lookup and template inheritance. Capture the actual parent chain, including skipped star levels. |
| O 200–229, 764–778, 857–870, 888–898, `reorg-org--get-property-drawer` and the `property`, `tag-list`, `priority`, `headline` and `todo` registrations | A property regexp over the entry, `org-get-tags` with ambient inheritance, `org-entry-get` and display substitutions answer different questions. Keep written tokens, effective values and display separate. Preserve ordered drawer entries before combining keys. |
| O 377–398, 462–474, 936–946, `reorg-org--get-body`, `reorg-org--goto-end-of-meta-data`, `marker` and `id` | Body extraction trims text and the helper can insert a newline. `org-id-get-create` can insert an ID. Insertion-type markers only make sense in a live buffer. Read exact slices and existing IDs without invoking these paths. |
| O 231–375, 634–641, 872–876, 1181–1191, 1292–1458, `reorg-org--timestamp-parser` and `reorg-org--ts-parser` | Different callers use different parsers. The latter gets planning values separately, skips planning lines in a regexp scan, splits on `--` and strips brackets. A delay cookie can contain that separator. There is no per-token location. Preserve syntactic ownership, raw delimiters, endpoints and cookies. |
| O 994–1006, 1028–1159, 1267–1290, 1460–1478, `timestamp-type`, `ts-single-active`, `ts-all-flat`, `reorg-org--parse-clock-lines` and `reorg-org--get-days-between` | A heading-wide preference for deadline, first active, then scheduled disagrees with many individual selections. Some flatteners deduplicate strings. The clock helper is outside the `ts-all` path. The extra-day case with timed endpoints in [D](BEHAVIOR.md#d-time-and-provenance) is conditional on unverified `ts` behavior. Specify inclusive civil days and explicit duration units independently. |

## Boundary and process

1. **Host.** Resolve an ordered list of authorized local files and logical template aliases. Keep file paths, raw bytes and any process handles here. Coalesce repeated resolutions of the same file and settings. Read each file once per request. Reject non-regular or unauthorized inputs and detect changes during acquisition by checking the opened file before and after the read. Make no claim of an atomic filesystem-wide snapshot.
2. **Org reader in Emacs.** Accept text and a bounded settings object. Use native Org for structure, tags, inheritance, planning, timestamps, drawers and clock syntax. Return inert data with exact text ranges. Never send a template to Emacs.
3. **Org adapter in TypeScript.** Check the reply against the captured inputs, translate ranges, assign identities, normalize civil dates, durations and finite stored-range slots, and construct immutable snapshots. This is Org-specific host code outside the engine. It creates no view rows. The same snapshot serves every template, including those that never mention dates.
4. **Engine.** Pass `project({notes: snapshotA, other: snapshotB}, template, options)` ordinary JSON values. Only the engine filters, expands, drills, groups, orders, aggregates and formats. Template changes reuse these snapshots without another parse.

The [adapter operations](ARCHITECTURE.md#adapter-contract-and-write-boundary) for this reader are `describe` (namespace `org`, schema version 1, field shapes below, snapshot and read-only origin lookup) and `snapshot` (ordered resolved sources → snapshots plus separate diagnostics and per-file metadata). A lookup takes a qualified record, expected revision and field path or object ID against the retained snapshot. Return the recorded spans with their meaning, all contributing targets for a derived value, or stale, ambiguous or unavailable. Never rematch by title or read a newer file for an old location. The snapshot reader itself has no file write operation. The [workspace edit provider](ORG-EDITING.md#write-boundary) uses these same snapshots, original bytes and origins for authorized edits. Reader v1.2 reports the effective open and terminal sets alongside the flat keyword list, supports numeric priority bounds and uses Org heading components for untitled tasks. This reader version participates in the revision.

### Batch first

Use **one `emacs -Q --batch` invocation for the entire read**, one fresh temporary buffer per file. A new read starts a new process. This amortizes startup over files, gives tests a clean failure boundary and requires no session state or invalidation protocol.

Local measurements used Emacs 29.4.50, bundled Org 9.6.15, UTC, a temporary empty home and working directory, no hooks, startup folding or element cache. Measured wall time here, rounded to milliseconds, with no filesystem Org reads, normalization or JSON transfer.

| Probe | Time |
|---|---:|
| Empty batch, median of five fresh launches | 93 ms |
| Batch requiring `org` and `org-element`, median of five | 191 ms |
| Fresh batch including Org mode and full parsing of 100 copies of D with distinct IDs, median of five | 422 ms |
| Same process, fresh buffers of that size, first parse then median of five more inside Emacs | 232 ms then 37 ms |

A dedicated persistent worker would save repeated initialization for rapid rereads. It would need per-request settings isolation, cancellation, crash recovery and tests for state leaking between files or requests. Measure actual read-to-projection latency before adding it. Keep the same framed protocol so a worker can later accept successive requests. For eventual editing, a background parser has no authority over someone else's unsaved buffer. Revisit explicit connection to the authoritative Emacs session, revision checks and native undo at that milestone. No daemon, editor connection, watcher or incremental state here.

### Isolation and settings

Launch a fixed, trusted reader by argument vector with a private temporary home and working directory, minimal environment, UTF-8 I/O and UTC. No user or site startup, directory or file locals, agenda, global ID tracking, backups, autosave or visiting files. Insert the supplied text into a fresh multibyte buffer, mark it read-only **before** Org initialization, suppress hooks, startup actions and the element cache, widen and parse all text with `org-element-parse-buffer` at object granularity. Verify the text is unchanged before discarding the buffer. No Babel, macro expansion, link following, diary evaluation, export, clock actions or TODO commands.

In the installed Org 9.6.15 `org.el`, `org-set-regexps-and-options` (4178–4227) calls `org-collect-keywords` and `org--collect-keywords-1` (4384–4452). They can follow `#+SETUPFILE`, including URLs, during initialization. A read-only buffer prevented a call to a stubbed `org-file-contents` in an isolated probe. Also guard that access explicitly and reject external setup directives before applying file options. Treat `#+INCLUDE`, `#+BIND`, `#+STARTUP`, local variables and embedded code as inert source. Block external reads and network access from the document. `-Q` alone does not establish this property.

Use validated data settings per file. Clear them between buffers. Reject unknown settings and invalid combinations, never accept Lisp, variable names, callbacks or arbitrary regular expressions.

| Setting | Default and precedence |
|---|---|
| `todoSequences` | One sequence with open `TODO` and done `DONE`. Accept ordered sequences of open/done keyword arrays. Native in-file `#+TODO`, `#+SEQ_TODO` and `#+TYP_TODO` take precedence. Keep native keyword spelling and done classification. |
| `priorities` | Highest A, lowest C, default B. Accept a validated Org priority triple and honor `#+PRIORITIES`. Preserve an absent cookie separately from the default. |
| `inheritTags`, `excludeTags` | `true` and `[]`. Allow a boolean or list of eligible names for `org-use-tag-inheritance` and a list for `org-tags-exclude-from-inheritance`. Include native `#+FILETAGS` when eligible. |
| `inheritProperties` | `[]`. Allow a list of ordinary property names or `true` for all ordinary names. Bind `org-use-property-inheritance` and use selective lookup. Never inherit identity fields, planning, clocks or TODO. Honor `#+PROPERTY` under this policy. |
| `logDrawer` | `"LOGBOOK"`. Use the configured drawer name to identify log context or `false` for inline logs. Recognize native clocks wherever Org reports them. State recognition below also covers standard inline entries. |

The first verified profile is Emacs 29.4.50 with Org 9.6.15. Per the implementation decision, check capabilities and wire compatibility at runtime without an exact build allowlist. Record both versions and the reader/schema build in each result. Run `EMACS=/absolute/path/to/emacs npm run test:backend` to check another executable against real native fixtures, then run the full integration suite with that executable. Missing or incompatible backends fail explicitly.

## Direct task actions

For a [daily action](DAILY.md#org-behavior), the provider sends the same normalized text and settings for one retained file plus a bounded task request. The host chooses the heading line and, for an ordinary active stamp, the character offset and day delta. Only the fixed operations in `ro-apply` are available. The task process uses the local time zone and allows Org startup options for logging only. It temporarily enables changes in the transient buffer. Snapshot reads retain the read-only UTC profile above.

The reply contains a direct entry replacement, its old length and the new positions of the old line endings. Emacs checks that the whole prefix and suffix are unchanged. The provider reconstructs mixed line endings, stages and checks a fresh snapshot and uses the [existing writer](ORG-EDITING.md#write-boundary). No path, hook or program is accepted as a task action.

## JSON protocol v1

One compact UTF-8 JSON object per LF-terminated frame on stdin and stdout, embedded newlines escaped. Batch sends one request, closes stdin, reads one reply and requires clean exit for success. Reserve stdout for the reply. Send bounded operational logs to stderr without document contents. Never construct a command line from document text. Example round trip for an empty source, pretty-printed for readability.

```json
{"v":1,"id":"r7","op":"parse","sources":[{"key":"a","text":"","settings":{}}]}
```

```json
{
  "v":1,"id":"r7","ok":true,
  "backend":{"emacs":"29.4.50","org":"9.6.15","reader":"org-v1.2"},
  "sources":[{"key":"a","sequences":[{"open":["TODO"],"done":["DONE"]}],"todoKeywords":["TODO","DONE"],"priorities":["A","C"],"preamble":{"events":[],"origins":[]},"headings":[]}],
  "warnings":[]
}
```

- `id` is an opaque request string, `key` a unique host source key. `text` is the exact normalized input described below. `settings` overrides the defaults. No paths, aliases, templates or executable expressions are required on the wire.
- Each heading is `{parentIndex, fields, origins}` in file order. `parentIndex` is null or a preceding zero-based index. Use the record fields below **before** adding host fields `parentId`, `outlinePath`, `order`, event IDs, slots and numeric duration results. The reader supplies raw tokens, explicit normalized components and native metadata. Each wire origin is `{path, ranges, derived?, locator?}`. Paths address `fields` and ranges are absolute normalized character pairs. Use an owner heading index or `"file"` for inherited locators. Preamble events use the same structure and paths relative to `preamble`. Host validates ancestry, source order and text slices, translates owners, adds generated fields and origins, and removes wire-only members.
- Use JSON objects for maps and arrays for sequences at every depth. Strip text properties. Never serialize the cyclic Org tree, intern source keys as protocol symbols, stringify structured objects or infer dates from arbitrary strings. Use native `json-parse-string` and `json-serialize` with hash tables, vectors and distinct null and false sentinels. A batch stdin/stdout probe round-tripped nested arrays, objects, empty containers, false, null, multiline text and non-BMP characters. In TypeScript use `parseDocument` on replies to reject duplicate keys. Preserve arbitrary nested JSON within declared data fields and locators under engine limits.
- A fatal error on a nonempty source could return `{"v":1,"id":"r8","ok":false,"error":{"code":"ORG_PARSE","key":"a","range":[0,4],"message":"Inconsistent parser bounds"}}`. Use the same diagnostic shape for warnings. Map optional ranges to bytes before reporting. Include field path or record identity when known. Keep adapter diagnostics separate from engine warnings.
- Reject an unknown version or operation, mismatched request ID, missing, repeated or reordered source, invalid JSON or shape, non-finite or unsafe number, invalid range, unknown parent, failed byte check or stray stdout. Reject the entire read on fatal input, backend, transport or limit errors. No partial projection. On timeout or cancellation terminate the process and discard its output. Proposed initial host limits are 16 MiB of original input per batch, 128 MiB reply, 30 seconds and 100,000 slots per batch. Make limits explicit and test with small overrides. Count inclusive range lengths before allocating. These guards are independent of the engine's row budget.

## From source bytes to records

**One file, one snapshot.** Return exactly `{adapter:"org", key, revision, records}` per source to the engine. Resolve path aliases to one canonical local file and assign a stable host key, defaulting to a digest of its canonical path when no explicit key is supplied. Do not assume continuity across renames. Keep logical names in the host's source map. A repeated key must agree on input and settings. Preserve the [engine's alias checks](../README.org#public-api) across `from` and `append`. Never merge files into one record namespace.

Compute an opaque revision from a digest of the original bytes and a deterministic encoding of the complete effective profile, decoding policy, schema and backend versions. For example use host SHA-256 of a JSON tuple containing the byte digest and these values, with recursively sorted object keys and ordered arrays. Include every interpretation input, exclude request IDs, aliases, process state and wall time. A change from LF to CRLF changes the revision even if the fields compare equal. Keep raw bytes, revision inputs and the preamble with the host. A heading-free file has zero records.

**Coordinate rule.** Accept strictly valid UTF-8, optional leading BOM, LF and CRLF including mixtures, with or without a final newline. Reject unsupported encodings and lone CR for v1. Strip the BOM and turn each CRLF into one LF for Emacs. Do no other normalization. During decoding build a boundary map from each Unicode scalar boundary in this text to the original zero-based byte boundary. Boundary zero follows any BOM, LF consumes its original one or two bytes, and the final boundary equals original length. Use code points, never JavaScript UTF-16 indices. For a full buffer Emacs position `p`, send `p − 1`. Map both ends of each half-open range through the same table. Internal Emacs bytes can differ from disk bytes. Slice the original input and verify against the normalized text, including repeated equal tokens. Fail closed on an unmappable required span.

**Identity.** Emit one record `{id,fields,origins}` per native headline in preorder, including archived and commented headings. Use a nonempty local drawer `ID` only. Serialize the tuple `["id",orgId]` as the local ID string, or `["at",revision,headingStartByte]` when absent. Leave `CUSTOM_ID` as a local property. Never generate or persist an Org ID. Diagnose empty ID as missing, reject multiple ID declarations on one heading or duplicate IDs within one source. Equal IDs in different files remain distinct by `[adapter,key,id]`. Warn of ambiguous unqualified IDs across files and never auto-resolve them. Scanning the same source through another alias adds no ambiguity. The fallback has no cross-revision guarantee.

### Normalized fields

Collections are ordered and present even when empty. Omit absent optional scalar fields so `get` yields Missing. Preserve written empty strings, false and explicit null. Keep source text in the decoded form above. The raw byte slices remain authoritative.

| `fields` path | Value and ownership |
|---|---|
| `order`, `level`, `parentId`, `outlinePath` | Zero-based file order, positive native star level, qualified-within-file parent ID or null, and ancestor titles from root to parent. The top level has `[]`. Skipped levels create no fictitious ancestors. Drill this path to place a leaf under its ancestors. Titles never identify records. |
| `headingLine`, `title`, `orgId?`, `commented`, `archived` | Full line without terminator, native headline `:raw-value` with inline Org markup retained, existing ID, and effective subtree flags. Track contributing COMMENT and archive tokens. |
| `todo?`, `todoType?`, `priority?`, `effectivePriority` | Written keyword and native `todo` or `done` classification. Written priority string without brackets and effective priority string including the configured default. No faces or icons. |
| `localTags`, `tags` | Literal local tag names in written order including duplicates. `tags` is the effective `org-get-tags` result in native order. Map each to its supplier, including file tags. With inheritance enabled, use the most local surviving spelling and last matching occurrence per native deduplication. Disabling inheritance preserves local repetitions. Expand `localTags` for a census of written tokens. |
| `propertyEntries`, `localProperties`, `inheritedProperties`, `properties` | Ordered local drawer entries `{name,rawName,append,value}` retaining duplicate declarations and `+`. Uppercase base names key the maps. Local values combine local contributions, inherited values give the eligible ancestor/file fallback **before** local overrides, and `properties` gives the effective result. Keep property values as strings. Avoid collisions with computed Org special fields. |
| `file` | Small source context `{key,tags,properties}` with file tag declarations and native keyword property map, independent of whether inheritance is enabled. Keep preamble text and events once per file. These events are available to the host only in v1. |
| `sectionText`, `body`, `drawers` | `sectionText` runs from just after the heading line through the byte before the next headline of **any** level or EOF. `body` concatenates its original slices outside planning lines and drawers, preserving blank lines without trimming. `drawers` contains each local property or ordinary drawer as `{name,raw,content}` in order, including LOGBOOK. Use delimiter lines through the closing line, excluding following blank lines. No children's text. |
| `events` | Source-ordered temporal objects below. No automatically chosen date, flattened string set, inherited parent events or second copy of clocks. |

Use `org-element` headline, section, drawer, property-drawer and node-property structure. Restrict token matching to the owning field. Read ordinary properties through `org-entry-get` with local or `'selective` inheritance and literal-nil enabled. For inherited fallback use the parent's effective result for eligible names or the file value at the root. Trace contributing declarations along the chain, including additive values. Keep `"nil"` literal, `""` empty and absence distinct. Warn on duplicate ordinary base declarations, retain all entries and use the pinned native result. Preserve special-name declarations in `propertyEntries` without querying synthetic Org values as ordinary properties. Exclude ID and CUSTOM_ID from inheritance. Record the supplying owner and spans for inherited/defaulted results, even when outside the child's section. A settings-only default has no source span.

### Origins

Use only the existing `Origin` keys `path`, `spans`, `objectId`, `derived` and `locator`. Each path addresses an existing value under `fields` exactly once. Use `[]` for the direct entry including its heading. In its locator also retain the full subtree span through the next same-or-shallower headline or EOF. Give heading components, path segments, tag tokens, property declarations and values, body pieces, drawers, temporal objects and components their own paths. A normalized or composite field can have several contributing spans. Put owner IDs, role and links to underlying objects in the JSON locator. Derive optional line/column display from the retained bytes.

Use record-scoped, type-tagged object IDs serialized as JSON tuples for events, tokens and slots. For example the event ID is `["event",revision,firstTokenStartByte,lastTokenEndByte]` serialized as a string. Set `events[i].id` and that event origin's `objectId` to the same string. Token IDs use `["token",revision,startByte,endByte]` and slot IDs use `["slot",eventId,slotIndex]`. Other objects can use the engine's field/index path fallback. Distinct roles and equal tokens at different offsets stay separate. Re-expanding one event under different tags reuses its identity. The engine attaches the exact origin of a selected array element. For deeper fields, look up the full path in the retained record, without relying on automatic propagation of a parent's spans.

## Temporal contract

**Keep three different units.** A token is one bracketed source expression. An event holds the token or related pair and its context. A slot is a calendar date available for expansion. A two-ended clock has two tokens, one event and one start slot. A three-day trip has two tokens, one event and three slots. Expanding tokens instead of slots answers a different question.

### Native findings and extraction rules

The following checks used only isolated synthetic buffers on the profile above. Relevant installed definitions are `org-element.el`, `org-element-clock-parser` (2007–2039), `org-element-planning-parser` (2632–2665) and `org-element-timestamp-parser` (3920–4021).

| Observed in the probes | Required handling |
|---|---|
| On [D](BEHAVIOR.md#d-time-and-provenance), `org-element-map` over `timestamp` yielded five ordinary objects. The three planning values were properties of `planning`. The two clocks each held a range in `:value`. A repeated SCHEDULED on one planning line left only the last in `:scheduled`. | Walk native structures once, including title objects and the heading's own section. Inspect planning and clock properties explicitly. Enumerate every keyword on each recognized planning line with Org's planning matcher and native timestamp parser bounded to that line. Preserve repetitions with a diagnostic. Never count the headline's cached planning properties again. |
| A title, table cell, ordinary drawer and log list item exposed timestamp objects. `:CREATED:` and `#+DATE:` values did not. Verbatim and source block examples produced none. | Supplement with bounded native timestamp parsing of property values and textual keyword values, including DATE and captions. Retain their property or keyword context. Keep pre-heading events once in file metadata. Preserve literal code, verbatim, comments and example content as text, without promoting date-shaped examples to appointments. |
| A state log yielded an ordinary inactive timestamp. A pair without `=>` yielded `:status running`. | Recognize the standard `- State "DONE" from "TODO" [stamp]` list-item header, allowing whitespace and an empty previous state. Classify only its transition stamp. Retain later note timestamps independently. For custom or ambiguous log text keep native tokens and context, warn on unclassified state-like entries. Check clock endpoints independently of status. |
| `:end` included trailing spaces. A single `09:00-10:00` expression and a two-token range both parsed as `active-range`. A date-only second endpoint could inherit the first endpoint's hour in the combined parse. | Verify `:raw-value` at `:begin` and use its character length for the exact end. Separate complete bracketed tokens only at the intervening range separator. Reparse endpoints individually within their bounds. Preserve absent times. Never split on a bare `--` inside brackets. |
| `+1w/2w --2d` supplied a weekly repeater and a first-only warning. The extra interval remained in raw text. A pair with two repeater cookies exposed only one repeater via the combined object. A February 31 token parsed structurally. | Retain all cookies per token, including suffixes and their spans. Validate civil components independently before generating slots. Preserve unsupported forms with explicit diagnostics. Never use a normalizing date constructor to silently roll into March. |

Merge multiple observations of the **same source span** under the most specific native owner. Assert that each token is owned once. Reject unexplained overlap or ambiguous locations. Preserve malformed candidates in the owning raw text with a located warning. A recognizable but invalid date remains a token with a diagnostic and no fabricated day. For a valid timestamp whose role is uncertain, preserve it as an ordinary event with its context. Do not lose further timestamps on the same line. A diary expression such as `<%%(diary-float t 1 1)>` is an opaque token, never evaluated.

### Event fields and derivation

| Field | Contract |
|---|---|
| `kind` | `scheduled`, `deadline` or `closed` for planning, `clock`, `state`, `property`, `keyword` or `diary` for special contexts. For ordinary timestamps use `active`, `range` for active ranges and `history` for inactive points or ranges, matching the [memory example](../examples/notes.json). Retain independent activity and form even for special roles. |
| `context`, `form`, `raw` | Context object with `place` (title, planning, body, drawer, property, keyword or preamble) and applicable drawer name, property key, keyword or log role. Form is `point`, `timeRange` (one token), `pair` (two tokens) or `diary`. Raw is the original timestamp expression including delimiters and any intervening separator. |
| `tokens[]` | In source order. Each has `raw`, `active` (angle versus square), optional validated `day` (`YYYY-MM-DD`), `time` and inline `endTime` (`HH:MM`), and `cookies[]`. Record exact paths for full tokens, date, each written time and cookie. Preserve weekday spelling in raw text. Absent time is distinct from midnight. |
| `tokens[].cookies[]` | Store `raw`, `marker`, integer `value` and `unit` (`h,d,w,m,y`), plus optional `maximum` with value and unit for a slash suffix. `+`, `++`, `.+` mean cumulate, catch-up and restart. `-` applies to all and `--` to the first. A schedule uses delay semantics, a deadline uses warning semantics. Unknown suffixes stay in raw with a warning. |
| `state?`, `clock?`, `minutes?` | State has `from` and `to`. Clock retains `nativeStatus`, optional `durationRaw`, optional `reportedMinutes`, optional `wallMinutes` and `basis` as described below. Only clock events have `minutes`. |
| `slots[]` | Each slot has `day` and optional `time`. Points and inline time ranges have one start slot. Valid non-clock date pairs include both endpoint days and every Gregorian day between, once per day. The first uses the written start time. A distinct last day uses its own written time if present. Intermediate days have no time. Preserve both times on the tokens even with just one slot. |

Use floating civil time. No conversion to the machine's zone, implicit midnight, current date, warning expansion or recurrence generation. A repeater has only its stored base occurrence in this milestone. A reversed date pair, invalid date or unevaluated diary gets no calendar slots and a warning. Keep an ambiguous backwards inline time range on its written day with a warning, without inventing another day. A slot attributable to one token points to that token. Mark generated intermediate days `derived:true` with both endpoint spans and a locator containing the event ID. Keep all slots independently identifiable. A template can also expand `b.event.tokens` to see both physical endpoints of a same-day pair.

For example, D's trip has this shape after host normalization. The example abbreviates the serialized ID as R. Origins live beside the record's fields.

```json
{
  "id":"R", "kind":"range", "form":"pair", "context":{"place":"body"},
  "raw":"<2025-01-07 Tue>--<2025-01-09 Thu>",
  "tokens":[
    {"raw":"<2025-01-07 Tue>","active":true,"day":"2025-01-07","cookies":[]},
    {"raw":"<2025-01-09 Thu>","active":true,"day":"2025-01-09","cookies":[]}
  ],
  "slots":[{"day":"2025-01-07"},{"day":"2025-01-08"},{"day":"2025-01-09"}]
}
```

**Clock policy.** Always use one slot for a valid clock start, including an open clock or an interval crossing midnight. Parse a written `H:MM` total into integer minutes. For a complete valid pair, separately compute civil minute difference from the two dates and times. Prefer the written duration (`basis:"reported"`) and warn on disagreement. With no recorded total, use the nonnegative civil difference (`basis:"civil"`) and flag that inference. This fallback does not account for DST. For open, invalid, reversed or malformed clocks, retain the evidence, set `minutes:null` and `basis:"unknown"`, and diagnose the reason. Never consult “now”. A true zero stays zero. Attribute a reported total to its duration token and a computed value to both endpoints with `derived:true`. Null is skipped by `sum`, so test the number of unresolved clocks separately.

### From a stored date to a view

Run the following **existing v1 template language** against the adapter result. This complete template uses the test catalog's `include@1` from [time.test.mjs](../test/time.test.mjs), accepting scheduled, deadline, active and range. The inclusion policy belongs to this template. A DONE heading is still eligible.

```json
{
  "version":1, "id":"dates", "from":["notes"],
  "root":{
    "id":"flat",
    "steps":[
      {"id":"events","expand":["get","r","events"],"as":"event"},
      {"id":"show","where":["call","include@1",["get","b","event","kind"]]},
      {"id":"slots","expand":["get","b","event","slots"],"as":"slot"}
    ],
    "sort":[[["get","b","slot","day"],"asc"],[["get","b","slot","time"],"asc"]],
    "format":["call","concat@1",["get","b","slot","day"],
      ["if",["call","missing@1",["get","b","slot","time"]],"",
        ["call","concat@1"," ",["get","b","slot","time"]]],
      " ",["get","r","title"]]
  }
}
```

A `where` on `r.todo` before the first expansion acts on the whole heading. After `slots`, filtering `b.slot.day` for `2025-01-08` selects only the intermediate trip day. To build the calendar, add a compute step using the same test catalog's `year@1`, `month@1` and `day@1` on `b.slot.day`. Nest ascending numeric groups on these computed fields, label the month separately and keep the selected time in the inherited format. To count elapsed time, expand events, select clocks and expand tags, then sum by `["object","event"]` at the common scope. No date field on a heading can stand in for those bindings.

## Executable acceptance plan

Run `npm run test:org` for the [integration suite](../test/org) with the Node test runner and real isolated Emacs. The core tests remain runnable without Emacs. Capture input bytes, read through the actual JSON channel, validate and deep-freeze snapshots, call `project`, inspect leaves and summaries, repeat with a fresh process and require equal results. Assert unchanged input bytes, no added IDs, backups, lock files or writes to Org registries. Use separately constructed fixture variants, never edits to a source.

### D · Dates, clocks and identity

Use the [exact D block](BEHAVIOR.md#d-time-and-provenance) as UTF-8 with LF and a final newline (425 bytes). Expect one heading, 10 events, 13 physical tokens, 12 slots. In **file order** the event labels from [the example](TEMPLATE-SEMANTICS.md#structured-timestamps-flat-and-grouped) are C, S, D, K, L, M, E, V, H, R. These mnemonic letters are test labels only. The hand-built memory fixture arranges its events differently. Its indices and artificial spans are not the Org file's offsets.

- Run the template above. Assert eight depth-one leaves in January 2025 on `01, 02, 04 09:00, 04 17:00, 05, 07, 08, 09`, each followed by Inspect. Removing the filter yields 12. Expanding tokens instead of slots without filtering yields 13. Grouping gives one year, one month, seven days, two occurrences and one record on 04.
- The evening leaf binds indices `[6,0]`. The event token is `[314,336)` and its `17:00` is `[330,335)`. Day 08 binds `[9,1]`. Its origin at `["events",9,"slots",1]` is derived with spans `[[390,406],[408,424]]`. Slicing gives the 07 and 09 tokens. There is no written January 8 token. Verify record, revision, object keys and both bindings after sorting.
- In independent variants give the evening token the same time as the morning and require two distinct targets in source order. Shorten the trip to 08 and require only day 09 to disappear from the calendar. Compare by semantic selection across revisions, never by fallback ID.
- Add `:work:review:` to the heading in a separate fixture. Feed it as `notes` to [clocks.json](../examples/clocks.json) unchanged. Expect 30 and 60 minutes, four leaves, one record, two clock objects, 180 displayed and 90 elapsed. Each tag has 90. Reverse the two expansion axes with the clock predicate after event binding and require the same totals.

### Temporal edges

With a final newline, expect **11 events, 13 tokens and 12 slots**. The log contains one state transition and two clocks. Check the title, CREATED property and later note separately.

```org
* TODO Head <2025-01-01 Wed>
SCHEDULED: <2025-01-01 Wed +1w --2d> DEADLINE: <2025-01-10 Fri -2d>
:PROPERTIES:
:CREATED: [2024-12-31 Tue]
:END:
:LOGBOOK:
- State "DONE"       from "TODO"       [2025-01-04 Sat 18:00]
CLOCK: [2025-01-14 Tue 10:00]
CLOCK: [2025-01-15 Wed 10:00]--[2025-01-15 Wed 10:30]
:END:
<2025-01-06 Mon 09:00-10:00 +1w/2w --2d>
<2025-01-07 Tue 19:00 ++2d>--<2025-01-08 Wed 20:00 .+1w -3d>
[2025-01-05 Sun 11:00-11:30]
Note [2025-01-09 Thu]
```

- Assert state TODO → DONE at 18:00, one open clock with null minutes, one inferred 30-minute clock and both inline ranges with one slot apiece. Verify all cookie markers and units on their own tokens, including the slash suffix. The scheduled delay yields no additional token. Generate no reminder or future repeat dates.
- Independently test two SCHEDULED keywords on a planning line (both retained with warning), date-only second endpoint (no inherited hour), a same-day two-token pair (one slot), a leap-day range 2024-02-28 through 03-01 (three days), and an overnight 23:50–00:10 clock (20 minutes, one slot). Supply `=> 0:25` on that clock and require reported 25, civil 20 and a warning.
- February 31, a backwards pair and a diary expression retain tokens and produce warnings and zero slots. Include timestamps in a preamble, table, custom drawer, child heading and source block. Require correct ownership, no accidental parent events and no event from the literal block.

### Hierarchy and settings

```org
#+TITLE: Fixture
#+TODO: NEXT(n) WAIT(w) | CLOSED(c)
#+FILETAGS: :all:shared:
#+PROPERTY: TEAM Core
#+PROPERTY: OWNER Root
* NEXT [#A] Project :shared:work:secret:
:PROPERTIES:
:ID: A
:OWNER: Ada
:CODE: q
:CODE+: r
:END:
Parent α
*** WAIT Child :work:blue:blue:
:PROPERTIES:
:EMPTY:
:END:
Child β
*** CLOSED Stop
:PROPERTIES:
:OWNER: nil
:END:
```

- Use `inheritProperties:["OWNER","TEAM","CODE"]` and `excludeTags:["secret"]`. Expect Project, Child, Stop in order with levels 1,3,3. Both children have Project's ID as parent and `["Project"]` as path. Drill the path and require both children under Project and the parent as a root terminal. Parent body is exactly `"Parent α\n"`. The property drawer is present independently.
- Assert NEXT and WAIT are open, CLOSED done. Project has written A. Child has no priority cookie and effective B. Child has local tags `[work,blue,blue]` and effective `[all,shared,work,blue]`. Require three local tag selections with two distinct blue positions. Effective TEAM, OWNER, CODE and EMPTY are `"Core"`, `"Ada"`, `"q r"` and `""`. Trace their file, parent and local spans. Stop's local `"nil"` overrides Ada.
- Disable inheritance in a second read. Child has only its three local tag tokens and loses the inherited properties. Check that this changes its source revision. Read a second file lacking file options in the same batch to prove settings and TODO vocabulary do not leak.

### Files, coordinates and failure boundaries

- Use [E](BEHAVIOR.md#e-two-files-one-edit) with A and B. Project independent tag and Open siblings, expecting blue [A,B], red [A,B], Open [A,B]. With ID A in both files, still get six leaves from two records plus the ambiguity diagnostic. With IDs removed, identical inputs repeat deterministically, adding a prefix to a fresh A changes only A's revision and fallback IDs. Reject in-file duplicates. Test identical aliases in separate branches, conflicting settings on one source and an old-revision lookup.
- Use UTF-8 `"* α😀\r\nX <2025-01-04 Sat 17:00>  Q"` without final newline. The normalized buffer token starts at Emacs position 8. Require original byte spans `[12,34)` and `[28,33)` for the token and time. Exclude both trailing spaces. With BOM add three to each boundary. Test mixed line endings and invalid UTF-8 separately.
- Verify nested transport values including `[null,false,[],{},{"items":[1,"α😀"]}]`, empty files, cancellation, oversize ranges, malformed replies, repeated keys and unexpected process death. Require located diagnostics where possible and no partial result. Include inert file-local eval and Babel sentinels, a guarded SETUPFILE reference and a second file in the same request. Assert zero executions or external reads and deterministic failure for forbidden setup.

## Implementation notes

- [The reader](../src/org/reader.el) emits native data in physical order. [The Node host](../src/org/wire.ts) reads only caller-specified files and sends normalized text. It uses a private working directory and home, discards stderr and accepts one framed result. Its time limit covers the child process. Reply size is enforced while reading stdout. The two extra v1 success fields `parseMs` and `readerMs` are measurements excluded from revision identity, snapshots and metadata.
- [Normalization](../src/org/normalize.ts) validates field paths, owners, original byte slices and temporal bounds, then derives civil slots and attaches origins. The host keeps original bytes private. File-local revisions include the raw byte digest, normalized settings and parser versions. Reading again always makes a fresh batch. An unsaved editor buffer is outside this contract.
- [The workflow fixture](../examples/org/workflow.json) permits a shared DONE state across three sequences. CATEGORY uses explicit drawer and file declarations under the inheritance setting. This avoids synthesizing a category from a temporary buffer name. The DEADLINE heading's keyword and planning token have separate paths and spans.
- The profile accepts simple data-only settings, single-character priority triples, and native file directives. Standard state lines are recognized in ordinary logs and drawers. Nonstandard text retains parsed stamps. Unknown cookie syntax retains raw text with a diagnostic. Malformed clock totals keep their source evidence, civil calculation when available and unknown aggregate minutes. Leap days use Gregorian calendar arithmetic. Civil minutes cannot infer DST changes.
- The reader deliberately rejects lines matching a SETUPFILE directive before mode initialization, even in a literal example. Use a trusted Emacs installation. A private process and disabled document actions do not provide OS-level sandboxing. No claim is made about other Emacs builds until tested. The host accepts UTF-8 with LF or CRLF only. ID-less headings and temporal object IDs have revision-local identity.

Stop at read-only snapshots, origin lookup against retained data and full projections. Agenda recurrence and completion behavior from [D](BEHAVIOR.md#repetition-is-separate-from-display), live buffers, edits and undo from [E](BEHAVIOR.md#e-two-files-one-edit), synchronization, persistent storage and UI remain outside this milestone.

### End-to-end measurements

Run `npm run bench:org` to reproduce one pass. On this Linux host with Node 26.15.0, Emacs 29.4.50 and Org 9.6.15, each sample launched a fresh process and read a generated UTF-8 file with one TODO, two tags, one scheduled date and a short Unicode body per heading. The view expands events and slots, sorts by day and formats the title. Each run checked the heading and leaf counts. File generation, compilation, printing and assertions are outside the timed interval. The benchmark allows 180 seconds for the child. The normal limit is 30 seconds.

Median milliseconds across three passes, rounded independently.

| Headings | Read and decode | Org parse | Emacs setup and extraction | Process and transport | JSON decode and key checks | Normalize and freeze | Projection | Total | Total range |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 4.0 | 13.7 | 435.0 | 228.0 | 8.6 | 14.7 | 18.6 | 733.0 | 720–755 |
| 1,000 | 4.9 | 160.5 | 830.2 | 301.1 | 86.7 | 94.8 | 129.8 | 1,604.7 | 1,596–1,651 |
| 10,000 | 29.6 | 1,434.6 | 6,202.7 | 6,643.8 | 491.4 | 731.4 | 1,035.2 | 16,578.1 | 16,519–16,635 |

Org parse measures only `org-element-parse-buffer`. Emacs setup and extraction include mode initialization, tree traversal and creation of structured objects. Process and transport is the remaining wall time around that Emacs work, including startup, JSON serialization, pipes and cleanup. It cannot isolate pipe throughput. At 10,000 headings, 628,890 input bytes produced about 16.95 MB of JSON. A second template on retained snapshots pays only its own projection cost. These figures describe this workload. More clocks, nested properties, long ranges or extra expansion axes change the work and can hit independent limits.
