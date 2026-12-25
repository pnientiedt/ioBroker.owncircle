# Retiring the loop branch and handing over

Read this as the last act of the run, after the exit flush went green and the final re-check came back empty (max-tasks and the circuit breaker have no re-check), before the final summary. The branch is retired once, at the end — not after each flush. Everything here is done **per touched repo**, as `git -C <repo> …`.

1. **Hand over `<base>`.** The loop's work is on `origin/<base>`; the human's local `<base>` is only ever **fast-forwarded**, nothing else. `git fetch origin`, then by case:
   - **`<base>` not checked out** anywhere: `git fetch origin <base>:<base>` (refuses a non-fast-forward by itself).
   - **`<base>` checked out and clean** (`git status --porcelain` empty): in that checkout `git merge --ff-only origin/<base>`.
   - **Divergence** (the local `<base>` has an own commit, or is not an ancestor of `origin/<base>`) **or uncommitted changes** in that checkout: **touch nothing** — no merge, no stash, no reset — and report the reason in the handover block.
   Record the local `<base>` sha before → after for the block.
2. **Check it is merged:** `git branch --merged origin/<base> --list kando-loop/<run-id>` must name it. If it does not, something is unshipped: keep the branch and its worktree (here and on `origin`) and say what is on it.
3. **Remove the worktree**, then the branch: `git -C <repo> worktree remove .kando-loop/<run-id>/<repo>` (add `--force` only for loop-made leftovers, never to discard commits), then `git -C <repo> worktree prune`. Then `git push origin --delete kando-loop/<run-id>` (a "remote ref does not exist" error is fine — no worker ever pushed; nothing else is), **then** `git branch -d kando-loop/<run-id>` — **`-d`, never `-D`.** Delete the remote first: after the fast-forward the local branch is ahead of its upstream, and `-d` would otherwise refuse a fully merged branch. If it still refuses, believe it and report the branch as kept. Remove `.kando-loop/<run-id>` and `.kando-loop` when empty.

**Keep the branch and worktree — and say so — whenever:**

- a red flush exhausted its fixers and reverted (the branch holds the only copy);
- any ticket is still `pending-ship`;
- `git branch -d` refused for a reason you have not fully explained.

The result of step 1 and 3 goes into the **handover block** of the final summary (`finish.md`).
