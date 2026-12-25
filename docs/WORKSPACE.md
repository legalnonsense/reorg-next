# Milestone 3 · Interactive workspace

[Milestone 6](DAILY.md) adds a daily dashboard, capture, file and status filters, and direct Org actions to this workspace. The dashboard is an editable native template. Filtering retains the original projection row indices. The same entry provider and saved history handle both full edits and quick actions.

**Approved design.** Serve one compiled web application from a local Node process. Open it in Firefox. Evaluate on retained snapshots in a Node worker. Keep navigation, folding, selection and editing local to the window. A template change can start a projection. Browsing and template evaluation reuse the loaded sources. [Milestone 5](ORG-EDITING.md) additionally starts isolated Emacs for explicit Org draft checks, new entries and changes to authorized files. See [Milestone 3D.4](NATIVE-WORKSPACE.md) for native editing, interactive views and the Firefox measurements. [Milestone 4](BUILDER.md) adds a synchronized visual editor for native views.

The product surface is the outline. The user can work with just that outline, compare an occurrence with its source, or change the template beside the same view. The [execution model](TEMPLATE-SEMANTICS.md#execution-order), [identity model](ARCHITECTURE.md#identity-and-immutable-data) and [read-only snapshot contract](ORG-ADAPTER.md#implementation-notes) stand. No engine or adapter changes are prerequisites.

## Two arrangements of one workspace

Working layout on a wide display, with both optional panes open. This example uses the [calendar projection](../test/org/time.test.mjs). The right pane can follow a particular field of the selection.

```text
[Calendar ▾]   [Sources 3]                            [Inspect] [Source] [Edit F2] [Commands]
Outline                              │ Occurrence                  │ Source   notes   read only
▾ 2025                               │ Inspect                     │ * DONE Inspect
  ▾ 1                                │ notes · event-1             │   …
    ▸ 1                              │ Bindings                    │ Morning <2025-01-04 Sat 09:00>
    ▸ 2                              │   event [6] active          │ Evening <2025-01-04 Sat 17:00>
    ▾ 4                              │   slot  [0] 17:00           │                         ^^^^^
        2025-01-04 09:00 Inspect     │ Computed  year 2025         │
      > 2025-01-04 17:00 Inspect     │   month 1  day 4            │ time   bytes [330,335)
    ▸ 5                              │ Groups    2025 / 1 / 4      │ [Entry] [File] [Targets]
    …                                │   n 2  records 1            │
                                     │ ▸ Original record           │
                                     │ ▸ History and origins       │
8 occurrences    3 files loaded      │                             │                Ready
```

Configuration layout. The draft has an invalid expression. The selection belongs to the last successful version. The cursor stays in the editor.

```text
[Catalog ▾] *     [Run] [Save] [Revert]                   [Work F2] [Commands]
Template JSON                             │ Preview   stale · last valid draft 7
 9      "format": ["get","oops","title"]  │   x/Map
                  ^^^^^^^^^^^^^^^^^^^^^^  │ > y/Atlas
10    }                                   │   y/Map
11  }                                     │
                                          │
Problems  1 error                         │
  root › format    SCOPE · oops.title     │
Draft 8   unsaved      Ln 9               │ 3 occurrences
```

- Start in Work with the last saved choice or first entry, only the outline and a thin command/status strip. The template picker searches names and IDs, shows dirty markers and recent choices, and commits on Enter. Moving through candidates costs no evaluation. A Sources list shows aliases, shared physical sources, revisions, counts, load state and warnings. Opening a source there works even for zero results. Membership in the projection comes from `from` and `append`.
- Use CSS grid with named regions. Inspector and Source open independently to the right at about 28% and 35% of available width. Edit initially splits JSON and preview equally. Problems opens under JSON on failure. Remember sizes, visibility and last focused control separately per mode. Editor, preview, inspector, source and problems can each be hidden or maximized and restored. Keep at least one content pane. Closing a focused pane returns focus to the previous visible pane.
- Start with 22 CSS pixel rows at the default font, scale with font and zoom. Use small indentation, aligned disclosures, visible focus separate from selection, one-line plain text and horizontal scrolling. Reveal the full unmodified text including line breaks on demand. Empty strings still have a selectable row and an accessible fallback name. Never parse labels as HTML. No automatic source badges, grouping, counts in labels or display sorting.
- Splitters support drag, keyboard resize and reset. Clamp pane sizes to readable minima. When these no longer fit, show the focused pane with a pane switcher and restore the split when space returns. Preserve independent scroll positions. At desktop widths let the outline reclaim every hidden pane's space.

## Keyboard contract

All commands are also available through a searchable Commands button reachable by Tab. Show the current binding and disabled reason. Scope single characters to the focused outline, disable them during text entry, composition and dialogs, and provide a switch to turn them off. Leave browser and platform shortcuts alone, including search, location, tab management, reload and browser Save. Fallback via the button matters on keyboards that intercept function keys. See [Firefox keys](https://support.mozilla.org/en-US/kb/keyboard-shortcuts-perform-firefox-tasks-quickly) and [character shortcut guidance](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html).

| Focus | Default keys | Action |
|---|---|---|
| Workspace | F2 | Toggle Work/Edit. Focus the outline in Work and JSON in Edit. |
| Workspace | F8 | Open Commands. |
| Workspace | Tab, Shift+Tab | Visit chrome, panes and splitters in visual order. One tab stop for the outline. Tab leaves the editor. |
| Picker or dialog | Up/Down, Enter, Escape | Choose, accept or cancel and restore focus. Keep Tab within a modal until closed. |
| Outline | `t`, `[` / `]` | Pick a template, or switch immediately to previous/next library entry in stable order, wrapping. |
| Outline | Up/Down, Home/End, Page Up/Down | Single selection follows focus through displayed rows. Move one row, to an end or one viewport. |
| Outline | Right, Left | Open closed branch or enter first child. Close open branch or move to displayed parent. No wrap. |
| Outline | Space, Shift+Right/Left | Toggle one branch, or open/close its entire subtree including remembered descendants. |
| Outline | `+` / `-`, `*` | Open/close all, or open sibling branches one level. |
| Outline | `/`, Enter, Escape | Find by displayed text, advance through matches, dismiss. Search folded rows too and reveal only the chosen path. |
| Outline | Enter outside find, `i`, `s`, `f` | Inspect selection, toggle inspector, toggle source, open Sources. Opening a pane focuses it. |
| Details | Arrows, Enter, Escape | Navigate disclosure trees or target list, follow a located value to Source, return to invoking control. Source text supports keyboard scrolling, selection and copy. |
| JSON | Ctrl+Enter, Ctrl+Shift+Enter | Run now, save validated draft. Keep ordinary editing and undo/redo local. |
| JSON or Problems | F4, Shift+F4 | Next/previous diagnostic, reveal and select its range if available. |
| Splitter | Axis arrows, Shift+arrows, Home/End, Enter | Resize 8 or 40 pixels, move to bounds, collapse/restore adjacent pane. Retain a restore command when hidden. |

The command menu also covers focus by pane, maximize/restore, reset layout, reload sources, pause/resume preview, cancel, retry, save as, revert, show full text and shortcut help. Escape dismisses the innermost popup first. A mode change never implies save, revert or source reload. Restore editor cursor, selection, undo history and scroll on return. Pointer disclosure and keyboard actions use the same state transitions.

Use a labelled single-select [ARIA tree](https://www.w3.org/WAI/ARIA/apg/patterns/treeview/) with `aria-activedescendant` on the tree and `aria-selected` on items. Set `aria-expanded` only on parents. Set level, sibling position and set size from the complete displayed hierarchy before folding and windowing. Retain actual treeitem/group ownership for mounted paths. Pin the active item and required ancestors even during pointer scrolling. Mount the next active row before changing the reference. If the tree has focus, keep it there during replacement. Empty results have a named focusable container with no dangling reference. Use labelled [separators](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/) with orientation, controlled pane, current value and bounds. Announce completed loads, stale results and errors politely, without reading the outline on each keystroke.

## Rendering and process boundaries

Use strict TypeScript, [Svelte 5](https://svelte.dev/docs/svelte/overview) components and Vite to build static assets. Small components for the shell and rendered rows, browser-native buttons and dialogs, CSS grid and one explicit workspace state reducer suffice. Keep large row arrays immutable and outside deep reactive proxies. A compiler and a new component syntax are the cost. [React](https://react.dev/learn/render-and-commit) is also workable but adds little here given explicit windowing and a separate editor. Handwritten DOM saves the build dependency at the cost of manually coordinating focus, dialogs and pane lifetimes. Avoid a router, global store library, general tree widget and application server framework.

Embed [CodeMirror 6](https://codemirror.net/docs/ref/) with JSON syntax, line numbers, folding, diagnostics, search and undo. A textarea is cheaper until ranges, navigation and preserving editor state across switches are required. Lazy-load the editor locally. No network assets or runtime template compilation.

```text
Firefox
  Command bar / picker / Sources       JSON editor ↔ Problems
                 ↘                        ↙
              Workspace state and commands
                 ↙            ↓             ↘
      Outline viewport    Inspector       Source pane
                    ↕ typed workspace client
           same-origin HTTP, versioned JSON
                    ↕
Node coordinator ─ session, request order, template library, preferences
    │                              │
    ├─ source worker               └─ projection worker
    │    readOrg → retained batch       parseDocument → project
    │    or other snapshot provider     → logical tree + compact row index
    │    revision-aware lookup          → details by view and row
    │           └── snapshot data once per generation ──↗
    └─ source detail routes join a verified selection to its provider
```

- The local launcher names a workspace, approved source aliases and settings, a template library and a trusted function/parameter profile. Load all approved Org files in **one** [`readOrg`](../src/org/index.ts) call. Keep the batch, warnings, metadata and lookup closure in the source worker. Multiple aliases of one source share the snapshot. Pass the alias map unchanged to the engine for its existing duplicate-source rules. Support an in-memory JSON snapshot provider with no text capability through the same interface. A template can select existing aliases only. An unknown alias is a diagnostic.
- A source generation is an opaque host serial for a complete alias map. Retain adapter, key and revision per alias. Stage an explicit reload in isolation, warn about the current snapshot's age and allow cancel via the adapter signal. Publish only a complete successful generation after the projection worker has received it. On failure keep the old generation usable and show the failure. On success invalidate old jobs, handles and caches, clear old detail highlights and evaluate the latest active draft. Keep old rows only as labelled, detached context until replaced. Offer the saved version if the draft fails. No watcher or automatic reload after a worker failure.
- Connect the workers via a message port. Send the plain snapshots once per generation by structured clone, sharing repeated alias references within that message. Keep the received graph private and read-only. Treat cloning as a copy with a measurable time and memory cost. Rebuild trusted function registrations inside the projection worker. A function like `include@1` in the [Org demo](../org-demo.mjs) is part of a selected catalog, never browser-supplied code.
- Use one long-lived projection worker for [`project`](../src/index.ts). Each evaluation still plans, ingests selected records and rebuilds the complete result. The worker owns full IDs, logical parents and a record index. The main Node loop handles I/O and cancellation even during CPU work. The source worker keeps normalization and large snapshot copies off that loop. A busy projection worker can delay new inspector lookups. Show pending state and prioritize the latest selection between projections. [Node worker threads](https://nodejs.org/api/worker_threads.html) fit this CPU work.
- Running on Firefox's main thread would block typing. A browser worker would need the whole corpus, the function catalog and a second route back to the host for byte locations. Host evaluation keeps those together and suits later desktop packaging. Pay for a compact result transfer and measure it.

### Cost and result size

[Milestone 2 medians](ORG-ADAPTER.md#end-to-end-measurements) in milliseconds on the measured Linux host include a fresh batch and one projection. Projection is included in total.

| Headings | Total | Projection alone |
|---:|---:|---:|
| 100 | 733.0 | 18.6 |
| 1,000 | 1,604.7 | 129.8 |
| 10,000 | 16,578.1 | 1,035.2 |

At 10,000, native parsing cost 1,434.6 ms, Emacs setup/extraction 6,202.7 and process/transport 6,643.8. Show the shell immediately and report loading, projecting and ready as distinct stages. No invented percentage. Snapshot reuse removes the batch cost. Even a warm uncached preview may still take a second before transport and paint.

A separate sizing run on `f29b378` used the 10,000-heading [benchmark generator and template](../test/org/benchmark.mjs) with a temporary `synthetic.org`. Measuring UTF-8 byte lengths of `JSON.stringify` results gave 28,638,606 for snapshots, 34,579,011 for the tree, 10,347,492 for the array of leaf IDs and 118,891 for the array of leaf texts. The input was 628,890 bytes. These are uncompressed sizes for a flat example. The adapter's Emacs reply was about 16.95 MB in the earlier benchmark. None measures browser latency or heap usage.

### Client protocol

Serve built files and a small versioned JSON API from the same origin. Use POST for private data and send errors as structured data with no server stack traces. Start long work with an acknowledgement and opaque job ID. One outstanding long poll per active job obtains progress or completion with a bounded wait and retry by job ID. This supports backpressure and explicit cancellation without permanent sockets. Separate status from result download. Consider push only if external changes become a requirement.

| Operation family | Request | Result |
|---|---|---|
| Open / list | Session bootstrap or authenticated request | Workspace ID, capabilities, generation, source descriptors, library summaries and preferences |
| Load template / save / save as | Entry ID, or validated view and expected saved revision for save | Raw text and revision, new revision/entry or conflict |
| Reload / preview | Current generation, request serial. Preview adds entry, draft version and raw text, parameter values and catalog version | Job ID or exact cached view |
| Wait / result | Job ID, serial, generation | Stage, cancelled, diagnostic or complete view handle, warnings and row table |
| Cancel | Job family and request serial, even before the job ID arrives | Invalidation acknowledged or reload already committed |
| Inspect / source | View handle, row index or view root, request serial, optional detail path or target handle | Logical context, requested structured values or located text and highlights |
| Browse source / preferences | Approved alias, generation, revision and window cursor, or bounded layout settings | Source window or saved preferences |

Every message carries a protocol version and belongs to one authenticated session. Echo correlation fields on success and failure. Opaque handles are scoped to session, generation and owning view. A row index is meaningful only within its view. Reject expired handles explicitly. On eviction request the same draft again if still current. Encode the table in the projection worker and transfer the encoded buffer to the coordinator. No full projection, host filesystem parameters, JavaScript functions or executable settings cross this API. Expose capabilities such as source text and lookup per provider.

## Drafts, validation and scheduling

Keep four kinds of state separate.

| Owner | State and lifetime |
|---|---|
| Host library | Named portable JSON entries, stable library IDs independent of template `id`, saved content revisions. Persist only on explicit save. |
| Host preferences | Workspace-scoped pane sizes, visibility, last saved choice and key preferences. No source text, handles, selections or drafts on disk. |
| Window | One editor state per visited library ID, raw draft, base revision, dirty flag, undo, diagnostics, selection, folds and scroll anchors. Retain across switches within this session. |
| Host workers | Source generation, results and inspection indices. Ephemeral. No database. |

A change updates the raw buffer immediately. Keep invalid and unsaved drafts across switches. Show a dirty marker and warn before discarding or leaving with unsaved changes. A process or window loss can lose unsaved text. Offer copy/export of the draft even on error. Revert reloads the saved revision after explicit discard.

Save and Save As refer to a validated view bound to the exact successful draft text, preserving IDs, notes, array order, formatting and escapes. Retain raw text including line endings separately from normalized editor offsets. Never regenerate JSON from the projection. Serialize writes in one library owner, check the expected revision at commit and replace atomically. Reject conflicts with reload or Save As choices. An uncoordinated external writer racing the final rename is outside this guarantee. Allow one save in flight per entry. Bind it to the captured entry, draft version, text and base revision. If the user types during save, advance the saved base on success and leave later edits dirty. Wait for the outcome before reverting. After a lost acknowledgement, reconcile with the library before retrying.

1. Increment a window-wide intent serial on each edit, switch, cancel, reload **and each new request**, including a retry of unchanged text. Invalidate older results immediately, mark a same-entry preview stale and signal cancellation. A switch may restore that entry's last successful view. Never show another entry's rows under its name.
2. Give immediate local syntax feedback. Wait 180 ms after the last edit and until IME composition ends. Skip automatic evaluation of known broken JSON. Run, Save and picker confirmation bypass the timer. Pausing suppresses automatic previews while typing. Explicit Run and Save still validate the current draft. Send raw JSON to the host for authoritative [duplicate-aware parsing](../src/data.ts) and projection. The engine checks the whole template and evaluates data-dependent errors. There is no separate public semantic validator.
3. Keep one running and at most one newest pending preview. The coordinator rejects out-of-order starts. Cancel by superseded preview serial even if the job acknowledgement is still in flight. Remember the highest invalidated serial so a delayed start cannot revive the work. Source reload has a separate job lifetime. [Aborting a fetch](https://developer.mozilla.org/en-US/docs/Web/API/AbortController/abort) releases the client request. Also send cancellation to the host. Set an atomic flag in a Node-only shared word polled by `options.cancelled`. A worker message alone cannot interrupt synchronous evaluation. Checkpoints occur between operations and during descent. Long copies, sorts and function calls may finish first.
4. Reject stale replies on **both** sides including hits, errors and A→B→A races. Require the current intent, entry, draft version, source generation and evaluation options. Inspector/source requests have an additional selection serial and view handle. Save acknowledgements update their own entry only. A timeout retires the projection worker, expires its handles and restores it from the source worker's retained snapshots. Surface retry. If the source batch itself is lost, request explicit reload. Never automatically launch Emacs for recovery.
5. Publish only complete results. Retain the displayed success until replacement or explicit dismissal. Cache the most recent alternate success within a host memory budget for quick switching. Key by library entry, exact draft text, generation, parameters, function profile and limits. Retag a hit with the new intent. Evict the inactive result first. Keep editor and navigation state independent of that cache. Budget for one staging result and snapshot copies as well. Return explicit resource errors if a complete view cannot fit.

**Reload race.** Allow one staged reload. The coordinator checks its serial, cancellation state and base generation again immediately before committing a generation. The adapter signal alone cannot revoke an already returned batch or interrupt synchronous normalization. A cancel accepted before commit discards the staged result. After commit return the new generation even if the client missed its acknowledgement. A template edit during reload supersedes previews only. Reconcile generation first, then preview the latest draft. If reload fails or is cancelled, resume any pending draft against the retained generation. A late reply from a retired worker cannot commit or evict a newer view.

Show the [engine diagnostic](../src/model.ts) code, message, typed path, node, step, record and binding positions when supplied. Map paths to ranges in the matching draft's JSON syntax tree, retaining decoded property names, array indices and duplicate members. For example `["root","steps",1,"where"]` targets the predicate in the second step. Use UTF-16 editor offsets. Highlight a repeated key by checking duplicates within its object. A duplicate diagnostic may carry only the name. For incomplete or ambiguous locations, select the nearest proven container or show a document-level error. Avoid scraping error strings for offsets. Distinguish template, parameter, source, transport and limit errors. Link source diagnostics to a matching source revision when possible. Warnings such as `UNREACHABLE` accompany usable results. A cancelled job is quiet. Failed drafts leave the previous preview clearly stale, including its inspector, with no partial totals.

## From a projection to a navigable outline

### Two representations

The projection worker walks [buckets and leaves](../src/model.ts) in returned order with an explicit stack. Retain the logical parent chain, including scopes, hidden groups and every prefix of a drill. The leaf's final `groups` map alone cannot reconstruct repeated contexts for the same drill node.

Emit a compact preorder table for the entire foldable outline. Each row has a restoration key, visible parent index (or root), exclusive subtree end, kind and plain `label` or `text`. Row number is implicit. Derive depth and peer counts once. Only `show: true` buckets contribute rows. Promote other descendants to the nearest displayed parent, retaining order. A transparent scope never creates an indentation, tab stop or collapse handle. Never merge adjacent equal labels. Keep empty and hidden summaries accessible via Inspect view even with zero displayed rows. Siblings, deeper drill groups before terminals, hidden-heading sort order and formatted duplicates all come directly from the engine.

Use a fixed-width digest (SHA-256, base64url) of a JSON tuple of kind and opaque engine ID as a compact restoration hint. Include source alias and revision for leaves. Keep the original IDs on the host, avoid decoding their implementation format, and flag any duplicate hint as unusable for matching. Row actions always address the current view handle and index. A digest never authorizes source access. Avoid transferring histories, record fields or duplicated nested structures in this table.

**Counterexample to ID-only restoration.** Change an expansion from `["lit",["red","blue"]]` to `["lit",["blue","red"]]` at the same step. The first leaf can retain its ID, object key and source revision while its selected value changes. The same issue arises for a parameter array. For rows with any binding lacking a source origin, include an evaluation-context digest in the hint. Compute it once from the template with presentation-only edits excluded, parameters, function profile and input generation. Only exclude edits proven irrelevant to selection, such as leaf format. When the digest changes, skip both direct and regrouping matches for such rows. Apply this rule to scroll anchors and neighbors too. A recorded origin on an adapter-derived slot still has its own source revision.

### Virtualization and navigation

- Maintain an ordered vector of exposed row indices plus the inverse index. Scan forward, jumping to subtree end at every folded parent. Rebuild on replacement or folding, never on each arrow key or scroll. Initially open all branches and select the first displayed row. A single fold preserves nested choices. Recursive operations set every descendant branch's state. If a collapse hides the selection, select the collapsing ancestor. A folded subtree remains in the projection and its totals.
- Window the vector using measured fixed row height, one scroll surface, logical spacer height and eight overscan rows each side. Render just that window and the pinned paths. Position by visible rank. Deep levels scroll horizontally without an extra UI depth limit. Recompute row height and anchor after zoom or font changes. Use frame-coalesced scroll updates and indexed jumps for Page, End and search. No RPC on scroll or fold. Fetch details only for the settled selection when a relevant panel is open.
- Prefer a single compact table to lazy child RPCs so recursive open, find, accessibility counts and End work immediately. Table size grows with emitted rows and formatted text. Construction also visits hidden buckets and reads full IDs. Windowing controls DOM cost only. Apply the engine's default 64 combined levels and 100,000 generated rows. Independent siblings can emit many leaves from the same seeds. Separately bound output, transport and worker resources. Start with 150,000 displayed rows before folding, 16 MiB encoded outline, 1 MiB template and 15 seconds per projection, configurable at launch. Reject an over-budget view in full. Limit worker heap as well since the engine builds the tree before output checks. Measure before adding paging or incremental projection.

### Restoring a view

Store state per workspace and **library entry**, including folded group keys, selected key, first visible key and its intra-row pixel offset, horizontal scroll and whether selection was in the viewport. Capture the latest state at replacement time so navigation during computation wins. Preserve the previous logical ancestors of the selection and anchor. Keep bounded recent bookmarks even when a filter temporarily removes a branch.

1. Reconcile surviving folds by group identity, including typed keys and drill prefix. Keep new branches open. Apply folds before resolving visible selection.
2. Match the exact selection within the same entry subject to the context check above. Never match by row number, displayed string, unqualified record ID or structural equality of values. After regrouping, ask the host for a unique match on alias, qualified record, introduction, template route and ordered binding producers, object keys, ordinals and drill depths. The worker retains a bookmark with this tuple for the last settled selection per recent entry. Send the old view and selection index with the preview request and update it if navigation continues during evaluation. If that context expired, skip this fallback. Do not match across sibling routes.
3. On a changed revision, require provider-confirmed durable identity. For Org only an explicit ID qualifies for record continuity. An unexpanded record may follow its unique occurrence in the same branch. An expanded occurrence needs durable selected-object identities too. Never follow a reused array position or a revision-local Org timestamp across reloads. If ambiguous or absent, choose the nearest surviving displayed ancestor, then a surviving neighbor in previous order, then the first row. Mark a fallback as a new selection and clear stale details. Empty result clears selection. If a match is folded away select the closed ancestor.
4. Restore the top row and pixel offset, falling back through ancestors and neighbors and clamping to bounds. If selection had been in view, scroll minimally to keep it in view. Respect deliberate independent scrolling otherwise. Reapply focus only if the outline had it. Refresh details against the new view even for an exact match.

## Inspecting an occurrence and its source

The inspector follows selection, with independent expandable sections. On demand a leaf exposes its full ID, text, source alias, qualified `[adapter,key,id]`, revision, introduction, route, original record, current bindings, computed fields, final groups and logical bucket chain. Join the record by alias **and** qualified key at exactly the leaf revision. Show ordered history with producer node/step, alias, selected value, index, repetition ordinal, object key, drill depth and origin. A drill prefix binding and its last selected segment differ. Show typed group keys, paths, visibility and summaries, including hidden scopes. A selected bucket shows its context and summaries without borrowing a child's record.

Keep arbitrary nested values expandable, with paged child ranges for large collections and copyable paths. Display explicit null, empty string, zero and false distinctly. A missing computed result can be omitted by the engine. Label absent paths as absent, without inventing a value or evaluation trace. Never recompute measures from rendered leaves. In the [45-minute clock example](../test/identity.test.mjs), two tagged appearances show the same selected history object and the scope reports 45 distinct minutes and 90 displayed minutes.

Source follows the deepest located selection by default, falling back to the record entry. Let the user choose any available history origin, record field or contributing target. Pinning a source location suspends following, labels the pinned revision and expires on reload. A group has no implicit source. Offer Browse by alias and an explicit Follow selection command after pinning or browsing. An adapter without this capability still supports full structured inspection.

**Org-specific work stays in the host's source presenter.** It calls the [retained lookup](../src/org/index.ts) with the record, expected revision and exact origin path or object ID. Use `[]` for the direct entry, with next/previous entry and file context in physical order. Supply windowed, read-only text from retained preamble and [normalized sections](../src/org/normalize.ts). Join each `headingLine`, its newline if the line ends before the entry end, and `sectionText` once. This includes drawers and planning. A file without headings still has a preamble. No reading a newer file underneath the selection.

For each original half-open byte span find the owning entry by absolute bounds and check any owner locator. Inherited values can point to an ancestor or the file. Obtain the owner's original entry slice, subtract its start, decode UTF-8 at valid boundaries and normalize CRLF to LF. Count UTF-16 units in the decoded prefixes for browser ranges. Keep the original byte offsets visible. Account for a leading BOM in the absolute offsets, never drop an embedded character. Verify the slices against the displayed text. Highlight every contributing span and offer next/previous target. A derived day can have two endpoints and no literal day in the file. For file-level origins where only normalized preamble context is available, show verified target excerpts with byte ranges separately if exact placement cannot be established. Never search by equal text or guess an inverse for a computed value. Display stale, ambiguous and unavailable results explicitly.

## Localhost and file boundaries

Assume a trusted launcher, local user account, workspace directories, Node installation and Emacs executable. Defend against unrelated web origins, unauthenticated local clients and hostile document text. Loopback alone cannot authenticate a caller. A compromised user account, malicious browser extension or compromised backend is outside this boundary.

1. Bind explicitly to `127.0.0.1` on an OS-assigned port. [Node can otherwise listen on wildcard addresses](https://nodejs.org/api/net.html#serverlisten). Serve only a fixed asset manifest on GET. Require the exact numeric Host and port on every request, including assets, to resist [DNS rebinding](https://vite.dev/config/server-options.html#server-allowedhosts). Reject malformed or repeated authority headers. Ignore proxy forwarding headers. Do not expose the development server.
2. Print the URL and a separate single-use, high-entropy pairing code in the launching terminal. Paste the code once into the local page. Expire it after two minutes and limit failed attempts. Exchange for a random session bearer kept in page memory. One paired window per host initially. Allow fresh pairing from the launcher after refresh, revoking the prior session. No token in URLs, cookies, persistent browser storage, logs or command arguments. Expire on host exit, revocation or idle timeout with advance warning.
3. For every private operation, including pairing, require JSON POST, exact matching Origin including port and a custom application header. Require the bearer after pairing. Reject missing or null Origin and conflicting [fetch metadata](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site). No cross-origin grants, JSONP, mutating GET, arbitrary redirects or generic file endpoints. Authenticate before expensive work, enforce body/response limits and check schemas and session ownership. See [OWASP request defenses](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
4. Use `Cache-Control: no-store` on private responses, `nosniff`, no referrer and a restrictive [Content Security Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy). Default deny, local scripts, connections, fonts and styles only, no frames, framing, objects, base URLs or form submission. Give [editor styles](https://github.com/codemirror/view/blob/main/src/editorview.ts) a per-response nonce. No eval, raw markup rendering, auto-following Org links or fetching embedded content. Log timings, counts and codes only.
5. Only the launcher chooses files and settings. Resolve and validate regular files and pin canonical paths at launch. Recheck on reload and reject symlink redirection, directory escape and conflicts. Pass only the pinned canonical paths to the [reader](../src/org/wire.ts). It resolves paths afresh on every read, so its final no-follow open cannot enforce the launch allowlist. Its read checks and isolated Emacs process remain in force. Require trusted parent directories since path checks cannot eliminate a concurrent malicious local filesystem race. Source access defaults to read-only. Milestone 5 adds a separate per-file opt-in. Editing `from`, changing a label or requesting details cannot extend the allowlist.
6. Keep saved templates and preferences in a separate private directory owned by the host. Library display names are data. Generate opaque filenames, reject links, nonregular entries and overlap with source files, and use private temporary files in that directory. Seed with explicit copies of chosen templates. Never overwrite the imported originals. A stale saved revision or invalid draft cannot replace a good entry. No database, filesystem browsing API, shell or remotely supplied extensions.

## Integration after this milestone

- **Desktop.** Keep the typed workspace client as the sole dependency on host transport. First candidate is Electron if bundling becomes worthwhile. Reuse the Node host, workers and web assets, replace HTTP pairing with narrow validated IPC, keep Node out of the renderer, isolate contexts, sandbox and verify senders per [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security). Cost includes shipping and updating Chromium. [Tauri with a sidecar](https://v2.tauri.app/develop/sidecar/) is a second option if footprint justifies a Rust bridge, [scoped capabilities](https://v2.tauri.app/security/capabilities/), Node packaging and [another browser test matrix](https://v2.tauri.app/reference/webview-versions/). Neither packages Emacs automatically. Keep Firefox as the first tested runtime.
- **Source editing.** Add a separate provider capability for a proposed operation against a qualified record, expected revision and explicit target. Revalidate with the authoritative provider, resolve ambiguity, preserve unrelated bytes and support undo before allowing writes. Rebuild and reconcile affected views on success. A formatted cell or derived span supplies context only. See the [Milestone 5 implementation](ORG-EDITING.md) for this extension.
- **Visual template construction.** Use the same draft transactions, undo, source ranges and preview pipeline. Address nodes and steps by ID, apply minimal JSON edits, preserve opaque subtrees and notes, and leave unsupported expressions editable as text. Suspend structured editing while the draft is invalid. Do not infer the template from the outline. Hidden scopes and empty branches make that lossy. See [portable template semantics](TEMPLATE-SEMANTICS.md#portable-template-and-visual-editing).

## Review against the headless implementation

There is no workspace implementation at `e88e451`. The checks below exercise its prerequisites. **None of the 13 workspace scenarios has passed end to end.**

| Criteria | Evidence from this review | Still unverified |
|---|---|---|
| 1–2 | [Batch test](../test/org/process.test.mjs) counted one invocation across direct and cloned snapshot evaluations. Checked hidden branches, repeated aliases, distinct source keys and the drill prefix totals. | Worker transport, cache hit counts, inspection and folding |
| 3–5 | [Temporal](../test/org/time.test.mjs) and [file](../test/org/files.test.mjs) tests checked ranges, repeated tokens and inherited owners. Reversed Catalog title order and checked the selected leaf ID. | Browser highlights, source navigation and selection |
| 6–7 | [Projection invariants](../test/invariants.test.mjs) checked distinct duplicates, promotion and surviving ancestry. [Derived values](../test/identity.test.mjs) can change at the same position. | All keyboard, focus, assistive technology, scroll and reconciliation behavior |
| 8–9 | Checked malformed JSON, escaped duplicates, scope and collection errors. In a 1,000-row probe cancellation became true during the first format call. All 1,000 calls ran before the engine rejected the result. | Editor ranges, persistence, job ordering, cancellation latency and worker recovery |
| 10–11 | Retained original slices through failed, pre-cancelled and successful reads of temporary data. A second call through a retargeted symlink read the new target. | Atomic publication, host path enforcement, authentication and browser isolation |
| 12–13 | One repeat of the headless benchmark took 727, 1,574 and 16,424 ms total at 100, 1,000 and 10,000 headings. Separately checked order and unique IDs for 100,000 direct leaves, the expansion budget and the depth boundary. | Compact table size, rendering, memory and both p95 targets |

## Executable acceptance criteria

These are test specifications for implementation. Provide a single future `npm run test:workspace` for reducer, host and Firefox checks and `npm run bench:workspace` for timings. Keep `npm test`, `npm run test:org` and `npm run typecheck` green. Use temporary copies, an isolated browser profile, a private library, synthetic inputs and the existing isolated Emacs backend. Drive Firefox by role and accessible name. Use a controllable clock, delayed replies and counters at the source, projection and process boundaries. Assert the following outcomes.

### Projection fidelity and sources

1. **One batch.** Open [a](../examples/org/a.org), [b](../examples/org/b.org) and [notes](../examples/org/dates.org) together. Toggle [Reviews](../examples/org/reviews.json) → [List](../examples/org/list.json) → Reviews. Expect `blue(A,B), red(A,B), Open(Review,Review)` in nine rows, then `a · Review` and `b · Review`, then the original nine. The first and second Review resolve to different files. Count one Emacs process total and two projections with a two-view cache. Repeat after evicting Reviews and require one extra projection only. Switching, typing, errors, changing `from` to an unknown alias, folding, inspecting and browsing add zero Emacs launches.
2. **Branches.** Hide the Reviews tag headings. Expect four top-level leaves `A,B,A,B` followed by Open with two children. Both tag contexts remain inspectable. For the [typed-key fixture](../test/invariants.test.mjs) assert five distinct groups and six leaves with indices `0,1,5,2,3,4` even with identical labels. For the [drill fixture](../test/branches.test.mjs) expect leaves `p,q,r,s` at levels `5,4,3,2`. Inspect p's three segments and prefix counts `3,2,1`. Folding A leaves A and the separate blue/s branch. Reopening one level respects earlier nested folds. Recursive open restores all.
3. **Time.** Register the [test function profile and calendar](../test/org/time.test.mjs). [Flat](../examples/org/flat.json) yields eight sibling leaves in January order `01,02,04 09:00,04 17:00,05,07,08,09`. Calendar has seven day groups. Day 4 has two occurrences and one record. Select the evening leaf. Assert original record `event-1`, history indices `[6,0]`, computed day 4, event `[314,336)` and time `[330,335)`. Day 8 history `[9,1]` highlights both `[390,406)` and `[408,424)` as derived. Equalize both times and confirm distinct selectable origins. Check the 45/90 history totals above after adding and folding a visible parent around that scope.
4. **Source fidelity.** Run the [Unicode/CRLF fixture](../test/org/files.test.mjs). Highlight exactly `17:00` at `[28,33)`, shifted by three bytes with BOM. With the [inheritance fixture](../examples/org/inherit.org) and OWNER inheritance enabled, select the child’s OWNER and reveal Ada in the parent. Verify preamble, multiple drawers, child sections and absence of a final newline in the file view without duplicated text. Repeat the same time twice on one line and verify that choosing the second highlights only the second. Stale lookup cannot jump to an equal token. Compare all source bytes before and after.
5. **Adapter independence.** Open [items](../examples/items.json) with [catalog](../examples/catalog.json) alone. Expect `x/Map, y/Atlas, y/Map`. Inspect record J with two distinct label bindings. Source is unavailable and Emacs count is zero. Reverse title sort. Expect `x/Map, y/Map, y/Atlas` and selection to follow the same y/Map occurrence.

### Interaction and failure

6. **Keyboard only.** Start with all Reviews branches open and the outline focused. Home, Left, Right, Right selects A in blue. End selects the last Review. Press `-` and expect only three headings with Open selected. Find B under red and assert that only red opens. Exercise the picker, find inside a folded branch, Escape, F2 twice, resize, hide, maximize and restore every pane, and invoke Save via Commands without pointer input. Check focus return, independent scroll, preserved editor undo and no tree commands while typing `i[]s`. Test narrow and wide layouts and zoom. Every active descendant exists with correct ancestry and sibling metadata after each action. Supplement automation with a Linux Firefox screen-reader pass for focus, folding and error announcements.
7. **Continuity.** Use 200 groups with two duplicate-looking leaves each. Fold 90, select the second leaf in group 100 and scroll to a partial top row. Reformat, then switch away and back. Check selection identity, fold and offset within one CSS pixel. Hide the group headings and verify promotion of the same leaf. Restore the headings, then filter out only the second leaf in group 100. Its parent must survive and become selected. Repeat with the reordered literal and parameter arrays above and verify a fallback is reported even if it lands at the same position. Remove all rows, restore, then regroup and change source revisions. Test unique durable matches, reused indices, equal IDs in two files and expired detail replies.
8. **Drafts.** Enter broken JSON, duplicate an escaped-equivalent key, mistype the format namespace and expand a scalar field. Expect syntax feedback, `DUPLICATE_KEY`, `SCOPE` at `root.format` and `COLLECTION` with record context respectively. F4 targets the matching text or a proven parent. No partial output, focus theft or save. Repair and run. Verify a warning leaves usable rows. Save, reopen and compare raw text with notes and escapes. Simulate a conflicting writer, Save As, edit during save, switch with an invalid draft and revert. Delay acknowledgement while requesting Revert and simulate a lost response. Verify exact saved revisions, no repeated writes and correct dirty flags.
9. **Races.** Ten valid edits spaced 20 ms apart yield zero jobs 179 ms after the last edit and one at 180 ms. Test IME, immediate Run and explicit cancel. Hold a slow projection, enqueue several more and deliver A→B→A replies out of order, including late errors and detail responses. Cancel before the start acknowledgement, deliver cancel before start, then retry identical text. Assert at most one active job, only the newest pending and only current replies published. Force row, depth, output and timeout failures. Restart the projection worker with the retained batch. No extra Emacs process.
10. **Reload.** Change a temporary file externally. Existing views and source slices stay on the old revision. Explicit reload starts one new batch. Success invalidates prior handles and restores only eligible bookmarks. Fail the second source. Separately cancel during the read and after worker staging but before commit. All three leave the entire old generation usable. Cancel after commit and verify the new generation remains active. Edit during each case and require the newest valid draft against the winning generation without another batch.
11. **Boundaries.** Test wrong Host or port, missing or hostile Origin, cross-site requests, missing bearer, pairing replay, another session's view, oversized payloads, guessed paths, traversal and symlink substitution. Require rejection before unauthorized access. Render markup-like titles and diagnostics literally, verify CSP with the editor open and assert zero external requests, script execution from content or unauthorized writes. Account separately for the isolated browser profile and backend temporary directory. Verify source bytes, library contents and cleanup after termination.

### Size and responsiveness

12. **Measured gates.** Repeat the [Milestone 2 workload](../test/org/benchmark.mjs) at 100, 1,000 and 10,000 headings. Measure cold batch, worker clone, warm uncached projection, table construction, encoded bytes, transfer/decode, first paint, cached switch and peak memory separately. Check row counts and identical order against direct `project` output. Target under 2 MiB uncompressed for the flat 10,000-row table. No full IDs, histories or snapshots in the outline response. Use 100,000 direct seeds without expansion for the flat limit. A single seed plus 100,000 expanded items must fail at the default row budget. A root drill with 63 segments fits the default depth, 64 must fail. Also lower the output limit to five and project one seed expanded into two rows shared by three terminal siblings. Six leaves must trigger whole-view rejection even though only three generated rows are charged. Bound mounted row elements to viewport capacity plus 16 overscan, one partial row, active row and required ancestors. End must reach the final item without fetching children.
13. **Responsiveness.** On a recorded Linux/Firefox reference machine, run at least 100 keyboard moves during slow previews and 30 warm switches between two retained 10,000-row views. Run the switch sample separately with both views warm and no other job in flight. Target p95 under 50 ms for input to selection paint and 150 ms for cached switch to usable outline. Include transfer, decode, layout and presentation in switch time. Record how paint was observed and label frame-callback estimates separately. No source reads or projections on navigation or exact cache hits. Report medians, p95, hardware and browser version. Treat these as proposed performance targets to verify, distinct from the existing batch measurements. Investigate missed targets before adding complexity.

## Recommended implementation sequence

1. Define the client contract and deterministic view-state tests. Deliver a thin vertical slice from a supplied JSON snapshot through a paired host and worker to a keyboard-navigable Firefox outline. Establish the security boundary before exposing files.
2. Add the multi-file source worker, generation lifecycle, saved template picker and exact cache. Verify process counts, cancellation, recovery and first size measurements.
3. Complete the virtual tree, recursive folding, accessibility, per-entry restoration and pane layouts. Test deep, hidden and duplicate branches before adding more controls.
4. Add lazy inspection and revision-aware read-only source browsing. Verify all byte and ownership cases.
5. Add JSON editing, live preview, error navigation, library saving and conflict handling. Exercise races and draft retention.
6. Run the full acceptance suite, accessibility check and benchmark. Record measured costs and remaining limits. Stop with the shared local web workspace. Desktop packaging, source changes, synchronization, visual construction and incremental evaluation stay deferred.

## Milestone 3A implementation

[Launch instructions and keys](../README.org#launch-the-firefox-workspace) cover the read-only outline. The two-pane sketches and editing commands above remain design material. Enter and `i` now edit and create entries when enabled. The command list, search, source summary and template picker are transient. Themes and bookmarks are window-local. Milestone 5 adds the entry editor. A persistent preferences file, recurrence generation and desktop shell remain outside this scope.

The [launcher](../src/workspace/launch.ts) reads a trusted manifest and the exact template texts once. Names are searchable. Restart after changing the library. The [host](../src/workspace/server.ts) serves the compiled assets, uses `X-Reorg: 1` and accepts only a numeric library index for selection. It has no template or source write API. Pairing is single-use with five attempts and one active bearer. Session expiry is one hour since the last authenticated request. This assumes trusted local directories and executables, including parent directories. No protection against a malicious local account racing filesystem changes is claimed.

The [coordinator](../src/workspace/coordinator.ts) stages a fresh pair of workers for a reload so the previous generation remains available until commit. This increases peak memory. It keeps two encoded results per generation. Entry index suffices as an exact key because text, options and catalog are fixed for that process. There are no live drafts. Timeout recovery reconnects a projection worker to the retained source worker. Only compact results are retained after projection. Logical detail lookups and access to the full tree will be needed when adding inspection.

[Row indexing](../src/workspace/table.ts) uses exclusive subtree ends and parent indices. Visible groups always contain descendants, so the interval also identifies branch rows. The [viewport](../web/Tree.svelte) renders one line at a time and keeps the active path mounted. [Navigation](../src/workspace/outline.ts) uses the resulting order with no adapter-specific sorting or grouping. Across reloads only unexpanded leaves with confirmed durable Org IDs can follow a changed revision. Otherwise restoration falls back to surviving ancestors, immediate neighbors and the first row. Cross-draft regrouping is deferred. The initial limits are fixed in the host, including 150,000 outline rows, 16 MiB encoded output and 15 seconds for projection and packing. The catalog adds `include@1`, `year@1`, `month@1`, `day@1`, `dateLabel@1`, `monthName@1` and `duration@1` for the [examples](../examples/workspace/workspace.json).

### Verification and measurements

The [Firefox tests](../test/workspace/browser.test.mjs) use the installed browser in headless mode with a temporary profile. They exercise the two-file demo, a 100,000-row JSON view, keyboard and picker operation, virtual scrolling, folded search, reload, cancellation, empty/error states and literal markup. The [host tests](../test/workspace/host.test.mjs) cover request rejection, path changes, stale jobs, cache eviction and worker recovery. [Outline tests](../test/workspace/outline.test.mjs) compare direct engine order and cover hidden groups, typed keys, depth and output limits. The earlier 44-test selection at `f29b378` comprised branches, identity and invariants (35) plus Org time and files (9). The complete suites were 45 and 15. Review commit `285db4b` added four engine tests and one Org test.

One [benchmark pass](../test/workspace/benchmark.mjs) on Linux, Ryzen 7 3700X, Node 26.15.0, Firefox 162.0.1 and the existing Emacs backend used the Milestone 2 synthetic shape. Cold time starts at submitting the pairing code and includes the batch. Clone includes worker startup/handshake. The last timing column uses an uncached reverse ordering on the retained snapshots. Times are milliseconds.

| Headings | Cold | Clone | First projection | Table + encode | Uncached switch | Outline bytes |
|---:|---:|---:|---:|---:|---:|---:|
| 100 | 944 | 43 | 21.7 | 1.3 | 41 | 6,424 |
| 1,000 | 1,863 | 97.9 | 148.1 | 8.5 | 145 | 65,826 |
| 10,000 | 18,209 | 976 | 1,272.7 | 69.3 | 1,232 | 677,828 |

At 10,000 headings, 30 cached switches measured 44 ms median and 45 ms p95. During an explicit reload, 100 Down keys measured 30 ms median and 31 ms p95. Switch and movement timings run from keydown through the second animation frame following the corresponding DOM update. They include browser scheduling, with transfer and decode included in switches. These are estimates of frame delivery. Physical display latency and separate browser decode cost were not measured. Node process peak RSS reached about 1,085 MiB during the run with overlapping generations, excluding Firefox and Emacs. No screen-reader session or cross-platform compatibility pass was performed.

## Milestone 3C implementation

This milestone adds editing before the source and inspection panes. It supersedes the library and editing limitations described in 3A. See the [launch, shortcuts and storage guide](../README.org#edit-a-template).

- [Drafts](../src/workspace/drafts.ts) hold raw JSON, the saved base, a content revision, local version and diagnostics. CodeMirror loads on first use. The [editor](../web/Editor.svelte) translates normalized text changes into draft edits and retains selection, folding, undo and scroll per library entry. A future visual editor can submit the same range edits. Preserve the portable document, including IDs and notes. Invalid JSON remains editable.
- [Language tools](../src/workspace/language.ts) use a tolerant JSON tree for completion, duplicate keys and diagnostic positions. Field hints use the selected sources, child additions and observed paths, up to 4,096 paths per source with a descent bound of 16. Expansion hints follow direct field and binding paths. Arbitrary function results and computed object shapes are not inferred. These hints never constrain the engine. The function list comes from the host registry. The default host supplies no parameters.
- [Preview requests](../web/client.ts) carry the entry ID, version and exact draft. The host checks the generation and request serial, validates with the headless engine and caches by entry and text within one generation. The window invalidates outstanding previews on edit, switch or reload, cancels the timer and signals the host. Reload has an independent lifetime. A paused preview still allows explicit runs and saves. Repeated warnings at the same expression share a mark and remain individually navigable. A stale draft can keep a detached table while inactive, so many stale large drafts cost extra memory.
- The authenticated [template endpoint](../src/workspace/server.ts) accepts only library operations. Saving needs the current successful job for that entry and version. The host takes text from that job. A newer edit can supersede pending validation. During a disk write, the acknowledgement advances only that entry’s saved base and leaves subsequent changes dirty. A lost response prompts a library state check before reporting success. Failed validation never writes a draft.
- The [store](../src/workspace/store.ts) creates a private, ignored `.reorg-<manifest filename>.templates` directory beside the canonical manifest on the first write. Keep the original launch inputs available. Managed documents and the index each have a 1 MiB limit. Names are limited to 120 characters. Replacements use private temporary files and rename. Changes to the target or ordered index are checked under an exclusive writer lock. Detection happens when writing or reverting. An externally changed index requires copying drafts and restarting. There is no automatic merge or protection against an unrelated process racing the last rename. A crash during a write can leave an orphan or `.writing` lock. Check that no launcher is writing before clearing a stale lock.

The [draft tests](../test/workspace/drafts.test.mjs), [library tests](../test/workspace/library.test.mjs) and [Firefox editing tests](../test/workspace/edit-browser.test.mjs) run under `npm run test:workspace`. They use synthetic sources and temporary libraries, including for the bundled examples. Firefox tests delay real responses, switch templates during validation and saving, drop a save acknowledgement and exercise external-change recovery. The window retains drafts and layout in memory only. Source editing, source browsing, inspection, recurrence, a visual builder and desktop packaging remain outside this milestone.
