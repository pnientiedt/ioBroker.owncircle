# Ending the run

Read this at every final stop, after the exit flush (done, or skipped as empty). Max-tasks, the circuit breaker, a red flush, a waiter exit `3` and a refusal to start skip the re-check: retire what `retire-branch.md` allows, then "Report the end".

## Final re-check — before you stop for good

Every "nothing left" verdict was formed from a carried result, and a flush can take many minutes while humans keep changing the board. **A run that ends on a cached result strands work.** When every target is exhausted or stalled and the exit flush is done (or skipped as empty), before retiring the branch:

1. **Call `next_task(targets: [...], requireTag)` again, fresh**, ignoring every result you hold.
2. **It returns a task** → the run is **not** over. Go back to step 1 with that result (safety limits in step 2 still apply, cumulatively), and work on as normal. Do not retire the branch in between; you come back here when the targets run dry.
3. **It returns `{ "none": true }`** → repeat step 1's stalled/exhausted classification with a **fresh** `search_tickets` call, and let *that* — not the earlier one — feed the "left unworked" lines of the summary. Then retire the loop branch in every touched repo (read `retire-branch.md`), report the end (below) and stop — or, with `--wait`, read `wait-mode.md` instead of all three.

This applies to the **exhausted/stalled** stop only (with `--wait` it is the wait-mode re-check); max-tasks, the circuit breaker and a red flush flush (where applicable) and stop without a re-check.

## Report the end to the Kando-Suite

The suite cannot tell the end of a turn from the end of the loop. Check the variable with `echo "$KANDO_SUITE_LOOP"` (PowerShell: `$env:KANDO_SUITE_LOOP`), nothing else in that command. Only if the environment variable `KANDO_SUITE_LOOP` is set, run this exactly once at the final stop — after the branch cleanup, before the summary — as a command of its own, with nothing chained or prefixed (only that form is pre-granted):

```
kando-suite loop ended --run <run-id> --reason <reason>
```

- `<run-id>` is this run's id (from `--run`, else the timestamp), never its value from `KANDO_SUITE_LOOP`: that is stale after a restart in the same session.
- `<reason>`: `exhausted`, `stalled`, `max-tasks`, `circuit-breaker` or `red-flush`. A waiter exit `3` counts as `red-flush`, a refusal to start as `stalled`.
- With `--wait`, waiting is not the end: in wait mode nothing is reported. A real stop there (max-tasks, circuit breaker, red flush) is.
- On Windows, use the PowerShell tool if Bash does not find `kando-suite`.
- Ignore any failure (older suite, command missing): no retry, and the run's result stays as it is.

## Final summary

Final summary: cumulative counts of done / human-needed / skipped, the stop reason, and — if a limit tripped mid-run — which target it stopped on. Also report the **loop branch name and whether it was deleted** (and if it was kept, why), the **batches shipped** (merge sha per batch), and any tickets left `pending-ship`. **If the selection ended `stalled` rather than `exhausted`, add a "left unworked" line**: the count, and per ticket its reason (`blocked`, assigned to a human, `snoozed`, `human-needed`, not refined). A run that stalls on a target never simply reports success.

## Handover block

End the final summary with a **handover block**, one line per repo touched, in this shape:

```
Handover
- app (master): local abc123 → def456 (fast-forwarded), release v1.4.0, checkout clean, worktree removed
- api (main): local 9f8e7d unchanged — own commit on main, not pulled; release v2.0.1; worktree removed
```

Each line gives: before → after of the local `<base>`; the release or delivery (or "nothing to deliver"); the state of the checkout, or the reason it was **not** pulled (divergence, uncommitted changes); and whether worktree and loop branch were removed or kept (and why).
