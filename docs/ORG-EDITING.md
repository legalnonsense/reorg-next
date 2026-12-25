# Edit Org entries from Firefox

Milestone 5 adds an entry editor to the [local workspace](WORKSPACE.md). It works with native Reorg views, JSON projections and the [visual builder](BUILDER.md). Each workspace file stays read-only until the launcher manifest explicitly enables editing.

## Try a temporary workspace

Use Linux, Node 26, npm, Firefox, Emacs with Org and native JSON, and Python 3.8+ at `/usr/bin/python3`. Run `npm ci` once in the checkout. Copy the [sample files](../examples/editing) so you can check the actual bytes without modifying the tracked examples.

```sh
work=$(mktemp -d)
cp examples/editing/* "$work/"
echo "$work"
npm run workspace -- "$work/workspace.json"
```

Open the printed local URL in Firefox and enter the pairing code from that terminal. Keep the terminal running. If the code expires, press Enter in the terminal to issue a fresh one.

1. In **Studio agenda**, select **Test blue ink** under August 18. Press **Enter** or double-click. Check the filename and line above the fields. The August 20 deadline refers to this same task. The August 19 entry with the same title belongs to a different file.
2. Change the heading and batch number. Set the scheduled date to August 17. Watch the source pane retain the time, `++1w` repeater, warning delay, comments and logbook. **F6** switches focus. **Check** explicitly validates the fields with Emacs. After typing in CodeMirror, the fields wait for a valid parse.
3. Press **Ctrl+S**. Confirm that both agenda occurrences changed, that the August 19 entry kept its name, and that **All entries** and **Calendar** agree. Use `]` and `[` to switch views. Inspect `studio.org` in the temporary directory or reopen the entry.
4. In **All entries**, press **i** to create a task. In **Studio agenda** a new task needs an agenda timestamp to appear. To see an undated task, switch back to **All entries**. Reopen a saved task to **Move…** or **Delete…** its subtree. Review the number of descendants before confirming. Try **Undo save**.

![Editing a recurring task in Firefox](screenshots/org-edit.png)

[Refreshed agenda](screenshots/org-agenda.png) · [New entry](screenshots/org-new.png) · [Moving a subtree](screenshots/org-move.png) · [Conflict recovery](screenshots/org-conflict.png)

## Use your own workspace

Keep backups. Use trusted local directories and ensure no other editor has pending changes to these files. Create a separate JSON manifest. For example, place this alongside an existing `tasks.org` and a copy of the supplied [agenda template](../examples/editing/agenda.reorg). This example also includes a read-only `dates.org`. Use the aliases your template expects.

```json
{
  "name": "My agenda",
  "org": {
    "studio": {"file": "tasks.org", "editable": true},
    "events": {"file": "dates.org"}
  },
  "templates": [{"name": "Agenda", "file": "agenda.reorg"}]
}
```

For a single file, omit `events` and change the template's source clause to `(from ["studio"])`. Launch with `npm run workspace -- /path/to/workspace.json`. Relative paths resolve from the manifest. Restart after changing permissions or settings. The launcher uses its managed template library after the first template save. Editing Org entries writes directly to the individual authorized files.

Configure file keywords or the [adapter settings](ORG-ADAPTER.md) for inheritance, priorities and TODO sequences. Emacs runs in isolation without your personal configuration. The application reads disk files. It has no connection to unsaved editor buffers and no background file watcher.

## Commands and edit scope

| Focus | Command | Effect |
|---|---|---|
| Outline | Enter, double-click, **Edit entry** | Open the record behind a current editable occurrence |
| Outline | `i`, **New entry** | Start a draft in the file chosen next to New entry, even in an empty projection |
| Workspace | F8, `f`, `r` | Search commands, list sources, reload the full generation |
| Entry | F6 | Switch between the local heading field and CodeMirror |
| Entry | Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y | Undo or redo draft changes in either pane |
| Entry | Ctrl+S, Escape | Save, or cancel with confirmation for a changed draft |
| Org source | Ctrl+F | Search within this direct entry |
| Outline outside the builder | Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y | Undo or redo a **saved** Org transaction on disk |
| All workspace layouts | **Undo save**, **Redo save** | Reverse or replay the saved Org change, including a move or deletion |

The builder and template editor retain their own history. In the builder use the explicit Org toolbar for disk undo. Saved history belongs to this paired host session. It retains at most 20 operations and 64 MiB of before/after bytes. A new edit clears redo. Explicit source reload, re-pairing or stopping the launcher clears saved history. A draft exists only in the browser until saved.

