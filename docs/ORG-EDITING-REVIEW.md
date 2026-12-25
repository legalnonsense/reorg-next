# Milestone 5 correctness review

Scope was the path from a displayed occurrence through draft validation, replacement, publication and undo. The review used temporary synthetic files, isolated batch Emacs and a fresh Firefox profile. The original checkout for this change was `6d9a08f`. No personal Org data, Emacs configuration or live editor connection was involved.

## Findings and corrections

| Failure considered | Result and regression evidence |
|---|---|
| Wrong task selected from an expansion or duplicate title | The projection worker retains the qualified source reference privately. The coordinator requires the current publication, row index and row key together. Two occurrences resolve to the same source. Equal titles and equal local IDs in other files remain separate. A group, a stale job, a mismatched key and an unauthorized alias all fail in [provider tests](../test/workspace/org-edit.test.mjs). |
| Editing a computed label, inherited tag or property as local source | Only Emacs's local origins drive the controls. The displayed calendar value has no setter. The test changes the original timestamp and checks both repeated occurrences and the untouched second file. Explicit overrides change local bytes. Inherited values remain separate. |
| Loss of unrelated bytes during field edits | Tests compare complete files before and after splices and undo, including a BOM, astral characters, LF mixed with CRLF, an absent final newline, a recurrence and delay, comments, multiple body pieces, properties, a clock and drawers. Newly inserted lines use the chosen entry convention. CodeMirror history tracks raw separators separately. |
| Untitled tasks rejected or joined to the new title | Reproduced a disagreement between `org-element` and `org-get-tags` for `* TODO :abc:` with Org 9.6.15. Reader v1.1 uses `org-heading-components` for empty titles. Inserting a title supplies separators beside tags and priorities. Tested keyword-only, tag-only and priority-only headings. |
| Ambiguous or unintended syntax changes | Duplicate planning disables structured date changes. Structured edits are checked against native field interpretation. Extra headings, releveling through text, invalid UTF-8 drafts, local ID collisions and removal of existing IDs are rejected. Structural edits verify the parent of every untouched entry. |
| A moved keyword still exists but now means completed | Comparing the literal keyword alone missed this. The staged parse now also checks `todoType` on every pre-existing entry outside the directly edited record. A cross-file move between two workflows assigning different meanings to WAIT fails before installation. |
| A caller redirects a write | The launcher checks ownership, permissions, direct paths, alias uniqueness and separation from other inputs. The authenticated API rejects unexpected fields including client paths, raw record references and derived field names. The writer checks names, inodes, link counts and bytes after staging. Hard link, symlink, lock file and permission cases use temporary files. |
| Racing writes, second-file failure or unsafe rollback | [Fault injection](../test/workspace/atomic-org.py) forces in-place changes and file replacement between verification and exchange, failure of the second exchange, a changed installed file during rollback and a late write to the displaced inode. Ordinary failures restore the originals. A blocked rollback retains the receiving copy and all recovery paths. Cleanup rechecks a displaced file before unlinking it. |
| A stale draft, session or undo replaces an external edit | The provider checks expected generation and the original bytes of every target. Re-pairing invalidates outstanding tickets. A second concurrent save, externally changed destination and externally changed undo target all fail. A conflict retains the draft for manual comparison in Firefox. |
| Successful save with a lost acknowledgement | Added one session receipt keyed by operation and resulting generation. [Firefox tests](../test/workspace/org-browser.test.mjs) discard a successful save response, verify that the browser reconciles it and assert one save request. Unconfirmed outcomes prompt review. |
| Stale projections or builder interference | Firefox tests switch between agenda, flat and calendar views, exercise draft and disk histories, reopen, move, delete, recover from a conflict, create in an empty file and edit with the visual builder open. The builder's template stays clean. The existing keyboard, builder, virtual outline and template tests run in the same suite. |

## Remaining limits

- The atomic unit is one file. No ordinary filesystem rename provides a crash-atomic transaction spanning two paths. The receiving file goes first, including on undo. A crash can leave duplicates or hidden recovery files. No power-cut test was performed.
- Advisory locks do not coordinate every application. A process can continue writing an old inode after its final check, or change the current path after installation. The tests cover specific race windows. They do not establish safety against an adversarial directory owner, arbitrary network mounts or an unsaved buffer with no lock file. Use a trusted directory, a single active writer and independent backups.
- The app verifies the whole generation before writing and refreshes views after publication. It does not merge independent edits, watch the filesystem, update unsaved Emacs buffers, run personal TODO hooks or promise selection continuity after structural changes. Reload and compare when warned.
- Direct source editing is explicit. It can change comments, drawer contents or file-wide Org directives within the selected section. Existing ID and structural guards still apply. A move can change inherited metadata. Review the source and subtree count before saving.
- History and kept conflict drafts are volatile. A retained draft is available for manual copy until dismissed or replaced. Closing the page can lose unsaved text.

## Reproduction

Run `npm run typecheck`, `npm test`, `npm run test:language`, `npm run test:org`, `npm run test:backend` and `npm run test:workspace`. The workspace suite includes both real Firefox workflows and the injected filesystem failures. After building, run `REORG_CAPTURE=1 node --test --test-isolation=none test/workspace/org-browser.test.mjs` to refresh the [screenshots](ORG-EDITING.md#try-a-temporary-workspace).

## Verification results

On Linux with Node 26.15.0, Emacs 29.4.50, Org 9.6.15 and Python 3.14.10, type checking completed with zero errors or warnings. All suites passed with no skipped tests. The workspace run used actual headless Firefox. A separate screenshot run repeated both editing workflows successfully.

| Suite | Passed |
|---|---:|
| Core | 49 |
| Language | 277 |
| Org, including the backend check | 16 |
| Standalone backend rerun | 1 |
| Workspace, including 14 new editing tests | 72 |
