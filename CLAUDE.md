## Agent skills

### Issue tracker

Issues and specs are local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Completed features

A feature is completed when its `spec.md` has `Status: done`. Read a completed feature's spec only when the user asks for it or the current task needs it. Its lasting decisions are in `docs/adr/` and `GLOSSARY.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Ticket workflow

### Start (`/implement`)

1. Create a separate branch for the ticket from `main`. Name it after the ticket file, e.g. `01-register`.
2. Tell the user the branch name before writing any code.

### Review

After implementation, the ticket waits for the user's review. Do not mark the ticket as done, commit, merge or push until the user says the review has passed (e.g. «Рев'ю пройдено»).

### After the review has passed

Do these steps in order:

1. Commit all uncommitted changes of the ticket.
2. In the ticket's markdown file, set the status to `done` (`Status: done`).
3. Commit the status change as a separate commit.
4. Merge the ticket branch into `main`.
5. Push the commits to GitHub.

### Commit messages

- English, Conventional Commits format.
- Include the ticket number and name, e.g. `feat(01-register): add registration endpoint` or `chore(01-register): mark ticket as done`.

### `.scratch/`

Never add `.scratch/` to `.gitignore`. Ticket files must stay tracked in git.
