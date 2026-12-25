# Daily work in Firefox

## Try it on a disposable workspace

Use Linux, Firefox, Node.js 26, npm, Emacs with bundled Org and native JSON, and Python 3.8+ at `/usr/bin/python3`. File edits require a local filesystem with atomic rename exchange. From the checkout, run `npm ci` once, then run

```sh
npm run daily
```

Open the printed loopback URL in Firefox, enter the separate pairing code and keep the terminal open. Press Enter in the terminal for a fresh code or Ctrl+C to stop. The launcher copies the [synthetic example](../examples/daily) into a new temporary directory and shifts the dates to the machine's local day. **Every launch makes a new copy.** To resume the same work, use the printed `npm run workspace -- /tmp/…/workspace.json` command while that directory exists. The original example is pinned to 25 December 2026 for tests and screenshots.

![Daily in Firefox with three source files](screenshots/daily-dashboard.png)

1. Press **q**, type “Prepare print samples” and press **Enter**. The scheduled entry appears in today's list and Inbox. Both occurrences address one new heading in the temporary `inbox.org`.
2. Select either row and press **s**, choose **Tomorrow** and **Apply**. It stays in Inbox. Press **n** to see tomorrow's agenda.
3. Press **backslash**, type “print samples”, filter by file or status and press **Enter** to focus the first matching entry. Press **!** to set priority A. Both appearances update.
4. Right-click the task or press **a**. Choose **Complete task**, review the terminal state, then choose **Complete with Org**. Press **Escape** to clear the filter. Find the completed entry in **All entries**. Try **Undo save** and **Redo save**.
5. Capture a note, then press **m** on it. Choose **studio**, **Last child of** and **Winter edition**. After refiling, press **Enter** on the moved note in All entries to inspect its inherited AREA.

[Quick capture](screenshots/daily-capture.png) · [Actions](screenshots/daily-actions.png) · [Reschedule](screenshots/daily-schedule.png) · [Filter](screenshots/daily-filter.png) · [Complete](screenshots/daily-complete.png) · [Small screen](screenshots/daily-mobile.png)

## Work from the keyboard

Focus the outline for single-key shortcuts. F8 searches the available commands. Writable workspaces reserve the daily shortcuts. A colliding template command remains available from the command menu.

