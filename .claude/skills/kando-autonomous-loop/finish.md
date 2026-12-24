# Ending the run

Read this when the selection is exhausted or stalled and the exit flush is done (or skipped as empty).

## Final re-check — before you stop for good

Every "nothing left" verdict was formed from a carried result, and a flush can take many minutes while humans keep changing the board. **A run that ends on a cached result strands work.** When every target is exhausted or stalled and the exit flush is done (or skipped as empty), before retiring the branch:

1. **Call `next_task(targets: [...], requireTag)` again, fresh**, ignoring every result you hold.
2. **It returns a task** → the run is **not** over. Go back to step 1 with that result (safety limits in step 2 still apply, cumulatively), and work on as normal. Do not retire the branch in between; you come back here when the targets run dry.
3. **It returns `{ "none": true }`** → repeat step 1's stalled/exhausted classification with a **fresh** `search_tickets` call, and let *that* — not the earlier one — feed the "left unworked" lines of the summary. Then retire the loop branch in every touched repo (read `retire-branch.md`) and stop — or, with `--wait`, read `wait-mode.md` instead of stopping.

This applies to the **exhausted/stalled** stop only (with `--wait` it is the wait-mode re-check); max-tasks, the circuit breaker and a red flush flush (where applicable) and stop without a re-check.

Final summary: cumulative counts of done / human-needed / skipped, the stop reason, and — if a limit tripped mid-run — which target it stopped on. Also report the **loop branch name and whether it was deleted** (and if it was kept, why), the **batches shipped** (merge sha per batch), and any tickets left `pending-ship`. **If the selection ended `stalled` rather than `exhausted`, add a "left unworked" line**: the count, and per ticket its reason (`blocked`, assigned to a human, `snoozed`, `human-needed`, not refined). A run that stalls on a target never simply reports success.

## Handover block

End the final summary with a **handover block**, one line per repo touched, in this shape:

```
Handover
- app (master): local abc123 → def456 (fast-forwarded), release v1.4.0, checkout clean, worktree removed
- api (main): local 9f8e7d unchanged — own commit on main, not pulled; release v2.0.1; worktree removed
```

Each line gives: before → after of the local `<base>`; the release or delivery (or "nothing to deliver"); the state of the checkout, or the reason it was **not** pulled (divergence, uncommitted changes); and whether worktree and loop branch were removed or kept (and why).
