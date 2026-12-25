# Milestone 6 correctness and data-loss review

## Scope

I traced quick capture, task actions and refile from a rendered row or destination through the entry provider, transient Emacs buffer, staged parse, installation and history. Tests operated on copies of [three synthetic files](../examples/daily) and purpose-built variants. Firefox used a disposable home and the loopback app. The backend was Emacs 29.4.50 with Org 9.6.15. No personal init, live agenda, daemon or network input was used.

## What could go wrong

| Risk | Check and outcome |
|---|---|
| Filter or duplicate row redirects the edit | Filtering preserves original preorder indices. Publication, row key, source alias, record ID, generation and revision determine the target. Both appearances of the light meter resolved to the same source. An earlier selection ticket was refused. Updating priority changed one source line and both rows. |
| Capture writes to an unintended file or parent | The host issues a capture-only ticket for an editable alias. The provider checks the destination revision and resolves an optional existing ID. Tests rejected a different alias, missing parent, paths in configuration, read-only targets and reuse as a delete ticket. Newlines in titles and a note interpreted as a task failed before installation. |
| A click completes the wrong sequence | The reader returns Org's per-file sets. The provider and Emacs verify a terminal keyword from the current sequence. TASK, NEXT, WAIT, EVENT, OPP_DUE and DEADLINE fixtures have different endings. A terminal state from a different sequence was rejected. |
| A projected date directs a change to the wrong stamp | The picker requires a choice for multiple writable timestamps. Active stamp offsets convert normalized UTF-16 positions to Emacs characters. The second active timestamp after an astral character moved, keeping its time range and repeater. A bad index failed. |
| Concurrent edits are overwritten | A changed file prevented a stale completion and a capture. Firefox recovered the capture after reload and retained the external text. The existing [writer review](ORG-EDITING-REVIEW.md) covers last-moment replacement, locks and failed installation. |
| Refile loses descendants or changes another entry | Refile reuses the saved subtree move. The staged parse checks placement, level, IDs and interpretation of untouched task states. The browser test checked both complete file contents after moving a note beneath Winter edition. Inherited data can change at the destination. |

## Defects found and corrected

- The snapshot profile disables startup processing. Reusing it unmodified for completion suppressed file-requested logging. The task invocation now allows only Org's logging startup options. Tests check CLOSED, LAST_REPEAT, a LOGBOOK state entry, both advancing dates and REPEAT_TO_STATE. An interactive note request or an explicit external-completion policy stops the operation. The full source and fields editor also rejects an open-to-terminal edit that would skip completion.
- Org can update a parent's progress counter on child completion. Comparing the entire unchanged prefix and suffix in Emacs catches this before returning a proposal. A parent with a 0/1 counter and its child remained byte-identical after rejection.
- Planning commands may discard extra metadata and reorder dates. The provider rejects ambiguous or extra text, checks the resulting date, time and cookies and verifies the other planning stamp. The two-date browser case checks the native deadline-first result. A mixed LF/CRLF file with a BOM, inherited property, comments, ID, emoji, timed repeater and warning changed only in the intended date. Undo restored the exact bytes.
- A single active time range was omitted from date selection. It now has its own selectable target. Numeric priority bounds are decoded using Org's priority values. The regression changes a numeric cookie without touching the parent.
- Initializing the capture form on conflict recovery could replace the restored defaults. A Firefox regression now checks the title, file, NEXT keyword and time before resubmitting.
- Refreshing the host day overwrote an explicit programmatic date and broke two existing visual-builder examples. The launcher now supplies the local date at reload only in the absence of a pin. A regression replays two pinned dates.

## Residual risks

Personal rules cannot be detected in the isolated backend. Completion always displays this limitation. Configure `externalCompletion` on affected files. Task actions cannot handle interactive prompts, multi-entry changes or every Org extension. Refile does not run Emacs refile hooks. Undo is bounded, local to the running workspace and revision checked. It cannot undo unrelated external effects.

Use one writer and keep backups. Each file installation is atomic. A cross-file move can leave both copies after interruption. Inspect both files and any recovery files before retrying an uncertain save. See the [write boundary](ORG-EDITING.md#write-boundary).

## Reproduce the checks

Run `npm run typecheck`, `npm test`, `npm run test:language`, `npm run test:org`, `npm run test:backend` and `npm run test:workspace`. The backend case is also included in the Org suite.

- [Daily provider cases](../test/workspace/daily.test.mjs) use real temporary files, including one with `logreschedule logdrawer` that acquired the expected log and another with `lognotereschedule` that stayed byte-identical after rejection.
- [Firefox scenarios](../test/workspace/daily-browser.test.mjs) check the capture → schedule → filter → priority → completion path against the actual Org bytes. They also exercise notes, events, moving between files, deferral, template navigation, a narrow viewport and external changes.
- To refresh the eight screenshots after a workspace build, run `REORG_CAPTURE=1 node --test --test-isolation=none test/workspace/daily-browser.test.mjs`.