| Key | Action |
|---|---|
| **q** | Capture a task. Use Shift+Tab to reach the type buttons for an event or a note. |
| **a** or right-click | Show actions for the selected writable entry with its file alias and line. |
| **x** | Pick a terminal state from this entry's sequence and confirm completion. |
| **s** | Move a written date or add a schedule or deadline. Select the exact timestamp when there are several. |
| **j** | Defer by one day from the later of today and the selected date. Choose +1 week or enter another day if needed. |
| **!** | Set a priority or remove the cookie with Default. |
| **m** | Refile the entire subtree. Choose end of file, before, after subtree or last child. Check the descendant count. |
| **Ctrl+S** or **Ctrl+Enter**, **Escape** | Submit a quick form, or back out. Cancelling capture discards its draft. |
| **Enter**, **i** | Edit the underlying entry or create one in the [full editor](ORG-EDITING.md). |
| **Ctrl+Z**, **Ctrl+Shift+Z** | Undo or redo a saved Org change from the Work outline. The builder has its own template history. |
| **p**, **n**, **0** | Previous day, next day and today in Daily, even on empty days. |
| **t**, **[**, **]** | Find a template by name or switch to the previous or next one. The tab bar shows up to eight views. |
| **/** | Find text and reveal matches inside folded branches. Enter and Shift+Enter step through matches. |
| **Backslash**, **Escape** | Filter displayed rows by text, file and Org state, then restore the full projection. Switching templates clears filters. |
| **f**, **r** | List sources and warnings or reload from disk. After midnight reload and press **0** to return to the new local day. Reload clears saved Org undo history. |
| **F3**, **F2** | Customize a native view in the builder or text editor. |

Use **All entries** to find a heading across all three files, including closed tasks and undated notes. Filtering matches the displayed text of occurrences and retains their ancestors. It leaves template summaries unchanged. Search and filtering reuse the current projection. Heading summaries and computed display fields have no task actions.

## Connect your files

Start with copies and keep backups. Copy the three `.reorg` templates and [workspace.json](../examples/daily/workspace.json) to a trusted directory. Remove the example's `today` setting. Point each alias to an existing local file. Relative paths resolve from the manifest. This example uses three aliases so the supplied templates run unchanged.

```json
{
  "name": "Day",
  "org": {
    "inbox": {"file":"inbox.org","editable":true},
    "studio": {"file":"work.org","editable":true,
      "settings":{"inheritProperties":["AREA"]}},
    "events": {"file":"events.org","editable":true,"externalCompletion":true}
  },
  "capture": {
    "task": {"alias":"inbox"},
    "note": {"alias":"inbox"},
    "event": {"alias":"events","keyword":"EVENT"}
  },
  "templates": [
    {"name":"Daily","file":"daily.reorg"},
    {"name":"All entries","file":"all.reorg"},
    {"name":"Inbox","file":"inbox.reorg"}
  ]
}
```

Run `npm run workspace -- /path/to/workspace.json`. Restart after changing the manifest. No other files become writable. For a single inbox, keep only that alias, set all destinations to it and change the source lists in Daily and All entries to `(from ["inbox"])`. Use the file's own keyword spelling. Omit the event keyword for unclassified appointments.

- Each capture type can specify an editable alias, optionally with `"parentId":"winter-edition"` to append as the last child of a heading with that existing Org ID. A missing parent fails the capture. Without a parent, capture appends a top-level heading. Changing the destination file drops the configured parent for that capture.
- Without a configured destination, capture prefers an authorized file named `inbox.org`, then the first writable file. You can change it on the form. A task defaults to the first open keyword and today's schedule. Clear the date and time for an unscheduled task. Events use an active timestamp with an optional time. Notes are plain headings. Use **i** for body text and other fields.
- Org file declarations determine the available states. If your sequences live only in your init file, declare them under the file's [settings](ORG-ADAPTER.md), for example `"todoSequences":[{"open":["TASK","NEXT","WAIT"],"done":["DONE","CANCELLED"]},{"open":["EVENT"],"done":["HELD"]},{"open":["OPP_DUE","DEADLINE"],"done":["SUBMITTED"]}]`. The word DEADLINE in a headline can be a keyword independently of a planning date. The example assumes EVENT is an open state in the event file.
- Set `"externalCompletion":true` on each file requiring personal completion hooks or workflow rules. This blocks direct completion at the provider as well as in Firefox. Personal settings are never loaded or automatically detected.

## Customize the dashboard

[Daily](../examples/daily/daily.reorg) is a standard Reorg template. Press **F3** to select a section in the tree or preview, reorder it, edit its filter, columns or sorting, and save. Use **Parameters** to change the deadline horizon, initially seven days. Saved templates live in the [managed library](../README.org#where-templates-live). Capture destinations and file permissions stay in the launcher manifest.

Daily excludes commented, archived and terminal entries. The first section lists the chosen day's stored agenda slots. Overdue shows open tasks scheduled or due before that day. Upcoming deadlines covers the following days through the horizon, inclusive. Inbox shows remaining records from the inbox alias regardless of date. Sections can overlap. The separate **Inbox** view excludes terminal records. No future repeat instances are synthesized.

![Daily open in the visual builder](screenshots/daily-builder.png)

## Org behavior

**Completion runs in isolated Emacs.** Review the state and the hook warning before applying. Org's `org-todo` handles repeaters, including advancing multiple dates, reopening a task and logging a repeat. A nonrepeating schedule can disappear when another date repeats. Org uses the actual local clock for logging and relative repeaters, even when browsing another day. The reader permits file startup settings for logging during task actions. Interactive notes, ambiguous sequences and changes to another record, including a parent progress counter, require Emacs. Use Emacs for personal hooks, dependencies and custom logging policies.

Scheduling uses `org-schedule` and `org-deadline`. Org may move the changed field first on the planning line. Ordinary active timestamps in the title or body use `org-timestamp-change`. The date controls keep written times, single-stamp time ranges and cookies. Use the full editor or Emacs for paired date ranges, unsupported stamps and complex metadata. The priority picker supports letters and single digits. Refile uses the workspace's structural move and can change inherited values. It cannot run personal refile hooks.

A successful write refreshes the current view and invalidates older projections. On a conflict, review the file, choose **Reload sources** and reselect the entry. For a refused capture, **q** restores the in-memory draft after that reload. Check the file before retrying an uncertain save. Closing the page loses unsaved fields. There is no file watcher or access to unsaved Emacs buffers. Use one writer and read the [write boundary](ORG-EDITING.md#write-boundary) and [data-loss review](DAILY-REVIEW.md) before enabling your own files.
