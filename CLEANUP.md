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
- Owner's instruction during the work: write short and plain. Anything long or hard to follow is rewritten, with a few examples.
  `DECISIONS.md` keeps what was chosen, why, and what was rejected; the detailed rule lives in `SPEC.md`.

## Board

| Step | State |
| --- | --- |
| A0 survey, tools, this log | done |
| A1 crosswalk of the old documents (`.archive/work/crosswalk*.md`) | doing: five subagents check every inventory row against the new documents |
| A2 `DECISIONS.md` (D1-D127, numbers kept) | done |
| A3 `SPEC.md` | done (sections 1-8) |
| A4 `docs/` | done: 19 pages |
| A5 `README.md` short, `ROADMAP.md` one page | done; `scripts/pack.ts` ships the documents |
| A6 machine checks | done: `packages/cli/test/docs.test.ts` (settings, usage, tools, D/B numbers, links) |
| A7 move `PROGRESS.md`, `spikes/`, `research/` to `.archive/old/` | done; the owner's section is saved in `.archive/work/cho-chu-xem.md` for the final report |
| A8 two independent reviews of the documents | running: `.archive/work/review-1.md`, `.archive/work/review-2.md` |
| B1 comments, one package per commit | waiting |
| B2 SQL comments in the ledger schema, own commit | waiting |
| B3 review of the comment diff, one real-Paseo suite, push | waiting |
| Final report | waiting |

## Where I am

Part A is written. `npm run check` is green (787 cases). Next: judge every finding of the five crosswalk checks and the two reviews
(keep a list of findings not accepted, with the reason, in `.archive/work/not-accepted.md`), fix the documents, then part B.

For part B: the old documents are in `.archive/old/`. Comments that point at `ROADMAP.md` sections must point at `SPEC.md` or `DECISIONS.md`:
`packages/core/test/boundaries.test.ts`, `packages/orchestrator/test/surface.test.ts`, `packages/host-paseo/src/paseo-host.ts`.
`.github/workflows/ci.yml` has three Vietnamese comment lines. The last docs test to add: no Vietnamese-accented character in any tracked file.
Numbers to refresh at the very end: case count in `SPEC.md` section 7, package size (the build now ships the documents).

## Measured at the start

- 252 tracked files; 200 of them have Vietnamese text.
- Code: 173 `.ts`/`.tsx` files, 3 720 comments (405 kB), 3 713 of them Vietnamese.
- Vietnamese outside comments: 28 SQL strings in the ledger schema, 6 literals in `tree.test.ts`.
- Old documents: `ROADMAP.md` 509 kB, `PROGRESS.md` 122 kB, `README.md` 73 kB, `research/` 1.4 MB.
