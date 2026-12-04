# Clean-up after 1.0-rc: work log

A short log for one piece of work: turning the repository's documents and comments into
something a newcomer can read. It is the last file of that work to leave the repository.
Read it again after every context compaction, before doing anything else.

Working files that are not tracked live in `.archive/` (ignored): `tools/` (scripts),
`work/` (the crosswalk and review notes), and later the files that leave the repository.

## Rules of this work

- Everything Git tracks is English. Done means no Vietnamese-accented character in any tracked file.
- Part A (documents) first, part B (comments) second.
- Facts in new documents come from the code and from real runs, not from the old documents.
- Part B changes comments only: `node .archive/tools/comments.ts verify <ref> <files>` must report 0 differences
  (token stream of the compiler's scanner, and the comment-stripped emit). Known exceptions, each in its own commit:
  SQL comments in `packages/ledger/src/schema.ts`; the Vietnamese user message in `packages/orchestrator/test/tree.test.ts`.
- Nothing is deleted: `PROGRESS.md`, `spikes/`, raw `research/` move to `.archive/`.
- Subagents review and bring knowledge back; they do not write the documents or the comments.

## Board

| Step | State |
| --- | --- |
| A0 survey, tools, this log | done |
| A1 crosswalk of the old documents (`.archive/work/crosswalk.md`) | doing, filled while writing A2-A5 |
| A2 `DECISIONS.md` (D1-D127, numbers kept) | waiting |
| A3 `SPEC.md` | waiting |
| A4 `docs/` | waiting |
| A5 `README.md` short, `ROADMAP.md` one page | waiting |
| A6 machine checks (D/B numbers, CLI commands, config keys, tools) | waiting |
| A7 move `PROGRESS.md`, `spikes/`, `research/` to `.archive/` | waiting |
| A8 two independent reviews of the documents | waiting |
| B1 comments, one package per commit | waiting |
| B2 SQL comments in the ledger schema, own commit | waiting |
| B3 review of the comment diff, one real-Paseo suite, push | waiting |
| Final report | waiting |

## Where I am

Starting A2: reading section 1 of the old `ROADMAP.md` (a table of 127 rows) in order.

## Measured at the start

- 252 tracked files; 200 of them have Vietnamese text.
- Code: 173 `.ts`/`.tsx` files, 3 720 comments (405 kB), 3 713 of them Vietnamese.
- Vietnamese outside comments: 28 SQL strings in the ledger schema, 6 literals in `tree.test.ts`.
- Old documents: `ROADMAP.md` 509 kB, `PROGRESS.md` 122 kB, `README.md` 73 kB, `research/` 1.4 MB.