- Select a leaf. A group, summary, formatted cell or calculated calendar day has no direct inverse. The editor opens its underlying Org entry only from an occurrence. Repeated rows never authorize a bulk edit.
- The left pane edits local heading text, keyword, priority, tags, planning dates, written properties and body parts. Inherited values are labelled separately. Existing nonempty IDs must survive. Change the ancestor to edit an inherited property, or add a local override.
- A date edit in the full editor changes only the written day and a recognizable English weekday. It retains times, repeaters and warning cookies. Clearing a date removes that planning timestamp. Use source for ambiguous planning, ranges, non-English weekday text, drawer contents, clocks and other syntax. These are literal edits. To run native Org scheduling or completion, use [Task actions](DAILY.md#org-behavior). An existing open task cannot be changed directly to a terminal state in the fields or the source draft.
- The direct entry ends before the next heading. Body parts are separated by drawers. The right pane exposes this entire direct source, including comments. A draft that inserts another heading, changes level or removes an existing ID cannot be saved. Use **New entry** and **Move…** for structure.
- New entries start with one star. Choose the end of the file, before a sibling, after its subtree or as its last child. The provider adjusts stars at insertion. A move includes every descendant, even if filtered out of the projection. Moving can change inheritance. Save or discard text changes first. Deleting requires explicit confirmation.
- A saved edit rebuilds the current view and invalidates all other cached projections. An entry may move, cease matching or change an inherited value on a different record. If the old selection cannot be restored the workspace reports this. A projection error after a save leaves the file saved and the old preview stale.

## Write boundary

Only regular, directly named, singly linked files owned and writable by the launcher user qualify. Each needs one alias and `"editable": true`. The manifest, imported templates, libraries, snapshots and managed template directory cannot double as edit targets. The parent directory must support file creation, advisory locking, directory sync and Linux atomic exchange. A visible Emacs `.#filename` lock blocks the operation.

The host resolves a retained job, row index and opaque occurrence key to an adapter, source key, record ID and revision. A short-lived ticket binds that selection or an explicit new-entry alias to a generation. Move and insertion targets also require the destination revision and a unique anchor for relative placement. The browser supplies no filename, source byte offset or projected-field setter. Switching jobs, re-pairing or publishing a generation invalidates old tickets.

The [source provider](../src/workspace/entry-provider.ts) prepares exact byte splices from [Emacs origins](../src/org/entries.ts). It supports UTF-8 with an optional BOM, LF, CRLF and mixtures of both. New lines normally follow the direct entry's first separator. The provider adds a separator at a join when necessary. The direct editor is limited to 1 MiB per entry, the Org batch to 16 MiB and the destination picker to 12 MiB of serialized choices.

Draft checks parse the proposed text against the retained base. A save stages a complete generation with the same isolated reader, settings, validation and projection worker as reload. The host checks expected structure, IDs and the interpretation of untouched TODO states. It compares the actual file bytes again at installation. A short [Linux helper](../src/workspace/replace-org.py) uses only Python's standard library and libc. It has no Org parsing role. It locks files and directories, preserves mode, group and extended attributes, syncs the proposed data, exchanges same-directory names atomically, then checks both the displaced originals and installed files. Undo and redo go through the same revision checks, staging and publication path.

**A cross-file move is atomic per file.** The receiving copy is installed first. The helper attempts reverse-order rollback on failure. A power loss, process kill, failing filesystem or independent writer can interrupt the pair. Both files may contain the subtree. No advisory lock can force a process holding an old file descriptor to cooperate. Use a local filesystem and a single active writer. See the [separate correctness review](ORG-EDITING-REVIEW.md).

## Conflicts and recovery

When a file has changed, stop and read the banner. **Reload and keep draft** loads fresh files and keeps a read-only copy of the old draft in memory. Reopen the correct task, expand **Draft kept from before reload**, compare and copy only the intended changes. If the old task disappeared, open a new entry to recover the text. Dismiss the kept copy when finished. The app never replays stale offsets or automatically merges drafts.

On a lost response Firefox checks the last commit receipt before reporting success. If the outcome is uncertain, inspect the actual files and any hidden `.reorg-<hex>` recovery files in their directories before retrying. Keep copies until you have accounted for all changes. Do not rely on browser history or recovery files as backups.
