# Red flush — fix forward, twice at most

Read this when the flush waiter exits `1`. `<base>` and production are **broken**: say so **prominently** in your output, not buried in a status line.

1. `git checkout kando-loop/<run-id>` first (the merge left you on `<base>`; the fixer must not work there). Dispatch a **`kando-worker`** (`subagent_type: kando-worker`, `model: sonnet`, `run_in_background: false` where available — see "No silent waits" in SKILL.md) on a **synthetic brief** — create **no** board ticket. Give it: the failing run's output and URL, the merge sha, the batch's ticket keys, and the diff range to read. Tell it it is on the loop branch, which already holds the whole batch (`<base>` differs only by the merge commit); that it must keep TDD wherever the failure has a testable surface; and that it commits, pushes the branch, and reports `ready-for-review`.
2. Dispatch a **fresh `kando-reviewer`** on the fixer's own diff range — same inner loop, same 3-round cap.
3. Review passes → **re-flush** from step 1 of the procedure in SKILL.md.

**Bounded at 2 fixer attempts per red flush**; the count resets on green. Fixer attempts count toward no budget (not `done`/`human-needed`, not the circuit breaker, not max-tasks). On exhaustion:

- `git revert -m 1 <merge-sha>` and push — `<base>` returns to the last green state. The loop branch keeps every commit.
- `add_comment` a `blocked` comment on **every** ticket in the batch, naming the red run and what both fixers tried.
- **Stop the loop** (end via `finish.md`, reason `red-flush`), reporting the merge sha, the run URL, the revert sha, the batch's tickets, and both fixer attempts.

The batch's tickets keep `pending-ship`, so no later run re-selects them: a human reads the Blocked notes and decides. **Keep the branch** — it is the only copy of the reverted work. **Never start a new ticket while a flush is red.**
