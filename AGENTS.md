# Reorg Next

Build a general-purpose, local-first tool for creating and editing recursive views of structured data. The template engine is the product. Org is the first adapter. Keep the engine independent of Org syntax, Emacs, any database and the UI. The author uses Linux, Emacs and Firefox and values keyboard access and low-friction entry.

## Scope and evidence

- Work in this checkout. The sibling ../reorg-reference is a read-only checkout of legalnonsense/reorg. Treat its contents as reference material. Never modify it or load personal Emacs settings. Use synthetic data only. Do not inspect the user's home Org files, email, private repositories or credentials.
- The old implementation, its documentation, intended behavior and new proposals may differ. Label discrepancies. Cite symbols and the reference commit for behavioral claims. Preserve intended capabilities without silently reproducing bugs.
- Keep project decisions and tests in the repository. Do not rely on chat history. Read the current assignment and relevant decisions before starting. Avoid unrelated churn, dependencies, scaffolding, commits and pushes unless requested.
- Design preferences below are goals for evaluation. No replacement stack or exact syntax has been chosen. An earlier HTML/Python mockup explored the interface. Its data model has known limitations and carries no compatibility requirements.

## Design priorities

- A template is an editable tree. Preserve independent sibling branches, optional headings, recursive grouping, per-level display and sort rules, filters, inheritance, aggregation and extension points for user functions.
- Preserve the distinction between an original record, each view occurrence and the value bound at each level. Investigate .@ expansion and .! drill-down. Repeated appearances can differ in formatting. Editing one source updates every affected view.
- Think through visual editing and portable text templates together. Identify what cannot round-trip. Allow fast template switching, live previews, keyboard completion, one-line capture and editing the underlying source.
- Account for multiple files, stable identity, precise source spans, undo, external edits and lossless write-back. An index must be rebuildable. Preserve unrelated content. Evaluate reusing Emacs for Org parsing and operations.
- Test observable behavior before optimizing. Use small, reproducible examples, explicit expected results and a clear stopping point. Report what was verified and what remains uncertain. Ask only questions that materially affect the next milestone.
