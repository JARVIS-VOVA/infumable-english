# Project features

Keep each feature's intent, open questions, and progress here.

## Feature list

| Feature | Summary | Status |
| --- | --- | --- |
| — | No features yet | — |

## Structure

Copy [_template](_template/) to `docs/features/<feature-name>/`.
Use an English lowercase name with hyphens, such as `spaced-repetition`, without dates.
Fill in the title and dates (`YYYY-MM-DD`) in `spec.md`, then link it in the list above.
Keep its Updated date current when either file changes.

- **spec.md** — the current idea and goal, plus open questions and blockers.
- **tasks.md** — one checklist covering scope, expected behavior, completion criteria, and progress. Do not duplicate it in `spec.md`.

## Workflow

- During discussions, update the documents without changing implementation code. As questions are resolved, incorporate the answers into the idea description and update the checklist as needed. Keep a brief reason where it helps explain a requirement; remove resolved questions. Committed versions remain in Git history.
- Start implementation only on the user's explicit request. An initial request to implement already counts. An Agreed status alone does not.
- Agree on changes to the approved scope with the user, then update the documents.
- Mark a task `[x]` only after completing it and passing all necessary checks. Keep failed, blocked, deferred, or cancelled tasks unchecked with a short reason, including when checks cannot be run. Do not keep a separate test or manual-check log.
- Keep the list status in sync with `spec.md`: **Discussion → Agreed → In progress → Completed**. Completed means all tasks in the agreed scope are checked off; deferring or cancelling a task does not complete it. Use **Deferred** or **Cancelled** with a reason when appropriate.
