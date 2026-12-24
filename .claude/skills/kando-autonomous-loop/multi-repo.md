# Loop over a project with several repos

Read this at run start. A **project** is several repos and several boards, and a board can belong to several repos (a ticket does not say which repo to touch — like a customer project: one board, many repos). The loop runs from one **working folder**.

## Finding the repos

Look at the starting folder's **own level** only — never walk up to a parent folder.

- The repos are the starting folder itself, if it has a `.git` (a directory, or the file of a linked worktree), plus its **direct** subfolders with a `.git`. All are peers.
- **Submodules do not count.** A subfolder listed as a submodule in the starting folder's `.gitmodules` is not a repo of the list and does not make a project.
- **Project mode** = at least one such subfolder exists. The **project repo** is then the starting folder's own repo, if it has one. A project folder with a `.git` is still a project folder.
- **No subfolder repos**: the starting folder is itself a repo and everything works as before — one repo, one loop branch, one `<base>`. Nothing in this file applies beyond that — except the **delivery gate** (see Delivery), which holds for a single repo too.
- The folder itself needs no `.git`. `kando-mcp init` accepts a project folder.

**Every git command in project mode is `git -C <repo> …`** (the bare `git` snippets in SKILL.md's flush read as `git -C <repo>` there), with `<repo>` always taken from the repo list — also for the project repo, i.e. `git -C <start folder> …`. Never a bare `git` without `-C`, never the start folder implicitly: a bare `git` lands in the project repo and the code ends up in no branch.

**Start message.** Once, in the run header / start output, report: the repos found and which one is the project repo; and every code repo whose delivery section is missing or not filled in (see Delivery).

## Which repo does a ticket touch?

The **worker chooses**, from the ticket's text and the code: one repo, or several. An optional tag `repo:<name>` on the ticket is a hint (the subfolder name) — follow it unless the spec clearly says otherwise. The worker names every touched repo in its hand-back and in the `done` comment. Never ask a human which repo.

A changed file belongs to its **nearest repo** in the list. **Symlink guard:** if the worker reaches a file only through a symlink into a checkout outside the list, never commit it. That ticket gets `human-needed` with a note saying so.

## Per touched repo — never shared

On a repo's **first touch** in this run (the worker reports it; you do these before the reviewer's first round):

1. **`<base>`**: resolve it as in SKILL.md (`origin/HEAD`), per repo. Repos differ (`main`, `master`, …).
2. **Clean tree**: check it per repo, at first touch. A repo that is not clean gets **only that ticket** `human-needed` with the reason; the run continues with the next ticket.
3. **Worktree and loop branch** (own working copy, never the main checkout): if the repo is already on `kando-loop/<run-id>` (a suite workspace), use it as is. Otherwise `git -C <repo> worktree add -b kando-loop/<run-id> <start folder>/.kando-loop/<run-id>/<repo> origin/<base>` — in every repo of the list, the project repo included (same `<run-id>` everywhere). Add `.kando-loop/` to the repo's `.git/info/exclude` so it never shows as dirt. From here on, **all work, review diffs, flushes, releases and deliveries of that repo happen in its worktree** (`git -C <worktree> …`); the main checkout is never worked in, and workers and reviewers get the worktree path as working directory. The worker commits and pushes to the loop branch in each repo it touched.
4. **Verification**: compose the `--watch` / `--probe` commands for this repo (`verify-commands.md`).
5. **Delivery**: read the repo's own `CLAUDE.md` section **`## Kando loop — delivery`** (the one `kando-mcp init` stubs and a human fills in).

Record the first-touch results in the run header (`repo app: base master`, …). Reviewer rounds use one base sha **per repo**: `<repo>=<base-sha>` in the dispatch, and the reviewer runs `git -C <repo> diff <base-sha>..HEAD` per touched repo.

## One flush per repo

A flush is the SKILL.md procedure **run once for each repo that has batch commits**: detached merge on `origin/<base>`, `git -C <repo> push origin HEAD:<base>` (no checkout of `<base>`; the main checkout is not touched until the handover in `retire-branch.md`). Release and delivery run from the worktree: no extra clone, then **delivery**, then that repo's waiter.

**Delivery** = what the repo's `## Kando loop — delivery` section says, for example:

- "Pushing the base branch deploys" → the flush's push is the deploy; verify the pipeline run of the merge sha.
- "Bump the version, tag, push the tag, npm publish via workflow" → do exactly those steps after the merge (version bump as its own commit on the detached head, `git push origin HEAD:<base>` and the tag) and watch the publish run.
- **"Nothing to deliver"** (explicit): merge and verify only — the repo's own test command as the `--watch` — and the ticket may be `shipped`.
- **The project repo** has no delivery section and needs none: it is a repo like any other (branch, review, merge) but is only merged and verified. No `human-needed`, no special note.
- **A code repo with no section, or one still carrying the `<!-- kando:delivery-unfilled` mark** (the `init` stub): merge and verify, then **remove `pending-ship`** from the ticket and set `human-needed` with the comment "merged, delivery in `<repo>` not described — please fill in the section and confirm the delivery". Do not move the ticket to the last column, and never mark it `shipped`. Only an explicit "Nothing to deliver" lets it ship.

The loop always delivers; **what that means is the repo's decision**, never yours. Do not invent a release step the repo does not describe.

## A ticket over several repos

A ticket that touched two repos is `shipped` only when **both** flushes were delivered and green — every repo of the ticket (a repo with an explicit "Nothing to deliver", or the project repo, counts once merged and green). If one repo is green and the other red, the ticket stays `pending-ship`; the red repo follows `red-flush.md`. Write the `shipped` comment once, naming each repo's merge commit.

A batch (container story) flushes the repos it touched together: arm one waiter per repo, and treat the batch as green only when all of them exit `0`.
