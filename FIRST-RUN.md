# First assignment — audit the original engine

Read AGENTS.md. Work autonomously through this assignment, then stop. Produce only docs/REORG-AUDIT.md and docs/BEHAVIOR.md in this repository. Do not implement the replacement, pick a stack, install dependencies, run personal configuration, edit the reference checkout, commit or push.

## 1. Recover the design

Locate ../reorg-reference and record its HEAD. If missing, report that exact blocker. Inventory the tracked modules, documentation and representative templates. Trace one real example from source selection and parser registration through grouping, cloning, sorting, formatting and an edit back to source. Use relevant portions of reorg.el, reorg-org.el, examples, tests and one non-Org adapter. Follow references to macro definitions and call sites. Distinguish active paths from commented experiments. Inspect examples as text and avoid reproducing private data.

In docs/REORG-AUDIT.md, summarize the capability map and trace. Include compact file, symbol and line references. Identify the rules for child input, inherited settings, .@, .!, multiple expansion fields, source identity, callbacks, incremental refresh and edit propagation. Examine arbitrary Elisp expressions and how a visual editor could preserve extensibility. Identify ambiguities, mismatches and likely bugs separately. Where appropriate mark claims as observed in code, documented, experimentally verified or proposed.

## 2. Specify behavior that can be tested

In docs/BEHAVIOR.md write concrete synthetic fixtures, small template examples and expected trees, counts, bindings or source edits. Show current behavior and desired changes separately. Include at least the following cases.

- Two people and three tags on one record. Contrast nested expansion with a single grouping expression using two .@ fields. Check the actual code before claiming a Cartesian product. Trace which value remains bound for formatting and sorting.
- Independent sibling branches, an omitted root, a multilevel .! path, missing values, duplicate keys, custom ordering and inherited versus overridden formatting.
- One heading with SCHEDULED, DEADLINE, CLOSED, multiple active timestamps including two on the same day, inactive history, a range and clocks. Determine whether each clone displays and edits the timestamp that caused it to appear. Account for range boundaries and distinguish display from completion behavior for +, ++ and .+ repeaters, warnings and delays. Flag missing original support.
- Identical headings in different files, editing a clone so it moves or disappears, and an external edit before save. Include a non-Org example to expose accidental coupling.

## 3. Recommend a stopping point

Close the audit with the smallest useful headless milestone, a measurable pass condition and up to five questions for the author. Recommend a default for each and say what would change. Address whether existing Elisp can run as a reference for later differential tests. Keep both documents concise, link between them and avoid duplicating the repository. No speculative roadmap beyond this milestone.

Verify cited symbols and fixture counts against the source. Finish with a short summary, files changed, evidence gaps and the single most important decision. Do not begin implementation.
