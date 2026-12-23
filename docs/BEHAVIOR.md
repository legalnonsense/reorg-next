# Reorg behavior cases

Companion to the [audit and evidence key](REORG-AUDIT.md) at `003e39f479f2d143ce9969aefe8bbd43b3de52ae`. R = `reorg.el`, O = `reorg-org.el`, T = `reorg-test.el`. **Current** describes source behavior. **Verified** marks isolated checks under the [conditions below](#evidence-limits). **Proposed** gives acceptance examples. D and E are adapter checks outside the first milestone. All inputs are synthetic.

Template fragments are quoted data in the original notation. Assume string values unless numeric, unique record IDs, no extra sources and no inherited Org tags. Trees omit stars unless significant. Brackets list leaves in order. Compare branch order, depth, source IDs, bindings and text independently of buffer properties or generated hashes.

## A. Expansion and binding

One record P has `people = [Bo,Ada]`, `tags = [z,a,m]`, `title = Review` and `points = 5`. Compare T 747–757 with axes reversed. R 1708–1755,1918–1948 controls expansion, R 1448–1466,1857–1887,2059–2066 controls sorting and printing.

```elisp
(:group .@people :sort-groups string<
 :children ((:group .@tags :sort-groups string<
             :format-results (.people "/" .tags))))
```

**Current and proposed.** Two people, six tag headers, six leaves, one source.

```text
Ada → a [Ada/a]  m [Ada/m]  z [Ada/z]
Bo  → a [Bo/a]   m [Bo/m]   z [Bo/z]
```

For `Ada/m` the leaf sees `.people = "Ada"` and `.tags = "m"`. Both are scalars for result sort and display. The original lists remain on the input, with no dedicated original-record variable in the clone. To actually exercise comparisons, replace the inner key with `(when .@tags "All")` and add `:sort-results ((.tags . string<))`. Each person now has one All header and three leaves in a,m,z order.

```elisp
(:group (format "%s/%s" .@people .@tags)
 :sort-groups string< :format-results (.people))
```

**Current.** Two headers `Ada/(z a m)` and `Bo/(z a m)` with one leaf apiece, Ada then Bo. Only people expanded. The second field is the entire list in the key and any result comparator. Displaying `.tags` directly risks evaluating the list as code. Reverse the arguments and there are three tags with the full people list. Repeating `.@people` twice selects the same value twice. This follows the early `return`, then rewriting **all** prefixes to dots.

**Proposed.** Diagnose two distinct expansion axes in one form before evaluation. Offer explicit nesting. For Ada/m retain P and both bindings with zero-based source positions 1 and 2. Replace P's tags with `[m]` and expect only Ada/m and Bo/m. The previous snapshot still has six. At the original root expect six occurrences, one distinct record, and sums of 30 by occurrence or 5 by record.

| Fresh variation | Current | Proposed |
|---|---|---|
| `:group .@tags` on `[a,a]` | One header, two P leaves with indistinguishable ID paths | Keep both positions 0 and 1 |
| Empty or missing people first in the two-axis expression | Nil is a list, zero copies even with tags | Diagnose ambiguous axes. Single-axis empty or missing gives zero |
| Two records with scalar tags a and b, `:group .@tags` | Inner fallback returns both inputs per record, four leaves, two per key | Reject scalar expansion with field and record ID |

## B. Independent branches, scope and ordering

Input in order, with dash meaning absent.

```text
id  state  rank  title  hot
1   New      2   aa     true
2   Wait     1   zz     true
3   New      1   cc     -
4   New      1   bb     -
5   -        1   dd     true
```

```elisp
(:format-results (.title) :sort-results ((.rank . <))
 :children
 ((:group .state
   :sort-groups (lambda (a b) (reorg--sort-by-list a b '("Wait" "New")))
   :sort-results ((.title . string<)))
  (:group (when .hot "Hot")
   :format-results ((upcase .title))
   :sort-results ((.title . string>)))))
```

**Current and proposed** (R 327–338,1422–1466,1495–1528,1682–1706,1757–1887). No root heading. Level 1 headers and level 2 leaves give `Wait [zz] / New [bb,cc,aa] / Hot [ZZ,DD,AA]`. Seven leaves from five records. Missing state excludes 5 only from the first branch. Parent rank wins over child title. The second format replaces the inherited one. Record 1 appears as aa and AA. A root `:group ""` gives the same visible tree. Omitting the entire child list and group gives no output.

**Controls.** Remove the first group comparator. New,Wait,New,New yields Wait then New by last occurrence. To distinguish custom order from that default, swap rows 2 and 4. Unsorted becomes New then Wait, explicit order stays Wait then New. Restore the original input. Add a child `:group .title` below state without a group comparator. New's child headers are aa,cc,bb in input order. Parent result sorting occurs at leaves only. For a separate scope check give a parent filter `(when (equal .state "Wait") "Only")` a child with local source returning record 6 (New) and `:group .state`. Current full evaluation has Only → Wait [2], New [6]. Re-evaluating 2 with fetching suppressed has only Wait [2]. Proposed local sources explicitly append at their node.

## C. Drill and extension points

Records `p = ([A,B,C],red)`, `q = ([A,B],blue)`, `r = ([A],red)`, `s = ([],blue)` give (path,kind). Use string IDs as leaf text.

```elisp
(:group .!path :format-results (.id)
 :children ((:group .kind)))
```

**Current and proposed** (R 1552–1642,1742–1745,1958–1972). Four leaves. Paths end independently, with deeper branches before the terminating bucket.

```text
A
  B
    C
      red [p]
    blue [q]
  red [r]
blue [s]
```

Remove children and p sits directly under C, q under B, r under A, s at top level. In current code `.path` still holds the whole list for result sorting. `.!path` selects by depth only while computing keys. A nil segment ends the path even with a remaining suffix. `(or .!path "Other")` never yields nil at exhaustion.

**Proposed.** Bound drilling by available segments, preserve p's ordered A,B,C bindings and original list, stop at nil and report an unreachable suffix. As a callback test, replace the kind key with a named pure function taking the occurrence and returning the uppercased kind only if depth of consumed path ≥ 2. Expect A → B → C → RED [p] and A → B → BLUE [q], no other leaves. Preserve an unknown Elisp callback byte-for-byte across a sibling edit and report unavailable evaluation. Do not silently substitute an always-true predicate.

## D. Time and provenance

Use one Org entry with an existing ID. Fix UTC, English day names and 2025 throughout. Consider the stored values before applying any TODO policy.

```org
* DONE Inspect
CLOSED: [2025-01-03 Fri 18:00] SCHEDULED: <2025-01-01 Wed> DEADLINE: <2025-01-02 Thu>
:PROPERTIES:
:ID: event-1
:END:
:LOGBOOK:
CLOCK: [2025-01-13 Mon 10:00]--[2025-01-13 Mon 10:30] =>  0:30
CLOCK: [2025-01-11 Sat 08:00]--[2025-01-11 Sat 09:00] =>  1:00
:END:
Morning <2025-01-04 Sat 09:00>
Evening <2025-01-04 Sat 17:00>
Visit <2025-01-05 Sun>
History [2025-01-06 Mon]
Trip <2025-01-07 Tue>--<2025-01-09 Thu>
```

**Current extraction.** O 1188–1191 registers `ts-all` using `reorg-org--ts-parser 'all` (O 1292–1458). Expect ten items from thirteen timestamp tokens. Three planning strings come from `org-entry-get`. The entry scan skips planning lines and keeps three active singles, one inactive single, one active pair and two clock pairs in their respective source orders. Delimiters are stripped. Absent planning properties can yield lists containing nil. No item carries offsets. The older `reorg-org--timestamp-parser` still serves `deadline` and a chooser (O 231–375,872–876,634–641). `reorg-org--parse-clock-lines` (O 1267–1290) has no caller in this path.

| Field or projection | Expected current values, abbreviated by day |
|---|---|
| `ts-active-all` / `ts-clocks` | Three singles plus the 07–09 pair / two pairs, 13 then 11. No calculated total (O 1139–1143,1181–1184). |
| `ts-active-flat` | Six sorted unique strings, 04 09:00, 04 17:00, 05, 07, 08, 09. Singles retain weekday and any time, generated days are ISO dates. `ts-inactive-flat` has only 06 (O 1050–1094). |
| `ts-active-all-flat` | Eight in concatenation order, 04 morning, 04 evening, 05, 02 deadline, 01 scheduled, 07, 08, 09. No closed, history or clocks (O 1152–1159). |
| `ts-all-flat` | Also consumes closed, inactive and clocks. With times retained by ts parsing, expect 14 distinct strings here, eight above plus 03,06 and generated days 11,12,13,14. With date-only clock normalization expect 12. Identical full strings collapse under `seq-uniq` (O 1028–1048). |

**Boundary check.** O 1460–1478 `reorg-org--get-days-between` starts one day early, tests strict less-than and increments before collecting. Equal-midnight endpoints 07–09 include both boundaries, 07–07 yields one day. If hours survive, 11 at 08:00 to 11 at 09:00 yields 11 **and 12**. The extra day is a likely defect. ts library behavior is unverified.

```elisp
(:group (substring .@ts-active-all-flat 0 10) :sort-groups string<
 :sort-results ((.ts-active-all-flat . string<))
 :format-results (.ts-active-all-flat " | " .headline))
```

**Current projection.** Seven date headers, eight leaves. The 04 header shows `2025-01-04 Sat 09:00 | Inspect` then `2025-01-04 Sat 17:00 | Inspect`. Sorting and printing read the selected scalar. Switching the formatter to `.ts-active-first` repeats the morning value on all eight, while `.ts-single-active` prefers the deadline (O 1096–1101,1112–1131). A generated 08 has no link back to the range. O 994–1006 computes a heading-wide type and displays a different key, `ts-type`. There is no reliable per-occurrence type.

**Current editing.** O 605–641,681–699 binds schedule and deadline commands to the heading. `reorg-org--edit-timestamp` only asks for a selection, has no write or sync step and is absent from the keymap. A displayed time does not confer an edit target.

**Proposed.** Keep each source token's kind, raw text and half-open byte span at a revision, plus pair identity and projected day. Require eight active/planning leaves as above. In an all-events view add closed, history and two clock intervals once each, giving 12 leaves and 90 clock minutes. Edit the evening occurrence to 18:00 by changing only its `17:00` bytes. Two equal 09:00 tokens must still give two separately targetable leaves. Choosing 08 should expose the original range. Change its end from `2025-01-09 Thu` to `2025-01-08 Wed` and lose only the 09 projection. Test each edit from a fresh snapshot.

### Repetition is separate from display

Use three independent `* TODO Check` entries, each with one `DEADLINE: <2025-01-01 Wed +1w>`, varying the cookie. Complete each once on Friday 17 January at noon. No logging, custom states or other timestamps.

| Cookie | Current Reorg flat view before completion | Expected Org base after ordinary DONE |
|---|---|---|
| `+1w` | 01 with cookie | 08, one interval even if overdue |
| `++1w` | 01 with cookie | 22, first future weekly slot after at least one step |
| `.+1w` | 01 with cookie | 24, one week from completion |

**Evidence.** O 546–558 delegates to `org-todo`. O 1008–1026,1152–1159,1363–1386 scans stored values without future recurrence, warning or delay projection. These completion expectations come from the installed **Org 9.6.15 source**, separate from the reference, under `/usr/local/share/emacs/29.4.50/lisp/org/`. See `org.el` 9420–9426,9950–10073 (`org-auto-repeat-maybe`). Expect TODO again, cookie retained. Completion is entry-wide and can shift multiple repeaters, clear CLOSED, remove a nonrepeating schedule and log changes depending on settings.

**Proposed display tests.** With future repeats enabled, preview weekly slots 01,08,15,22 in [01,23) before completion for each cookie, without writing. Independently, a 10 January deadline with `-2d` starts warning on 08. A 01 January schedule with `+1w -2d` delays display to 03 and 10, while `+1w --2d` delays only the first, giving 03 and 08. Test with no suppression. Dates stay anchored at 01 and 08. On repeat completion retain `-2d` and drop `--2d`. Compare `org-agenda.el` 1327–1348,6405,6755–6768 and `org.el` 14251–14273,14855–14895 (`org-get-wdays`, `org-timestamp-change`). Agenda rendering remains unverified. O 1331 splits body timestamps on `--`, another reason to test cookies independently of range delimiters.

## E. Two files, one edit

Use `a.org` and `b.org`, each containing this text with ID A and B respectively. Preserve final newlines.

```org
* TODO Review :red:blue:
:PROPERTIES:
:ID: A
:END:
Unrelated α
```

```elisp
(:sources ((org "a.org" "b.org"))
 :children ((:group .@tag-list :sort-groups string< :format-results (.id))
            (:group (when (equal .todo "TODO") "Open")
             :format-results (.headline))))
```

**Current full-build baseline** (O 400–415,775–778,888–898,936–946). `blue` and `red` each contain [A,B]. Open shows Review twice, six leaves total. O 39–61,539–601 intends an edit on one clone to reproject all with the same ID. Deletion compares only ID (R 836–842,1235–1243). Distinct files with duplicate ID A risk cross-deletion. No disk conflict protocol appears in this path.

**Proposed checks.**

1. From A's blue clone replace `:red:blue:` with `:green:`. Expect blue [B], green [A], red [B], Open [A,B] by identity, five leaves. Complete A without logging, changing only TODO to DONE. Open now holds B only, four leaves total. Undo twice gives five then six. B and all unrelated bytes stay identical. Require fresh-build equality after each operation.
2. Start over. Stage that tag edit, then externally prepend `#+TITLE: External` and a newline to a.org before saving. Reject the stale revision, retain the pending edit and leave disk unchanged from the external version. Reparse, resolve A again and retry against the new span. Preserve the prefix. Discarding any index and rebuilding must still give five.
3. With both IDs A, report ambiguity and prevent cross-file mutation. With IDs removed, opening must leave both files untouched. Use file-scoped identities and revision-checked locations, refusing uncertain matches after movement.

## F. Non-Org input

`reorg-json.el` 3–39 scans indented object starts, calls `json-read` directly, prepends marker/file/class/buffer and narrows by sexp on render. The whole-file alternative at 41–59 is commented. Use this layout or feed the equivalent two records directly.

```json
[
  {"id":"J","labels":["x","y"],"title":"Map"},
  {"id":"K","labels":["y"],"title":"Atlas"}
]
```

```elisp
(:group .@labels :sort-groups string<
 :sort-results ((.title . string<)) :format-results (.labels "/" .title))
```

**Current and proposed.** x [x/Map], y [y/Atlas,y/Map]. Three leaves from J,K,J in order, two records in one file. No TODO, heading syntax or Org ID needed in the input. Current R 32–42,1868–1878 still requires Org and can generate a UUID for missing IDs. Proposed projection must work with no Emacs buffer or Org dependency. With no adapter edit capability, expose read-only occurrences.

## Evidence limits

**Verified** in ephemeral Emacs 29.4.50 `-Q --batch` sessions with Org 9.6.15, global ID tracking off and synthetic buffers only. Full loading stopped at missing dash. To reproduce the narrower probes, load built-in cl-lib, Org, org-id, let-alist, seq and pp. Evaluate R 44–288,327–371,1200–1215,1397–2122 and O 681–778,857–1191,1211–1479 in lexical mode. For these inputs use `ensure-list` for dash's `-list` and `split-string` with reversed first two arguments for `s-split`. These substitutions limit equivalence. Pass fresh alists and the quoted templates to `(reorg--get-group-and-sort rows template 1 t nil t)` and inspect `reorg--insert-all` output without text properties. This bypasses planning, source fetching and UI.

- **A–C and F** matched the printed main trees, including A's two-axis and reversed forms, All sort, duplicate and scalar cases. B used the custom order on the original input and default order on both input permutations. C was also run without children. F used built-in `json-read-from-string` on the fixture.
- **D** verified raw `ts-all`, `ts-active-all` and the eight-leaf projection with three range days supplied manually. The ts-based day generator was unavailable. Native `org-todo 'done` with current time, today and implicit time comparisons fixed to 17 January noon UTC confirmed all three new dates, TODO reset and retention/removal of the two schedule delays.
- **E** verified six, five and four leaves after `org-set-tags` and `org-todo` with explicitly selected parsers (class, id, tag-list, headline, todo) and full reprojection. No file writes, remote undo, incremental synchronization, external conflict handling or proposed engine behavior were tested.
